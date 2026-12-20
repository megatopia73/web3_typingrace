import {getWallets} from '@wallet-standard/app';

const registry=getWallets();

export const networkNames={free:'Free Play',devnet:'Solana Devnet',mainnet:'Solana Mainnet',demo:'Local demo'};
export function formatBalance(lamports){
  const amount=BigInt(lamports);
  const fraction=String(amount%1000000000n).padStart(9,'0').replace(/0+$/,'');
  return String(amount/1000000000n)+(fraction?'.'+fraction:'');
}
export const explorer=(cluster,kind,id)=>
  'https://explorer.solana.com/'+kind+'/'+encodeURIComponent(id)+(cluster==='devnet'?'?cluster=devnet':'');


const injectedPhantom=()=>globalThis.window?.phantom?.solana;
const usesChain=(chains,network)=>!chains||chains.some(c=>network==='free'?c.startsWith('solana:'):c==='solana:'+network);
let preferred='';
try{preferred=globalThis.localStorage?.getItem('mrWalletProvider')||''}catch{}

// The preference just restores the extension. Account identity always comes
// from the server's signed challenge, never from local storage or a config file.
export function walletOptions(network,providers=registry.get(),injected=injectedPhantom()){
  const options=providers.filter(w=>typeof w.name==='string'&&w.name.trim()&&
    w.features?.['standard:connect']?.connect&&w.features?.['solana:signMessage']?.signMessage&&
    usesChain(w.chains,network)).map(provider=>({name:provider.name,provider,injected:null}));
  if(injected?.connect&&injected?.signMessage&&!providers.some(w=>w.name==='Phantom'))
    options.push({name:'Phantom',provider:null,injected});
  return options;
}
export function onWalletListChange(update){
  const off=[registry.on('register',update),registry.on('unregister',update)];
  return ()=>off.forEach(fn=>fn());
}
export function selectedWallet(address,providers=registry.get()){
  if(preferred)return providers.find(w=>w.name===preferred);
  return providers.find(w=>w.accounts?.some(a=>a.address===address));
}
export function providerLabel(address){
  return selectedWallet(address)?.name||preferred||'Solana wallet';
}
function fallback(provider){
  if(!provider&&(!preferred||preferred==='Phantom'))return injectedPhantom();
}
function checkAccount(account,network){
  if(!account?.address||account.publicKey?.length!==32)throw Error('Unlock your wallet and select a Solana account.');
  if(!usesChain(account.chains,network))
    throw Error('Choose '+networkNames[network]+' in your wallet first.');
  if(account.features&&!account.features.includes('solana:signMessage'))
    throw Error('Select an account that supports message signing.');
}
export function checkNetwork(address,network,provider=selectedWallet(address)){
  if(network==='demo')return;
  if(!usesChain(provider?.chains,network))
    throw Error('Choose a wallet that supports '+networkNames[network]+'.');
  if(!provider?.accounts?.length)return;
  const account=provider.accounts.find(a=>a.address===address);
  if(!account)throw Error('Select the signed-in account in your wallet and try again.');
  checkAccount(account,network);
}

export async function authenticateWallet(network,api,provider=walletOptions(network)[0]?.provider,injected=provider?null:injectedPhantom()){
  if(!provider&&!injected?.signMessage)throw Error('Enable a compatible Solana wallet and refresh.');
  try{
    let account;
    if(provider){
      const connection=await provider.features['standard:connect'].connect();
      account=connection.accounts.find(a=>usesChain(a.chains,network))||connection.accounts[0];
    }else{
      const {publicKey}=await injected.connect();
      account={address:publicKey.toString(),publicKey:publicKey.toBytes()};
    }
    checkAccount(account,network);
    const address=account.address;
    const stillSelected=()=>provider?(!provider.accounts||provider.accounts.some(a=>a.address===address)):
      (!injected.publicKey||injected.publicKey.toString()===address);
    const {message}=await api('auth/challenge',{address,network});
    if(!stillSelected())throw Error('Account changed. Sign in again.');
    const bytes=new TextEncoder().encode(message);
    const result=provider?
      (await provider.features['solana:signMessage'].signMessage({account,message:bytes.slice()}))[0]:
      await injected.signMessage(bytes.slice(),'utf8');
    if(!stillSelected())throw Error('Account changed. Sign in again.');
    if(result?.signature?.length!==64||result.signedMessage&&
       (result.signedMessage.length!==bytes.length||bytes.some((b,i)=>result.signedMessage[i]!==b)))
      throw Error('Wallet response did not match the login message.');
    const session=await api('auth/verify',{network,key:Array.from(account.publicKey),signature:Array.from(result.signature)});
    if(session.wallet!==address)throw Error('Account changed. Sign in again.');
    preferred=provider?.name||'Phantom';
    try{globalThis.localStorage?.setItem('mrWalletProvider',preferred)}catch{}
    return session;
  }catch(error){
    if(error?.code===4001||/reject|declin|cancel/i.test(error?.message))throw Error('Signature declined. Sign in again when ready.');
    if(error?.status||/^(Account changed|Unlock your wallet|Choose Solana|Select an account|Wallet response)/.test(error?.message))throw error;
    throw Error('Could not connect. Unlock your Solana wallet and try again.');
  }
}

export function watchWallet(address,changed,provider=selectedWallet(address),injected=fallback(provider)){
  const handle=next=>{if(next!==address)changed()};
  const unsubscribe=provider?.features['standard:events']?.on('change',event=>{
    if(event.accounts&&!event.accounts.some(a=>a.address===address))changed();
  });
  const account=key=>handle(key?.toString());
  const disconnect=()=>handle(null);
  injected?.on?.('accountChanged',account);
  injected?.on?.('disconnect',disconnect);
  if(provider?.accounts?.length&&!provider.accounts.some(a=>a.address===address))changed();
  if(injected?.publicKey)account(injected.publicKey);
  return ()=>{
    unsubscribe?.();
    injected?.removeListener?.('accountChanged',account);
    injected?.removeListener?.('disconnect',disconnect);
  };
}

export async function disconnectWallet(address){
  const provider=selectedWallet(address),injected=fallback(provider);
  preferred='';
  try{globalThis.localStorage?.removeItem('mrWalletProvider')}catch{}
  if(provider?.features['standard:disconnect'])await provider.features['standard:disconnect'].disconnect();
  else await injected?.disconnect?.();
}
