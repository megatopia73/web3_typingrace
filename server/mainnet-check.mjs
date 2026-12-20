import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {networkConfig,rpcEndpoint} from './networks.mjs';
import {createReader} from './wallet-rpc.mjs';

async function run(){
  for(const file of ['.env','.env.mainnet'])if(fs.existsSync(file))process.loadEnvFile(file);
  const setup=process.argv.includes('--configure');
  let url;
  if(setup){
    if(fs.existsSync('.env.mainnet')||process.env.MEGARACE_MAINNET_RPC_URL)
      throw Error('A Mainnet configuration already exists. Review it locally before making changes.');
    url=rpcEndpoint('mainnet',fs.readFileSync(0,'utf8').trim());
    if(new URL(url).origin!=='https://mainnet.helius-rpc.com')
      throw Error('Expected a Helius Mainnet HTTPS URL.');
  }
  const config=networkConfig({...process.env,MEGARACE_DEVNET_ENABLED:'false',MEGARACE_DEFAULT_NETWORK:'free',
    ...(setup?{MEGARACE_MAINNET_RPC_URL:url,MEGARACE_MAINNET_ENABLED:'true'}:{})});
  const endpoints=url?[url]:config.endpoints.mainnet;
  console.log('Solana Mainnet · read-only · website',config.enabled.mainnet?'enabled':'disabled');
  console.log('Primary provider',url||process.env.MEGARACE_MAINNET_RPC_URL?'configured':'public development endpoint');
  let failed=false;
  for(const [index,endpoint] of endpoints.entries()){
    const reader=createReader('mainnet',[endpoint]);
    const label=index?'Backup':'Primary';
    try{
      const info=await reader.health();
      console.log(label,'· genesis verified · health',info.health,'· block height',info.height,'· slot',info.slot,'·',info.latencyMs,'ms');
    }catch{
      console.error(label,reader.stats().quarantined?'· incorrect network':'· unavailable or rate limited');
      failed=true;
    }
  }
  if(failed)throw Error('Mainnet verification incomplete.');
  if(setup){
    const tmp='.env.mainnet.'+randomUUID();
    try{
      fs.writeFileSync(tmp,'MEGARACE_MAINNET_RPC_URL='+url+'\nMEGARACE_MAINNET_ENABLED=true\n',{flag:'wx',mode:0o600});
      fs.linkSync(tmp,'.env.mainnet');
    }finally{fs.rmSync(tmp,{force:true})}
    console.log('Verified and saved. Restart MegaRace to load Mainnet settings.');
  }
}
run().catch(e=>{console.error(e.code?'Could not access local configuration.':e.message);process.exitCode=1});
