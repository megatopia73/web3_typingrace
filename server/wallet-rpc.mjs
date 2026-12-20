import {clusters,rpcEndpoint} from './networks.mjs';

const allowed=new Set(['getGenesisHash','getHealth','getSlot','getBlockHeight','getBalance','getSignaturesForAddress']);
const addressPattern=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const signaturePattern=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const commitment={commitment:'finalized'};
const unavailable=()=>Object.assign(Error('The network is unavailable. Please retry shortly.'),{status:503});

// A read client owns one cluster, receives no signer and exposes no generic RPC route.
export function createReader(network,urls,fetcher=fetch,now=Date.now){
  if(!Object.hasOwn(clusters,network)||!urls.length)throw Error('Missing read network.');
  const nodes=urls.map(url=>({url:rpcEndpoint(network,url),failures:0,retry:0,verifiedUntil:0}));
  const pending=new Map();
  let healthCache=null;
  const metrics={requests:0,failures:0,lastLatencyMs:null,verified:false};
  function share(key,task){
    if(!pending.has(key))pending.set(key,task().finally(()=>pending.delete(key)));
    return pending.get(key);
  }
  async function call(node,method,params=[]){
    if(!allowed.has(method))throw Error('Unsupported read operation.');
    const start=performance.now();
    metrics.requests++;
    try{
      const response=await fetcher(node.url,{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(12000)
      });
      if(!response.ok){
        const hint=response.headers.get('retry-after');
        if(hint){
          const ms=Number.isFinite(Number(hint))?Number(hint)*1000:Date.parse(hint)-now();
          if(Number.isFinite(ms))node.retry=Math.max(node.retry,now()+ms);
        }
        throw unavailable();
      }
      const text=await response.text();
      // The server can return a u64 balance. Capture its exact decimal source
      // before JavaScript rounds a value above Number.MAX_SAFE_INTEGER.
      const data=JSON.parse(text,(key,value,context)=>{
        if(method==='getBalance'&&key==='value'&&typeof value==='number'){
          if(!context?.source&&!Number.isSafeInteger(value))throw unavailable();
          return context?.source??String(value);
        }
        return value;
      });
      if(data?.error||data?.id!==1||data.jsonrpc!=='2.0'||data.result==null)throw unavailable();
      return data.result;
    }catch{
      metrics.failures++;
      throw unavailable();
    }finally{
      metrics.lastLatencyMs=Math.round(performance.now()-start);
    }
  }
  async function verify(node){
    if(node.verifiedUntil>now())return;
    await share(node,async()=>{
      if(await call(node,'getGenesisHash')!==clusters[network].genesis){
        node.quarantined=true;
        throw unavailable();
      }
      node.verifiedUntil=now()+60000;
    });
  }
  async function read(task){
    for(const node of nodes){
      if(node.quarantined||now()<node.retry)continue;
      try{
        await verify(node);
        const result=await task(node);
        node.failures=0;
        metrics.verified=true;
        return result;
      }catch{
        node.verifiedUntil=0;
        node.failures++;
        const wait=Math.min(60000,1000*2**Math.min(node.failures,6))*(0.8+Math.random()*0.4);
        node.retry=Math.max(node.retry,now()+Math.ceil(wait));
      }
    }
    metrics.verified=false;
    throw unavailable();
  }
  return {
    health(){
      if(healthCache&&now()-healthCache.checkedAt<15000)return Promise.resolve(healthCache);
      return share('health',()=>read(async node=>{
        const started=performance.now();
        const [health,slot,height]=await Promise.all([
          call(node,'getHealth'),call(node,'getSlot',[commitment]),call(node,'getBlockHeight',[commitment])
        ]);
        if(health!=='ok'||![slot,height].every(n=>Number.isSafeInteger(n)&&n>=0))throw unavailable();
        healthCache={network,verified:true,health,slot,height,latencyMs:Math.round(performance.now()-started),checkedAt:now()};
        return healthCache;
      }));
    },
    wallet(address){
      if(!addressPattern.test(address))throw unavailable();
      return share('wallet:'+address,()=>read(async node=>{
        const [balance,items]=await Promise.all([
          call(node,'getBalance',[address,commitment]),
          call(node,'getSignaturesForAddress',[address,{...commitment,limit:10}])
        ]);
        if(typeof balance.value!=='string'||!/^\d{1,20}$/.test(balance.value)||
           BigInt(balance.value)>18446744073709551615n||!Array.isArray(items))throw unavailable();
        const history=[];
        const seen=new Set();
        for(const item of items.slice(0,10)){
          if(typeof item?.signature!=='string'||!signaturePattern.test(item.signature)||
             !Number.isSafeInteger(item.slot)||!Object.hasOwn(item,'err'))throw unavailable();
          if(seen.has(item.signature))continue;
          seen.add(item.signature);
          history.push({signature:item.signature,slot:item.slot,failed:item.err!==null,
            time:Number.isSafeInteger(item.blockTime)?item.blockTime*1000:null});
        }
        return {network,lamports:balance.value,history,updatedAt:now()};
      }));
    },
    stats:()=>({...metrics,quarantined:nodes.filter(n=>n.quarantined).length})
  };
}

export function readersFor(config,fetcher=fetch,now=Date.now){
  const readers={};
  for(const name of ['mainnet','devnet']){
    if(config.enabled[name])readers[name]=createReader(name,config.endpoints[name],fetcher,now);
  }
  return readers;
}
