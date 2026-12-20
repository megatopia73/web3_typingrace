import {randomUUID} from 'node:crypto';
import {clusters,rpcEndpoint} from '../networks.mjs';
import {compileIntent,checkWire,MAX_FEE,UserError,requireThat} from './policy.mjs';

const finalized={commitment:'finalized'};
const confirmed={commitment:'confirmed'};
const positive=x=>Number.isSafeInteger(x)&&x>0;
const signaturePattern=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
function valid(ok){requireThat(ok,'Incomplete Mainnet response. Check again without sending another transfer.',503)}
function feeValue(value){
  requireThat(positive(value)&&value<=MAX_FEE,'Fee unavailable or over the 10,000 lamport limit. Run a fresh preview.');
  return value;
}

function inspectReceipt(d,result){
  const {meta,transaction,slot}=result;
  valid(positive(slot)&&Array.isArray(transaction)&&transaction[1]==='base64'&&meta&&Object.hasOwn(meta,'err'));
  const signature=checkWire(d,transaction[0]);
  valid(!d.signature||signature===d.signature);
  const fee=feeValue(meta.fee);
  // First two accounts are the sole signer/payer and the sole other writable
  // account. All three remaining keys are read-only program IDs.
  const pre=meta.preBalances,post=meta.postBalances;
  valid(fee===d.fee&&Array.isArray(pre)&&Array.isArray(post)&&pre.length===5&&post.length===5);
  const success=meta.err===null;
  valid(success||typeof meta.err==='string'||(meta.err&&typeof meta.err==='object'));
  for(const i of [0,1]){
    valid(positive(pre[i])&&positive(post[i]));
    const delta=success?(i===0?-d.amount:d.amount):0;
    valid(post[i]-pre[i]===delta-(i===0?fee:0));
  }
  valid(pre.slice(2).every((n,i)=>Number.isSafeInteger(n)&&n===post[i+2]));
  return {status:success?'finalized':'failed',fee,signature,slot};
}

// One pinned HTTPS endpoint. No general-purpose RPC method leaves this module.
export function mainnetClient(url,fetcher=fetch,now=Date.now){
  const endpoint=rpcEndpoint('mainnet',url);
  requireThat(new URL(endpoint).origin==='https://mainnet.helius-rpc.com',
    'Configure a dedicated Helius Mainnet endpoint with npm run mainnet:helius.');
  let cooldown=0,quarantined=false,verification;
  async function call(method,params=[]){
    requireThat(!quarantined,'Wrong Solana network. Stop and check the Mainnet settings.',503);
    requireThat(now()>=cooldown,'Mainnet RPC is cooling down. Check again shortly.',429);
    try{
      const response=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(16000),
        headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
      if(response.status===429){
        const hint=response.headers.get('retry-after');
        const wait=Number(hint)*1000||Date.parse(hint)-now()||6000;
        cooldown=now()+Math.max(4000,Math.min(wait,300000));
        throw new UserError('Helius rate limit. Wait before checking again.',429);
      }
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data?.id!==1||data.jsonrpc!=='2.0'||data.error||!Object.hasOwn(data,'result'))throw Error();
      return data.result;
    }catch(e){
      if(e instanceof UserError)throw e;
      throw new UserError('Mainnet RPC unavailable. Check status before trying again.',503);
    }
  }
  function verify(){
    verification??=call('getGenesisHash').then(hash=>{
      if(hash!==clusters.mainnet.genesis)quarantined=true;
      requireThat(!quarantined,'Wrong Solana network. No transfers allowed.',503);
      return true;
    }).finally(()=>{verification=null});
    return verification;
  }
  async function balances(pair){
    await verify();
    const result=await call('getMultipleAccounts',[[pair.sender,pair.site],{...finalized,encoding:'base64'}]);
    valid(Array.isArray(result?.value)&&result.value.length===2);
    return Object.fromEntries(['sender','site'].map((role,i)=>{
      const a=result.value[i];
      valid(a===null||Number.isSafeInteger(a?.lamports)&&a.lamports>=0);
      return [role,a?.lamports??0];
    }));
  }
  async function accounts(d){
    const [response,rent]=await Promise.all([
      call('getMultipleAccounts',[[d.from,d.to],{...confirmed,encoding:'base64',minContextSlot:d.slot}]),
      call('getMinimumBalanceForRentExemption',[0,confirmed])
    ]);
    valid(positive(rent)&&response?.value?.length===2);
    const [from,to]=response.value.map((a,i)=>{
      const who=(d.leg==='outbound')===(i===0)?'Sender':'MegaRace Site Test';
      requireThat(a&&a.owner==='11111111111111111111111111111111'&&a.executable===false&&
        a.data?.[0]===''&&a.data?.[1]==='base64'&&(a.space===undefined||a.space===0)&&positive(a.lamports),
        who+' must be an existing, funded plain SOL wallet. Check the account in Phantom.');
      const required=rent+(i===0?d.amount+MAX_FEE:d.leg==='outbound'?MAX_FEE:0);
      requireThat(a.lamports>=required,who+' needs at least '+required+' lamports for rent, principal and fee reserves.');
      return a.lamports;
    });
    return {from,to};
  }
  async function windowCheck(d,min){
    const config={...confirmed,minContextSlot:d.slot};
    const [height,ok]=await Promise.all([call('getBlockHeight',[config]),call('isBlockhashValid',[d.blockhash,config])]);
    requireThat(positive(height)&&d.lastHeight-height>=min&&d.lastHeight-height<=160&&ok?.value===true,
      'Signing window expired or too short. Check status and run a fresh preview.');
  }
  async function preview({from,to,leg,amount}){
    await verify();
    const anchor=await call('getSignaturesForAddress',[from,{...finalized,limit:1}]);
    requireThat(signaturePattern.test(anchor?.[0]?.signature),'The paying wallet needs a finalized funding history.');
    const latest=await call('getLatestBlockhash',[confirmed]);
    const d={id:randomUUID(),from,to,leg,amount,blockhash:latest?.value?.blockhash,
      lastHeight:latest?.value?.lastValidBlockHeight,slot:latest?.context?.slot,anchor:anchor[0].signature};
    valid(positive(d.lastHeight)&&positive(d.slot)&&typeof d.blockhash==='string');
    const {wire,message}=compileIntent(d);
    const [funds,fee]=await Promise.all([accounts(d),call('getFeeForMessage',[message.toString('base64'),confirmed])]);
    d.fee=feeValue(fee?.value);
    d.balances=funds;
    const sim=await call('simulateTransaction',[wire.toString('base64'),{
      ...confirmed,encoding:'base64',minContextSlot:d.slot,sigVerify:false,replaceRecentBlockhash:false
    }]);
    requireThat(sim?.value?.err===null,'Simulation failed. Check both balances and try a new preview.');
    await windowCheck(d,75);
    return d;
  }
  async function preflight(d){
    await verify();
    const [balances,fee]=await Promise.all([accounts(d),
      call('getFeeForMessage',[compileIntent(d).message.toString('base64'),confirmed]),windowCheck(d,25)]);
    requireThat(feeValue(fee?.value)===d.fee&&balances.from===d.balances.from&&balances.to===d.balances.to,
      'Fee or balance changed. Check status before a new preview.');
  }
  async function broadcast(d,wire){
    requireThat(checkWire(d,wire)===d.signature,'Signature mismatch.');
    await verify();
    const sig=await call('sendTransaction',[wire,{encoding:'base64',maxRetries:0,skipPreflight:false,
      preflightCommitment:'confirmed',minContextSlot:d.slot}]);
    valid(sig===d.signature);
  }
  const receipt=sig=>call('getTransaction',[sig,{...finalized,encoding:'base64',maxSupportedTransactionVersion:0}]);
  async function status(sig){
    const r=await call('getSignatureStatuses',[[sig],{searchTransactionHistory:true}]);
    valid(Array.isArray(r?.value)&&r.value.length===1);
    return r.value[0];
  }
  async function resolve(d,seen,recordObservation=()=>{}){
    await verify();
    if(d.signature){
      const s=await status(d.signature);
      if(s!==null){
        recordObservation();
        if(s.confirmationStatus!=='finalized')return {seen:true};
        const tx=await receipt(d.signature);
        if(!tx)return {seen:true};
        const result=inspectReceipt(d,tx);
        valid(result.slot===s.slot&&Object.hasOwn(s,'err')&&(s.err===null)===(result.status==='finalized'));
        return result;
      }
      const tx=await receipt(d.signature);
      if(tx!==null){recordObservation();return inspectReceipt(d,tx)}
      // A disappearing observation is ambiguous even beyond the normal lifetime.
      if(seen)return {seen:true};
    }
    const config={...finalized,minContextSlot:d.slot};
    const height=await call('getBlockHeight',[config]);
    valid(positive(height));
    if(height<=d.lastHeight+32)return {};
    const validHash=await call('isBlockhashValid',[d.blockhash,config]);
    if(validHash?.value!==false)return {};
    // Cover a rejected/lost popup or a crash before signature delivery. Require
    // complete finalized payer history back to a known pre-draft anchor.
    const root=await call('getSlot',[config]);
    valid(positive(root)&&root>=d.slot);
    const history=await call('getSignaturesForAddress',[d.from,{...config,minContextSlot:root,limit:100}]);
    valid(Array.isArray(history));
    const end=history.findIndex(x=>x.signature===d.anchor);
    requireThat(end>=0,'History incomplete. Transfer locked until the original receipt can be verified.',503);
    const expected=compileIntent(d).message;
    for(const item of history.slice(0,end)){
      valid(signaturePattern.test(item.signature));
      if(d.signature&&item.signature!==d.signature)continue;
      if(d.signature)recordObservation();
      const tx=await receipt(item.signature);
      valid(tx?.transaction?.[1]==='base64');
      const raw=Buffer.from(tx.transaction[0],'base64');
      if(d.signature||raw.subarray(65).equals(expected)){
        recordObservation();
        const result=inspectReceipt(d,tx);
        valid(result.signature===item.signature);
        return result;
      }
    }
    if(d.signature){
      const check=await status(d.signature);
      if(check!==null)return {seen:true};
      const tx=await receipt(d.signature);
      if(tx!==null){recordObservation();return inspectReceipt(d,tx)}
    }
    return {status:'expired'};
  }
  return {verify,balances,preview,preflight,broadcast,resolve};
}
