// Read-only. The saved signed transaction is verified locally. Only unsigned
// bytes are sent to simulation, always using the original transaction lifetime.
import fs from 'node:fs';
import {clusters,rpcEndpoint} from './networks.mjs';
import {DatabaseSync} from 'node:sqlite';
import {acceptSignature,createChain,RPC} from './devnet-chain.mjs';

for(const file of ['.env.rpc','.env','.env.devnet']){
  if(fs.existsSync(file))process.loadEnvFile(file);
}
const endpoint=process.env.MEGARACE_DEVNET_RPC_URL||RPC;
async function readRpc(method,params=[]){
  const start=performance.now();
  const response=await fetch(endpoint,{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(10000)
  });
  if(!response.ok)throw Error(method+' HTTP '+response.status);
  const result=await response.json().catch(()=>null);
  if(!result||result.error)throw Error(method+' failed. Check the Devnet endpoint.');
  console.log(method,Math.round(performance.now()-start),'ms');
  return result.result;
}

function summarize(row){
  const f=JSON.parse(row.data);
  console.log('Room',row.id.slice(0,8),row.phase,f.resolution||'',f.settlement?.status||'');
  for(const [role,d] of Object.entries(f.deposits)){
    const message=Buffer.from(d.message,'base64');
    const index=4+32*(message[3]+1);
    const kind=d.nonceAccount?'durable':'recent';
    const lag=d.submittedAt&&d.preparedAt?d.submittedAt-d.preparedAt:null;
    console.log(role,kind,d.status,'instructions',message[index],
      'draft to submission',lag===null?'unavailable':lag+' ms');
    if(d.signature){
      acceptSignature(d,d.wire,f.wallets[role]);
      console.log(role,'stored driver signature verified');
    }
  }
  return f;
}

async function run(){
  const db=new DatabaseSync('.local/megarace.sqlite',{readOnly:true});
  let latest,signed;
  try{
    const query='SELECT r.id,r.phase,p.data FROM rooms r JOIN devnet_payments p ON p.room_id=r.id WHERE ';
    const order=' ORDER BY r.touched DESC LIMIT 1';
    latest=db.prepare(query+"json_extract(p.data,'$.deposits.host') IS NOT NULL OR json_extract(p.data,'$.deposits.guest') IS NOT NULL"+order).get();
    signed=db.prepare(query+"json_extract(p.data,'$.deposits.host.signature') IS NOT NULL OR json_extract(p.data,'$.deposits.guest.signature') IS NOT NULL"+order).get();
  }finally{db.close()}
  if(!latest)throw Error('No previous test deposits found.');
  const room=summarize(latest);
  const previous=signed&&signed.id!==latest.id?summarize(signed):null;
  rpcEndpoint('devnet',endpoint);
  if(await readRpc('getGenesisHash')!==clusters.devnet.genesis)
    throw Error('Network is not Solana Devnet.');
  if(process.argv.includes('--timing')){
    const chain=createChain(process.env.MEGARACE_DEVNET_SEED,fetch,endpoint);
    if(!chain)throw Error('Devnet configuration missing.');
    const started=performance.now();
    const draft=await chain.durableDeposit(latest.id,room.wallets.host,room.stake??10000000);
    console.log('Unsigned draft',draft.nonceAccount?'durable':'recent',Math.round(performance.now()-started),'ms');
    console.log('Checking the original draft again in 45 seconds.');
    await new Promise(resolve=>setTimeout(resolve,45000));
    if(!draft.nonceAccount){
      const height=await readRpc('getBlockHeight',[{commitment:'confirmed',minContextSlot:draft.contextSlot}]);
      console.log('Blocks left',draft.lastHeight-height);
    }
    const sim=await readRpc('simulateTransaction',[draft.unsigned,{
      encoding:'base64',commitment:'confirmed',sigVerify:false,replaceRecentBlockhash:false
    }]);
    console.log('Original lifetime simulation',sim.value.err===null?'OK':'failed');
    return;
  }
  for(const f of [room,previous].filter(Boolean)){
    for(const [role,d] of Object.entries(f.deposits)){
      if(d.signature){
        const {value}=await readRpc('getSignatureStatuses',[[d.signature],{searchTransactionHistory:true}]);
        console.log(role,'chain status',value[0]?.confirmationStatus||'not found',value[0]?.err?'failed':'');
        if(value[0])continue;
      }
      if(!d.unsigned)continue;
      const simulation=await readRpc('simulateTransaction',[d.unsigned,{
        encoding:'base64',replaceRecentBlockhash:false,sigVerify:false,commitment:'confirmed'
      }]);
      const error=simulation.value.err;
      console.log(role,'original draft simulation',error===null?'OK':error==='BlockhashNotFound'?'blockhash or nonce unavailable':'failed');
    }
  }
}
run().catch(error=>{console.error('Check stopped:',error.cause?.code||error.message);process.exitCode=1});
