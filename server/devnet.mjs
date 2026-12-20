import {split} from '../app/stakes.mjs';
import {acceptSignature,STAKE,traceDeposit} from './devnet-chain.mjs';
const deny=(status,msg)=>{throw Object.assign(Error(msg),{status})};
export const isDev=mode=>mode.startsWith('dev-');
export const baseMode=mode=>mode.replace(/^dev-/,'');
export function paymentView(f,role){
 const own=f.deposits[role];
 return {network:'devnet',...split(f.stake??STAKE),deadline:f.deadline,
   own:own?.status||'awaiting',deposits:Object.fromEntries(Object.entries(f.deposits).map(([k,v])=>[k,v.status])),
   depositSignature:own?.signature,settlement:f.settlement?.status||null,receipt:f.settlement?.signature||null,complete:!!f.complete,
   rpcNotice:f.rpcNotice||null,lastDepositError:own?.lastError||null,resolution:f.resolution||null};
}
export async function paymentRow(tx,id){
 const [row]=await tx.sql('SELECT data FROM devnet_payments WHERE room_id=?'+tx.lock,[id]);
 return row?JSON.parse(row.data):null;
}
const storePayment=(tx,id,f)=>tx.sql('UPDATE devnet_payments SET data=?,active=? WHERE room_id=?',[JSON.stringify(f),f.complete?0:1,id]);
export async function initPayment(tx,id,host,stake){await tx.sql('INSERT INTO devnet_payments VALUES (?,?,?)',[id,1,JSON.stringify({stake,wallets:{host},deposits:{},deadline:null})])}
export async function pairPayment(tx,id,guest,now){const f=await paymentRow(tx,id);if(f.wallets.host===guest)deny(409,'Use two different devnet wallets.');f.wallets.guest=guest;f.deadline=now+300000;await storePayment(tx,id,f)}
export function devnetService(db,chain,now=Date.now){
 const inFlight=new Map();
 function once(key,task){
   if(!inFlight.has(key))inFlight.set(key,task().finally(()=>inFlight.delete(key)));
   return inFlight.get(key);
 }

 // Only database work and local validation run under the room lock.
 // Every RPC result is applied to a newly locked, current version of the room.
 function locked(id,fn){
   return db.transaction(async tx=>{
     const [room]=await tx.sql("SELECT r.* FROM rooms r JOIN race_networks n ON n.room_id=r.id WHERE r.id=? AND n.network='devnet'"+tx.lock,[id]);
     if(!room||room.id!==id||!isDev(room.mode))deny(404,'Devnet race not found.');
     room.state=JSON.parse(room.state);
     const f=await paymentRow(tx,id);
     if(f.authority&&f.authority!==chain.sponsor)deny(503,'Restore the original devnet server key for this room.');
     const before=JSON.stringify(f);
     f.authority=chain.sponsor;
     const result=await fn(tx,room,f);
     if(JSON.stringify(f)!==before)await storePayment(tx,id,f);
     return result;
   });
 }
 const funding=(room,f)=>room.phase==='funding'&&now()<f.deadline;
 function seat(room,f,wallet){
   const role=Object.keys(f.wallets).find(k=>f.wallets[k]===wallet);
   if(!role)deny(403,'Sign in with the wallet registered in this race.');
   if(!funding(room,f))deny(409,'The deposit window is closed.');
   return role;
 }
 async function checkWallet(tx,id,wallet){
   if(!chain.durableDeposit)return;
   const rows=await tx.sql('SELECT data FROM devnet_payments WHERE active=1 AND room_id<>?',[id]);
   for(const row of rows){
     const other=JSON.parse(row.data);
     for(const [role,address] of Object.entries(other.wallets)){
       const d=other.deposits[role];
       if(address===wallet&&d?.nonceAccount&&d.status==='pending')
         deny(409,'Your previous deposit is still confirming. Check Race history before retrying.');
     }
   }
 }
 function clientDraft(d){
   return {unsigned:d.unsigned,network:'devnet',durable:!!d.nonceAccount,simulated:!!d.simulated,
     ageMs:Math.max(0,now()-d.preparedAt)};
 }
 async function prepare(id,wallet,standard){
   const start=performance.now();
   const plan=await locked(id,async(tx,room,f)=>{
     const role=seat(room,f,wallet);
     const old=f.deposits[role];
     if(['pending','finalized'].includes(old?.status))deny(409,'Deposit already submitted.');
     await checkWallet(tx,id,wallet);
     if(old?.status==='draft'&&old.simulated&&(!standard||!old.nonceAccount)&&
        now()-old.preparedAt<(old.nonceAccount?60000:5000))return {cached:clientDraft(old)};
     return {stake:f.stake??STAKE,previous:old?.message,previousStatus:old?.status};
   });
   if(plan.cached)return plan.cached;
   const draft=chain.durableDeposit&&!standard?
     await chain.durableDeposit(id,wallet,plan.stake):await chain.deposit(id,wallet,plan.stake);
   const result=await locked(id,(tx,room,f)=>{
     const role=seat(room,f,wallet);
     const old=f.deposits[role];
     if(old?.message!==plan.previous||old?.status!==plan.previousStatus){
       if(old?.status==='draft')return clientDraft(old);
       deny(409,'Deposit state changed. Check the latest status.');
     }
     draft.preparedAt=now();
     f.deposits[role]=draft;
     return clientDraft(draft);
   });
   traceDeposit('prepared',{room:id.slice(0,8),durable:result.durable,ms:Math.round(performance.now()-start)});
   return result;
 }
 async function submit(id,wallet,wire){
   if(typeof wire!=='string'||!wire||wire.length>2000)deny(400,'Invalid transaction.');
   const start=performance.now();
   const receipt=await locked(id,async(tx,room,f)=>{
     const role=seat(room,f,wallet);
     const draft=f.deposits[role];
     if(!draft)deny(409,'Prepare a deposit first.');
     if(draft.wire===wire||draft.walletWire===wire)return {signature:draft.signature};
     if(draft.status!=='draft')deny(409,'Deposit already submitted.');
     if(draft.nonceAccount)await checkWallet(tx,id,wallet);
     const payment=acceptSignature(draft,wire,wallet);
     if(draft.nonceAccount||draft.vaultSigner){
       payment.walletWire=wire;
       const signing=performance.now();
       chain.authorize(payment,id);
       traceDeposit('co-sign',{ms:performance.now()-signing});
     }
     payment.submittedAt=now();
     f.deposits[role]=payment;
     return {signature:payment.signature};
   });
   traceDeposit('submission committed',{room:id.slice(0,8),ms:performance.now()-start});
   return receipt;
 }

 function reconcile(id,role,entry,broadcast){
   return once('receipt:'+entry.signature,async()=>{
     const isSettlement=role==='settlement';
     const get=f=>isSettlement?f.settlement:f.deposits[role];
     const current=f=>get(f)?.status==='pending'&&get(f).signature===entry.signature;
     const canSend=()=>locked(id,(tx,room,f)=>current(f)&&(isSettlement||funding(room,f)));
     try{
       entry.status=await chain.reconcile(entry,{broadcast,canSend});
       delete entry.lastError;
     }catch(e){
       entry.lastError=/HTTP 429/.test(e.message)?'Devnet HTTP 429. Retrying after cooldown.':'Devnet confirmation delayed';
       console.warn('Devnet confirmation deferred',id.slice(0,8),entry.lastError);
     }
     await locked(id,(tx,room,f)=>{
       if(!current(f))return;
       if(entry.status==='finalized')entry.finalizedAt=now();
       if(isSettlement){
         f.settlement=entry;
         if(entry.status==='finalized')f.complete=true;
       }else f.deposits[role]=entry;
       const pending=[...Object.values(f.deposits),f.settlement];
       f.rpcNotice=pending.find(d=>d?.status==='pending'&&d.lastError)?.lastError||null;
     });
     traceDeposit('reconciled',{room:id.slice(0,8),role,status:entry.status,
       broadcastMs:entry.lastBroadcast&&entry.lastBroadcast-entry.submittedAt,
       seenMs:entry.firstSeenAt&&entry.firstSeenAt-entry.submittedAt,
       finalizedMs:entry.finalizedAt&&entry.finalizedAt-entry.submittedAt});
   });
 }

 async function advance(tx,room,f){
   if(f.complete||room.phase==='waiting')return;
   const paid=Object.keys(f.deposits).filter(k=>f.deposits[k].status==='finalized');
   const update=async phase=>{
     room.phase=phase;
     await tx.sql('UPDATE rooms SET phase=?,state=?,touched=? WHERE id=?',[phase,JSON.stringify(room.state),now(),room.id]);
   };
   if(room.phase==='funding'){
     if(now()>=f.deadline)await update('closed');
     else if(paid.length===2){
       room.state.start=now()+5000;
       await update('racing');
       traceDeposit('countdown',{room:room.id.slice(0,8),start:room.state.start});
     }
   }
   if(room.phase==='racing'&&now()-room.state.start>600000){
     room.state.winner='cancelled';
     await update('closed');
   }
   if(!['done','closed'].includes(room.phase))return;
   if(Object.values(f.deposits).some(d=>d.status==='pending'))return;
   if(!paid.length){f.complete=true;return}
   if(room.phase==='done'&&now()-(room.state.settledAt||0)<3000)return;
   if(f.settlement?.status==='finalized'){f.complete=true;return}
   if(f.settlement?.status==='pending')return;
   const winner=room.state.winner;
   const win=paid.length===2&&['host','guest'].includes(winner);
   f.resolution=win?'payout':'refund';
   const {stake,prize,fee}=split(f.stake??STAKE);
   const outputs=win?[{to:f.wallets[winner],amount:prize},{to:chain.sponsor,amount:fee}]:
     paid.map(k=>({to:f.wallets[k],amount:stake}));
   return {outputs,previous:f.settlement?.signature,winner};
 }

 async function step(id){
   const work=await locked(id,(tx,room,f)=>{
     if(f.complete||room.phase==='waiting')return;
     const deposits=Object.entries(f.deposits).filter(([,d])=>d.status==='pending');
     return {deposits,broadcast:funding(room,f),settlement:f.settlement};
   });
   if(!work)return;
   if(work.settlement?.status==='pending'){
     await reconcile(id,'settlement',work.settlement,true);
     return;
   }
   await Promise.all(work.deposits.map(([role,d])=>reconcile(id,role,d,work.broadcast)));
   const plan=await locked(id,advance);
   if(!plan)return;
   await once('settle:'+id,async()=>{
     const settlement=await chain.settlement(id,plan.outputs);
     await locked(id,(tx,room,f)=>{
       if(f.complete||f.settlement?.signature!==plan.previous||room.state.winner!==plan.winner)return;
       if(plan.previous===settlement.signature)return;
       // Persist the authorized bytes before any worker can broadcast them.
       f.settlement={...settlement,submittedAt:now()};
     });
   });
 }

 return {
   prepare:(id,wallet,standard=false)=>once('prepare:'+id+':'+wallet,()=>prepare(id,wallet,standard)),
   submit,step,
   async tick(){
     const rows=await db.transaction(tx=>tx.sql("SELECT p.room_id FROM devnet_payments p JOIN rooms r ON r.id=p.room_id WHERE p.active=1 AND r.phase<>'waiting' ORDER BY r.touched"));
     const queue=rows.values();
     async function worker(){
       for(const {room_id} of queue){
         try{await step(room_id)}
         catch{console.warn('Devnet reconciliation deferred',room_id.slice(0,8))}
       }
     }
     await Promise.all(Array.from({length:Math.min(6,rows.length)},worker));
   }
 };
}
