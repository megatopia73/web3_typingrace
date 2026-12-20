import {randomBytes,createHash} from 'node:crypto';
import {requireThat,roles,label,verifyProof,compileIntent,checkWire,MAX_FEE,MAX_AMOUNT} from './policy.mjs';

const token=()=>randomBytes(24).toString('hex');
const digest=s=>createHash('sha256').update(s).digest('hex');
export const PROOF_MS=30*60_000;
export function service({ledger,rpc,readPair,origin,now=Date.now}){
  let checking,notice='';
  const pair=()=>{
    const p=readPair();
    ledger.assertPair(p);
    return p;
  };
  function current(session,test,needProof=false){
    requireThat(pair(),'Run npm run mainnet:wallet-setup first.');
    const row=ledger.latest();
    requireThat(row?.id===test&&row.phase!=='done','Test changed. Refresh this page.');
    if(needProof)requireThat(roles.every(role=>verified(session,row,role)),'Verify both accounts for this test again.',403);
    return row;
  }
  const verified=(session,row,role)=>!!row&&session.proofs?.[role]?.test===row.id&&session.proofs[role].until>now();
  function view(session){
    const wallets=pair(),row=ledger.latest();
    const test=row&&wallets?.sender===row.sender&&wallets?.site===row.site?
      {id:row.id,amount:row.amount,phase:row.phase,history:ledger.history(row.id)}:null;
    return {wallets,previous:row?.id??null,test,notice,limit:MAX_AMOUNT,cap:MAX_FEE,
      verified:Object.fromEntries(roles.map(role=>[role,!!test&&verified(session,row,role)]))};
  }
  function open(session,{previous,amount}){
    const p=pair();
    requireThat(p,'Configure two accounts in Terminal first.');
    ledger.open(p,amount,previous,now());
    session.proofs={};
    session.challenge=session.preview=null;
    notice='';
    return view(session);
  }
  function challenge(session,{test,role}){
    const row=current(session,test);
    requireThat(roles.includes(role),'Choose a known wallet role.',400);
    const nonce=token(),expires=now()+120000;
    const message=['MegaRace local wallet verification',origin,'Network: Solana Mainnet',
      'Prove control of '+label[role]+': '+row[role],'Sender: '+row.sender,'Site test: '+row.site,
      'This message authorizes no transaction or transfer.','Test: '+test,'Nonce: '+nonce,
      'Expires: '+new Date(expires).toISOString()].join('\n');
    session.challenge={test,role,expires,message};
    return {message};
  }
  function prove(session,{test,role,signature}){
    const row=current(session,test),c=session.challenge;
    session.challenge=null;
    requireThat(c&&c.test===test&&c.role===role&&c.expires>now()&&typeof signature==='string'&&
      verifyProof(row[role],c.message,signature),'Proof invalid, expired or already used. Verify again.',401);
    session.proofs??={};
    session.proofs[role]={test,until:now()+PROOF_MS};
    ledger.recordProof(test,role,now());
    return view(session);
  }
  async function preview(session,{test}){
    const row=current(session,test,true);
    requireThat(!ledger.active(),'Wait for the existing attempt to resolve.');
    const previous=ledger.lastId(test);
    const out=row.phase==='outbound';
    session.preview=null;
    const plan=await rpc.preview({from:out?row.sender:row.site,to:out?row.site:row.sender,leg:row.phase,amount:row.amount});
    requireThat(current(session,test,true).phase===row.phase&&ledger.lastId(test)===previous&&!ledger.active(),
      'A different request changed this test. Refresh.');
    const expires=now()+20000;
    session.preview={test,plan,expires,previous};
    const {id,leg,from,to,fee,balances,amount}=plan;
    return {test,id,leg,from,to,fee,cap:MAX_FEE,balances,amount,expires};
  }
  function arm(session,{test,id,account}){
    current(session,test,true);
    const p=session.preview;
    session.preview=null;
    requireThat(p&&p.test===test&&p.plan.id===id&&p.plan.from===account&&p.expires>now(),
      'Account changed or preview expired. Simulate again.');
    const expires=Math.min(...roles.map(role=>session.proofs[role].until),now()+90000);
    requireThat(expires>now()+15000,'Verify both wallets again before signing.');
    ledger.reserve(test,p.plan,digest(session.csrf),expires,p.previous,now());
    notice='';
    return {unsigned:compileIntent(p.plan).wire.toString('base64')};
  }
  async function submit(session,{test,id,wire}){
    const a=ledger.attempt(id);
    requireThat(a&&a.test===test&&a.owner===digest(session.csrf),'Unknown approval. Refresh the page.',403);
    const plan=JSON.parse(a.plan);
    const signature=checkWire(plan,wire);
    if(a.signature===signature)return view(session);
    const row=current(session,test,true);
    requireThat(a.status==='signing'&&a.expires>now()&&row.phase===a.leg,
      'Approval expired or already submitted. Check status.');
    await rpc.preflight(plan);
    current(session,test,true);
    requireThat(a.expires>now(),'Approval expired. Wait for status.');
    if(ledger.claim(id,signature,now())){
      try{await rpc.broadcast({...plan,signature},wire)}
      catch{notice='Broadcast uncertain. Checking the original signature only. Do not send again.'}
    }else requireThat(ledger.attempt(id)?.signature===signature,'Approval invalidated. Check status.');
    return view(session);
  }
  function invalidate(session){
    session.challenge=session.preview=null;
    ledger.invalidate(digest(session.csrf));
    return {invalidated:true};
  }
  // Restart-safe, read-only reconciliation. Never persist raw signed bytes
  // or attempt a second submission, even if the first HTTP response was lost.
  function reconcile(){
    const a=ledger.active();
    if(!a)return;
    if(a.status==='signing'&&now()<a.created+50000)return;
    checking??=(async()=>{
      try{
        // Save even conflicting observations before requesting more history.
        // A later provider outage must never make a seen signature replaceable.
        const outcome=await rpc.resolve({...JSON.parse(a.plan),signature:a.signature},!!a.seen,
          ()=>ledger.resolve(a,{seen:true},now()));
        ledger.resolve(a,outcome,now());
        notice=outcome.status?'':outcome.seen?'Seen on Mainnet. Awaiting a verified finalized receipt.':notice;
      }catch{notice='Waiting for reliable Mainnet history. This attempt stays locked. Check the receipt before retrying.'}
    })().finally(()=>{checking=null});
    return checking;
  }
  async function network(){
    const p=pair();
    if(!p){await rpc.verify();return {verified:true}}
    return {verified:true,balances:await rpc.balances(p)};
  }
  return {view,open,challenge,prove,preview,arm,submit,invalidate,reconcile,network,token};
}
