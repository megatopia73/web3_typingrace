// Isolated local test entry point. No Devnet key, signer, worker or production DB.
import fs from 'node:fs';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
import {appFor} from './start.mjs';
import {createStore} from './store.mjs';

export function localSettings(source=process.env,file={}){
  if(source.NODE_ENV==='production')throw Error('Local testing is disabled in production.');
  const env={MEGARACE_DEFAULT_NETWORK:'mainnet',MEGARACE_DEVNET_ENABLED:'false',
    MEGARACE_MAINNET_ENABLED:'true',MEGARACE_MAINNET_READ_ONLY:'true'};
  for(const field of ['MEGARACE_MAINNET_RPC_URL','MEGARACE_MAINNET_RPC_FALLBACK_URL']){
    env[field]=source[field]||file[field];
  }
  if(!env.MEGARACE_MAINNET_RPC_URL)throw Error('Run npm run mainnet:helius to configure a dedicated Mainnet RPC.');
  return env;
}

async function launch(){
  const file=fs.existsSync('.env.mainnet')?parseEnv(fs.readFileSync('.env.mainnet','utf8')):{};
  const env=localSettings(process.env,file);
  const port=4180;
  fs.mkdirSync('.local',{recursive:true,mode:0o700});
  const store=await createStore({TEST_DB:'.local/mainnet-local.sqlite'});
  try{
    const app=appFor(store,null,Date.now,{env,localMainnet:true});
    const server=app.listen(port,'127.0.0.1',()=>{
      console.log('MegaRace local Mainnet · http://localhost:'+port+'/?network=mainnet');
      console.log('Wallet reads only. Local demo credits never move SOL.');
    });
    server.once('error',async error=>{
      await store.close();
      if(error.code==='EADDRINUSE')console.error('Port 4180 is busy. Check http://localhost:4180 before starting another copy.');
      else console.error('Could not start the local Mainnet test.');
      process.exitCode=1;
    });
    const cleanup=setInterval(()=>store.transaction(async tx=>{
      await tx.sql('DELETE FROM app_sessions WHERE expires<=?',[Date.now()]);
      await tx.sql('DELETE FROM challenges WHERE expires<=?',[Date.now()]);
    }).catch(()=>console.warn('Local session cleanup deferred')),3600000);
    cleanup.unref();
  }catch(error){await store.close();throw error}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  launch().catch(error=>{
    console.error(error.code?'Check local Mainnet configuration and storage.':error.message);
    process.exitCode=1;
  });
}
