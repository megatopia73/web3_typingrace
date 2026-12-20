import fs from 'node:fs';

export const clusters=Object.freeze({
  devnet:{
    genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
    public:'https://api.devnet.solana.com'
  },
  mainnet:{
    genesis:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
    public:'https://api.mainnet-beta.solana.com'
  }
});

export function loadEnvironment(){
  for(const file of ['.env.rpc','.env','.env.devnet','.env.mainnet']){
    if(fs.existsSync(file))process.loadEnvFile(file);
  }
}

function flag(env,key,fallback){
  const value=env[key];
  if(value===undefined)return fallback;
  if(value==='true'||value==='1')return true;
  if(value==='false'||value==='0')return false;
  throw Error('Invalid boolean for '+key);
}

export function rpcEndpoint(network,value){
  let url;
  try{url=new URL(value)}catch{throw Error('Invalid '+network+' RPC URL.')}
  if(url.protocol!=='https:'||url.username||url.password||url.hash)
    throw Error('Configure an HTTPS RPC endpoint for '+network+'.');
  const host=url.hostname;
  const wrong=network==='mainnet'?['api.devnet.solana.com','devnet.helius-rpc.com']:
    ['api.mainnet-beta.solana.com','api.mainnet.solana.com','mainnet.helius-rpc.com'];
  if(wrong.includes(host)||host==='api.testnet.solana.com')throw Error('Incorrect RPC cluster for '+network+'.');
  if(host.endsWith('.helius-rpc.com')&&!url.searchParams.get('api-key'))throw Error('Missing Helius API key.');
  return url.href;
}

export function networkConfig(env,hasDevnetKey=!!env.MEGARACE_DEVNET_SEED){
  const production=env.NODE_ENV==='production';
  if(!flag(env,'MEGARACE_MAINNET_READ_ONLY',true))throw Error('Mainnet only supports read-only access.');
  if(Object.keys(env).some(key=>/^MEGARACE_MAINNET_.*(SEED|PRIVATE_KEY|KEYPAIR|SIGNER|SECRET)/.test(key)&&env[key]))
    throw Error('Remove Mainnet signing credentials. This application only reads Mainnet.');
  const devnet=flag(env,'MEGARACE_DEVNET_ENABLED',hasDevnetKey);
  const mainnet=flag(env,'MEGARACE_MAINNET_ENABLED',!production||!!env.MEGARACE_MAINNET_RPC_URL);
  if(devnet&&!hasDevnetKey)throw Error('Devnet needs its existing Devnet sponsor configuration.');
  if(mainnet&&production&&!env.MEGARACE_MAINNET_RPC_URL)throw Error('Provide a dedicated Mainnet RPC in production.');
  const enabled={free:true,devnet,mainnet};
  const defaultNetwork=env.MEGARACE_DEFAULT_NETWORK||'free';
  if(enabled[defaultNetwork]!==true)throw Error('Invalid or disabled default network.');
  const endpoints={};
  for(const name of ['devnet','mainnet']){
    const prefix='MEGARACE_'+name.toUpperCase();
    const primary=env[prefix+'_RPC_URL']||clusters[name].public;
    const fallback=env[prefix+'_RPC_FALLBACK_URL']||(name==='devnet'?clusters.devnet.public:null);
    endpoints[name]=[...new Set([primary,fallback].filter(Boolean).map(url=>rpcEndpoint(name,url)))];
  }
  if(endpoints.mainnet.some(url=>endpoints.devnet.includes(url)))
    throw Error('Mainnet and Devnet must use distinct endpoints.');
  if(mainnet&&production&&['api.mainnet-beta.solana.com','api.mainnet.solana.com'].includes(new URL(endpoints.mainnet[0]).hostname))
    throw Error('Choose a dedicated Mainnet provider for production.');
  const origin=env.MEGARACE_ORIGIN;
  if(production&&!origin)throw Error('Set MEGARACE_ORIGIN to the public HTTPS origin.');
  if(origin){
    let parsed;
    try{parsed=new URL(origin)}catch{throw Error('Invalid MEGARACE_ORIGIN.')}
    if(parsed.origin!==origin||!['http:','https:'].includes(parsed.protocol)||(production&&parsed.protocol!=='https:'))
      throw Error('Set MEGARACE_ORIGIN to the exact site origin without a trailing slash.');
  }
  return {enabled,defaultNetwork,endpoints,origin,production,
    loopbackProxy:flag(env,'MEGARACE_TRUST_LOOPBACK_PROXY',false),
    maintenance:flag(env,'MEGARACE_MAINTENANCE',false),trace:flag(env,'MEGARACE_TRACE',false)};
}
