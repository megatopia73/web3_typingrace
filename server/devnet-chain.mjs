import {clusters,rpcEndpoint} from './networks.mjs';
import {durableTransfer,invalidateMessage,nonceValue,setupMessage,standardTransfer,validatePaymentMessage} from './nonce-wire.mjs';
// Limited to System Program transfers on the public Solana development cluster.
import {createHmac,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const STAKE=10000000, PRIZE=16000000, FEE=4000000;
export const RPC=clusters.devnet.public;
const genesis=clusters.devnet.genesis;
export function encode58(bytes){
 let n=BigInt('0x'+Buffer.from(bytes).toString('hex')),out='';
 while(n){out=alphabet[Number(n%58n)]+out;n/=58n}
 for(const b of bytes){if(b)break;out='1'+out}return out;
}
export function decodeKey(address){
 let n=0n;for(const c of address){const i=alphabet.indexOf(c);if(i<0)throw Error('Invalid public key');n=n*58n+BigInt(i)}
 if(n>=1n<<256n)throw Error('Invalid public key');
 const bytes=Buffer.from(n.toString(16).padStart(64,'0'),'hex');
 if(encode58(bytes)!==address)throw Error('Invalid public key');return bytes;
}
function pubKey(bytes){return createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bytes]),format:'der',type:'spki'})}
export function keyFor(seed){
 const key=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});
 return {address:encode58(createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32)),sign:msg=>sign(null,msg,key)};
}
export function transferMessage(payer,source,outputs,blockhash){
 const signers=[...new Set([payer,source])],keys=[...new Set([...signers,...outputs.map(o=>o.to),'11111111111111111111111111111111'])];
 const ix=outputs.map(({to,amount})=>{
   const data=Buffer.alloc(12);data.writeUInt32LE(2);data.writeBigUInt64LE(BigInt(amount),4);
   return Buffer.concat([Buffer.from([keys.length-1,2,keys.indexOf(source),keys.indexOf(to),12]),data]);
 });
 return Buffer.concat([Buffer.from([signers.length,0,1,keys.length]),...keys.map(decodeKey),decodeKey(blockhash),Buffer.from([ix.length]),...ix]);
}
export function traceDeposit(stage,fields){
 if(['1','true'].includes(process.env.MEGARACE_TRACE))console.info('[devnet]',stage,JSON.stringify(fields));
}

export function acceptSignature(draft,wire,address){
 const started=performance.now();
 const bytes=Buffer.from(wire,'base64');
 const expected=Buffer.from(draft.message,'base64');
 const slots=expected[0];
 if(bytes.length>1232||bytes[0]!==slots||bytes.toString('base64')!==wire)
   throw Object.assign(Error('Invalid transaction or signature slots.'),{status:400});
 const msg=bytes.subarray(1+64*slots),sig=bytes.subarray(1,65);
 const valid=verify(null,msg,pubKey(decodeKey(address)),sig);
 const trace=['1','true'].includes(process.env.MEGARACE_TRACE)?{slots,signatureValid:valid}:null;
 try{
   if(!valid||!expected.subarray(4,36).equals(decodeKey(address)))
     throw Object.assign(Error('Phantom deposit rejected: driver signature did not verify.'),{status:400});
   validatePaymentMessage(msg,expected,!!draft.nonceAccount,trace);
   return {...draft,wire,signature:encode58(sig),status:'pending'};
 }finally{
   if(trace)traceDeposit('wallet verification',{...trace,ms:performance.now()-started});
 }
}
export function createChain(secret,fetcher=fetch,endpoints){
 if(!/^[0-9a-f]{64}$/i.test(secret||''))return null;
 const configured=endpoints??[process.env.MEGARACE_DEVNET_RPC_URL||RPC,process.env.MEGARACE_DEVNET_RPC_FALLBACK_URL||RPC];
 const urls=[...new Set(Array.isArray(configured)?configured:[configured])];
 const clients=urls.map(url=>endpointClient(secret,fetcher,url));
 async function run(method,args){
   const failures=[];
   for(const [index,client] of clients.entries()){
     try{return await client[method](...args)}
     catch(err){
       if(!err.retryable)throw err;
       failures.push((index?'Backup':'Primary')+' · '+err.message);
     }
   }
   throw Object.assign(Error(failures.join(' | ')),{status:503});
 }
 return {sponsor:clients[0].sponsor,authorize:clients[0].authorize,
   nonceReady:(...args)=>run('nonceReady',args),nonceSetup:(...args)=>run('nonceSetup',args),sendSetup:(...args)=>run('sendSetup',args),durableDeposit:(...args)=>run('durableDeposit',args),vault:clients[0].vault,deposit:(...args)=>run('deposit',args),
   settlement:(...args)=>run('settlement',args),reconcile:(...args)=>run('reconcile',args)};
}
function endpointClient(secret,fetcher,endpoint){
 if(!/^[0-9a-f]{64}$/i.test(secret||''))return null;
 const derive=label=>keyFor(createHmac('sha256',Buffer.from(secret,'hex')).update('MegaRace devnet v1/'+label).digest());
 const sponsor=derive('fee-payer');
 const url=new URL(rpcEndpoint('devnet',endpoint));
 let validatedUntil=0,checkingNetwork;
 const cooldowns=new Map();
 async function rpc(method,params=[]){
   const start=performance.now();
   try{return await request(method,params)}
   finally{traceDeposit('rpc',{method,ms:Math.round(performance.now()-start)})}
 }
 async function request(method,params){
  const previous=cooldowns.get(method);
  if(previous&&Date.now()<previous.until)throw Object.assign(Error(previous.reason+' (retry in '+Math.ceil((previous.until-Date.now())/1000)+'s)'),{status:503,retryable:true});
  function deferred(reason,wait=0){
    const failures=(previous?.failures||0)+1;
    const message=method+' · '+reason;
    cooldowns.set(method,{reason:message,failures,until:Date.now()+Math.max(wait,Math.min(60000,(1500+Math.random()*500)*2**Math.min(failures,5)))});
    return Object.assign(Error(message),{status:503,retryable:true});
  }
  let res;
  try{res=await fetcher(url.href,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(6000)})}
  catch(e){throw deferred(e.cause?.code||e.name||'Connection failed')}
  if(!res.ok){
    const h=res.headers.get('retry-after');
    const wait=h?(Number.isFinite(Number(h))?Number(h)*1000:Math.max(0,Date.parse(h)-Date.now())||0):0;
    throw deferred('HTTP '+res.status,wait);
  }
  const data=await res.json().catch(()=>null);
  if(!data||typeof data!=='object')throw deferred('Invalid RPC response');
  if(data.error){
    const code=Number(data.error.code);
    if([-32005,-32016,429].includes(code))throw deferred('RPC '+code);
    const message=String(data.error.message);
    // RPC response text can contain sensitive endpoint details.
    const reason=/blockhash not found/i.test(message)?'Blockhash not found':
      /already processed/i.test(message)?'Already processed':'RPC '+code;
    throw Object.assign(Error(method+' · '+reason),{status:503});
  }
  if(!Object.hasOwn(data,'result'))throw deferred('Missing RPC result');
  cooldowns.delete(method);
  return data.result;
 }
 async function guard(){
   if(Date.now()<validatedUntil)return;
   checkingNetwork??=rpc('getGenesisHash').then(result=>{
     if(result!==genesis)throw Error('Unexpected Solana network');
     validatedUntil=Date.now()+300000;
   }).finally(()=>{checkingNetwork=null});
   await checkingNetwork;
 }
 async function latest(config={}){
   await guard();
   const result=await rpc('getLatestBlockhash',[{commitment:'confirmed',...config}]);
   if(!Number.isSafeInteger(result?.value?.lastValidBlockHeight)||!result.value.blockhash)
     throw Object.assign(Error('Missing blockhash or expiry height.'),{status:503,retryable:true});
   return {...result.value,contextSlot:result.context?.slot};
 }
 async function signingWindow(){
   await guard();
   const head=await rpc('getEpochInfo',[{commitment:'confirmed'}]);
   const b=await latest({minContextSlot:head.absoluteSlot});
   const height=await rpc('getBlockHeight',[{commitment:'confirmed',minContextSlot:b.contextSlot}]);
   if(!Number.isSafeInteger(height)||!Number.isSafeInteger(b.lastValidBlockHeight)||b.lastValidBlockHeight-height<120){
     throw Object.assign(Error('The RPC supplied a short signing window. No approval was requested.'),{status:503,retryable:true});
   }
   return {...b,preparedHeight:height};
 }
 const nonceKey=wallet=>derive('approval-nonce/'+wallet);
 async function readNonce(address){
   await guard();const r=await rpc('getAccountInfo',[address,{encoding:'base64',commitment:'finalized'}]);
   if(!r||!Object.hasOwn(r,'value'))throw Object.assign(Error('Nonce lookup unavailable.'),{status:503,retryable:true});
   return nonceValue(r.value,sponsor.address);
 }
 async function simulate(bytes,verifySignatures){
   const r=await rpc('simulateTransaction',[bytes.toString('base64'),{encoding:'base64',commitment:'confirmed',sigVerify:verifySignatures}]);
   if(r?.value?.err===null)return;
   if(!r?.value?.err)throw Object.assign(Error('Simulation unavailable.'),{status:503,retryable:true});
   const insufficient=/insufficient|AccountNotFound/i.test(JSON.stringify(r.value.err))||
     r.value.logs?.some(line=>/insufficient lamports/i.test(line));
   const reason=insufficient?'Check the Devnet balance for the deposit and network fee.':
     'Devnet simulation failed. Check the wallet balance and retry.';
   throw Object.assign(Error(reason),{status:409});
 }
 async function checkSponsor(){
   await guard();
   const balance=await rpc('getBalance',[sponsor.address,{commitment:'finalized'}]);
   if(!Number.isSafeInteger(balance?.value)||balance.value<1000000)
     throw Object.assign(Error('Fund the devnet fee sponsor before opening deposits.'),{status:503});
 }
 async function standardDraft(id,address,amount){
   const b=await signingWindow();
   const start=performance.now();
   const msg=standardTransfer(address,derive('vault/'+id).address,amount,b.blockhash);
   const bytes=Buffer.concat([Buffer.from([2]),Buffer.alloc(128),msg]);
   traceDeposit('build standard',{ms:performance.now()-start});
   await simulate(bytes,false);
   return {message:msg.toString('base64'),unsigned:bytes.toString('base64'),simulated:true,vaultSigner:true,
     lastHeight:b.lastValidBlockHeight,blockhash:b.blockhash,contextSlot:b.contextSlot,
     preparedHeight:b.preparedHeight,status:'draft'};
 }
 return {sponsor:sponsor.address,vault:id=>derive('vault/'+id).address,
  authorize(draft,id){
    const signer=draft.nonceAccount?sponsor:derive('vault/'+id);
    const wire=Buffer.from(draft.wire,'base64');
    const msg=wire.subarray(129);
    const keyOffset=msg[0]===128?37:36;
    if(!msg.subarray(keyOffset,keyOffset+32).equals(decodeKey(signer.address)))throw Error('Invalid room signer.');
    signer.sign(msg).copy(wire,65);
    draft.wire=wire.toString('base64');
  },
  async nonceReady(wallet){return !!(await readNonce(nonceKey(wallet).address))},
  async nonceSetup(wallet){
    const key=nonceKey(wallet);if(await readNonce(key.address))return {address:key.address,ready:true};
    const rent=await rpc('getMinimumBalanceForRentExemption',[80]);
    if(!Number.isSafeInteger(rent)||rent<=0||rent>10000000)throw Error('Unexpected nonce rent estimate.');
    const b=await latest(),msg=setupMessage(sponsor.address,key.address,rent,b.blockhash);
    const fee=(await rpc('getFeeForMessage',[msg.toString('base64'),{commitment:'confirmed'}])).value;
    if(!Number.isSafeInteger(fee)||fee<0)throw Error('Could not estimate the devnet fee.');
    const bytes=Buffer.concat([Buffer.from([2]),sponsor.sign(msg),key.sign(msg),msg]);await simulate(bytes,true);
    return {address:key.address,rent,fee,wire:bytes.toString('base64')};
  },
  async sendSetup(wire){await guard();return rpc('sendTransaction',[wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}])},
  async durableDeposit(id,address,amount){
    const nonceAccount=nonceKey(address).address;
    const [blockhash]=await Promise.all([readNonce(nonceAccount),checkSponsor()]);
    if(!blockhash)return standardDraft(id,address,amount);
    const start=performance.now();
    const msg=durableTransfer(address,sponsor.address,nonceAccount,this.vault(id),amount,blockhash);
    const bytes=Buffer.concat([Buffer.from([2]),Buffer.alloc(128),msg]);
    traceDeposit('build durable',{ms:performance.now()-start});
    await simulate(bytes,false);
    return {nonceAccount,blockhash,simulated:true,message:msg.toString('base64'),unsigned:bytes.toString('base64'),status:'draft'};
  },
  async deposit(id,address,amount=STAKE){
    await checkSponsor();
    return standardDraft(id,address,amount);
  },
  async settlement(id,outputs){const b=await latest(),vault=derive('vault/'+id);
   const msg=transferMessage(sponsor.address,vault.address,outputs,b.blockhash);
   const signature=sponsor.sign(msg),wire=Buffer.concat([Buffer.from([2]),signature,vault.sign(msg),msg]);
   return {status:'pending',signature:encode58(signature),wire:wire.toString('base64'),lastHeight:b.lastValidBlockHeight,blockhash:b.blockhash,contextSlot:b.contextSlot}
  },
  async reconcile(tx,{broadcast=true,canSend=async()=>true}={}){
   await guard();
   const finalState=status=>{
     if(status?.confirmationStatus!=='finalized'||status.err===undefined)return 'pending';
     return status.err===null?'finalized':'failed';
   };
   async function status(signature,history){
     const result=await rpc('getSignatureStatuses',[[signature],{searchTransactionHistory:history}]);
     if(!Array.isArray(result?.value)||result.value.length!==1)throw Error('Missing signature status.');
     return result.value[0];
   }
   async function receipt(){
     const result=await rpc('getTransaction',[tx.signature,{commitment:'finalized',encoding:'json',maxSupportedTransactionVersion:0}]);
     if(result===null)return null;
     if(result?.transaction?.signatures?.[0]!==tx.signature||result.meta?.err===undefined)return 'pending';
     return result.meta.err===null?'finalized':'failed';
   }
   async function send(){
     if(!await canSend())return;
     tx.firstAttemptAt??=Date.now();
     const options={encoding:'base64',preflightCommitment:'confirmed',maxRetries:2,minContextSlot:tx.contextSlot};
     const signature=await rpc('sendTransaction',[tx.wire,options]);
     if(signature!==tx.signature)throw Error('Unexpected RPC transaction signature.');
     tx.lastBroadcast=Date.now();
   }
   // Persisted messages can be sent immediately. If acknowledgment was lost,
   // look the original signature up before attempting another broadcast.
   if(broadcast&&!tx.firstAttemptAt&&!tx.lastBroadcast){
     try{await send();return 'pending'}
     catch(e){if(!/blockhash not found|already processed/i.test(e.message))throw e}
   }
   const seen=await status(tx.signature,!!tx.nonceAccount);
   if(seen){
     if(['confirmed','finalized'].includes(seen.confirmationStatus))tx.firstSeenAt??=Date.now();
     return finalState(seen);
   }
   if(tx.nonceAccount){
     const current=await readNonce(tx.nonceAccount);
     if(current===null)return 'pending';
     if(current!==tx.blockhash){
       const found=await receipt();
       if(found)return found;
       // A crash can occur after sending an invalidation but before saving
       // its signature. Reconstruct the same signature from the original nonce.
       if(!broadcast||tx.cancelSignature){
         const cancel=tx.cancelSignature||encode58(sponsor.sign(invalidateMessage(sponsor.address,tx.nonceAccount,tx.blockhash)));
         if(finalState(await status(cancel,true))==='finalized')return 'expired';
       }
       return 'pending';
     }
     if(!broadcast&&(!tx.invalidatedAt||Date.now()-tx.invalidatedAt>15000)){
       const msg=invalidateMessage(sponsor.address,tx.nonceAccount,tx.blockhash);
       const cancellation=sponsor.sign(msg);
       tx.cancelSignature=encode58(cancellation);
       const wire=Buffer.concat([Buffer.from([1]),cancellation,msg]);
       const result=await rpc('sendTransaction',[wire.toString('base64'),{encoding:'base64',preflightCommitment:'confirmed',maxRetries:2}]);
       if(result!==tx.cancelSignature)throw Error('Unexpected nonce cancellation signature.');
       tx.invalidatedAt=Date.now();
     }
   }else{
     const config={commitment:'finalized',minContextSlot:tx.contextSlot};
     const height=await rpc('getBlockHeight',[config]);
     if(!Number.isSafeInteger(height)||!Number.isSafeInteger(tx.lastHeight))return 'pending';
     if(height>tx.lastHeight){
       if(tx.blockhash&&(await rpc('isBlockhashValid',[tx.blockhash,config]))?.value!==false)return 'pending';
       const final=await status(tx.signature,true);
       if(final!==null)return finalState(final);
       const historical=await receipt();
       if(historical)return historical;
       // A previously observed transaction and missing history disagree.
       // Retain its signature for reconciliation instead of collecting twice.
       return tx.firstSeenAt?'pending':'expired';
     }
   }
   if(broadcast&&Date.now()-(tx.lastBroadcast||0)>=15000)await send();
   return 'pending';
  }
 };
}
