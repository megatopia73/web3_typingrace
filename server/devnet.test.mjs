import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createStore} from './store.mjs';
import {raceService} from './races.mjs';
import {devnetService} from './devnet.mjs';
import {createChain,decodeKey,keyFor,STAKE,PRIZE,FEE,transferMessage,acceptSignature} from './devnet-chain.mjs';
const alice=keyFor(randomBytes(32)),bob=keyFor(randomBytes(32));
const hash=keyFor(randomBytes(32)).address;
async function fixture(t,amount='0.01'){
 const store=await createStore({TEST_DB:':memory:'});t.after(()=>store.close());
 let clock=500000,seq=0;const outputs=[],broadcasts=[];
 const base=createChain('ab'.repeat(32));
 const chain={...base,durableDeposit:undefined,async deposit(id,wallet,amount){const msg=transferMessage(wallet,wallet,[{to:base.vault(id),amount}],hash);return {message:msg.toString('base64'),status:'draft',unsigned:Buffer.concat([Buffer.from([1]),Buffer.alloc(64),msg]).toString('base64')}},
 async reconcile(tx){broadcasts.push(tx.signature);return 'finalized'},
 async settlement(id,to){outputs.push(to);return {status:'pending',signature:'settle'+(++seq)}}};
 const now=()=>clock,r=raceService(store,now),p=devnetService(store,chain,now);
 const room=await r.enter('A','dev-friend',alice.address,amount);assert.equal(room.phase,'waiting');
 await r.act('B',room.id,'join',{},bob.address);
 async function pay(key){const {unsigned}=await p.prepare(room.id,key.address);const msg=Buffer.from(unsigned,'base64').subarray(65),wire=Buffer.concat([Buffer.from([1]),key.sign(msg),msg]).toString('base64');
 const first=await p.submit(room.id,key.address,wire);assert.equal((await p.submit(room.id,key.address,wire)).signature,first.signature)}
 return {r,p,chain,outputs,broadcasts,id:room.id,pay,advance:n=>clock+=n};
}
test('funding requires two separately verified deposits; payout intent survives retry',async t=>{
 const {r,p,outputs,id,pay,advance}=await fixture(t);
 assert.equal((await r.act('A',id,'poll')).phase,'funding');
 await pay(alice);await p.step(id);assert.equal((await r.act('A',id,'poll')).phase,'funding');
 await pay(bob);await p.step(id);const active=await r.act('B',id,'poll');assert.equal(active.phase,'racing');advance(20000);
 const result=await r.act('B',id,'input',{keys:[...active.passage]});assert.equal(result.winner,'guest');advance(3500);
 await p.step(id);assert.equal(outputs.length,1);assert.deepEqual(outputs[0][0],{to:bob.address,amount:PRIZE});assert.equal(outputs[0][1].amount,FEE);
 await p.step(id);await p.step(id);assert.equal(outputs.length,1);assert.equal((await r.act('A',id,'poll')).payment.settlement,'finalized');
});
test('one pending deposit is reconciled then fully refunded after cancellation',async t=>{
 const {r,p,outputs,id,pay}=await fixture(t);await pay(alice);await r.act('B',id,'leave');
 await p.step(id);await p.step(id);assert.deepEqual(outputs,[[{to:alice.address,amount:STAKE}]]);await assert.rejects(p.prepare(id,bob.address));
});
test('funding deadline refunds one player; no winner refunds both',async t=>{
 const a=await fixture(t);await a.pay(alice);a.advance(301000);await a.p.step(a.id);assert.deepEqual(a.outputs[0],[{to:alice.address,amount:STAKE}]);
 const b=await fixture(t);await b.pay(alice);await b.pay(bob);await b.p.step(b.id);const race=await b.r.act('A',b.id,'poll');b.advance(10000);
 const bad=[...Array(25)].flatMap(()=>['#','Backspace']).concat([...race.passage]);
 await b.r.act('A',b.id,'input',{keys:bad});await b.r.act('B',b.id,'input',{keys:bad});b.advance(5000);await b.p.step(b.id);
 assert.equal(b.outputs[0].length,2);assert(b.outputs[0].every(o=>o.amount===STAKE));
});
test('cluster guard and exact deposit message verification',async()=>{
 const chain=createChain('aa'.repeat(32),async()=>Response.json({result:'mainnet'}));
 await assert.rejects(chain.deposit('room',alice.address),/Unexpected Solana network/);
 const msg=transferMessage(alice.address,alice.address,[{to:bob.address,amount:STAKE}],hash);
 const wire=Buffer.concat([Buffer.from([1]),alice.sign(msg),msg]);
 assert.equal(acceptSignature({message:msg.toString('base64')},wire.toString('base64'),alice.address).status,'pending');
 wire[wire.length-1]^=1;assert.throws(()=>acceptSignature({message:msg.toString('base64')},wire.toString('base64'),alice.address));
});
test('devnet friend invite accepts an authenticated guest and opens funding for both drivers',async t=>{
 const store=await createStore({TEST_DB:':memory:'});t.after(()=>store.close());
 const races=raceService(store);
 const room=await races.enter('driver-a','dev-friend',alice.address);
 await assert.rejects(races.act('driver-b',room.id,'join'),{status:401});
 const joined=await races.act('driver-b',room.id,'join',{},bob.address);
 assert.equal(joined.phase,'funding');assert.equal(joined.role,'guest');
 assert.equal((await races.act('driver-a',room.id,'poll')).payment.deadline,joined.payment.deadline);
});
test('a devnet request cannot silently resume a free room or vice versa',async t=>{
 const store=await createStore({TEST_DB:':memory:'});t.after(()=>store.close());
 const races=raceService(store);
 const free=await races.enter('A','friend');
 await assert.rejects(races.enter('A','dev-friend',alice.address),{status:409});
 await races.act('A',free.id,'leave');
 const dev=await races.enter('A','dev-friend',alice.address);
 await assert.rejects(races.enter('A','friend'),{status:409});
 const joined=await races.act('B',dev.id,'join',{},bob.address);
 assert.equal(joined.phase,'funding');assert.equal(joined.start,null);
});
test('random queue separates all requested stake tiers and rejects custom random stakes',async t=>{
 const store=await createStore({TEST_DB:':memory:'});t.after(()=>store.close());
 const races=raceService(store);
 for(const amount of ['0.1','0.2','0.3','0.5','1.0','5','10','50','100']){
  const room=await races.enter('host'+amount,'dev-random',alice.address,amount);
  assert.equal(room.phase,'waiting');assert.equal(room.payment.stake,Number(amount)*1e9);
 }
 await assert.rejects(races.enter('odd','dev-random',alice.address,'0.12'),{status:400});
 const joined=await races.enter('second','dev-random',bob.address,'0.3');
 assert.equal(joined.phase,'funding');assert.equal(joined.payment.stake,300000000);
 const original=await races.enter('host0.3','dev-random',alice.address,'0.3');assert.equal(joined.id,original.id);
});
test('friend stake stays locked across deposits, settlement and single-player refund',async t=>{
 const x=await fixture(t,'0.125');await x.pay(alice);await x.pay(bob);await x.p.step(x.id);const race=await x.r.act('A',x.id,'poll');
 assert.equal(race.payment.stake,125000000);x.advance(10000);await x.r.act('A',x.id,'input',{keys:[...race.passage]});x.advance(4000);await x.p.step(x.id);
 assert.deepEqual(x.outputs[0].map(o=>o.amount),[200000000,50000000]);
 const y=await fixture(t,'0.25');await y.pay(alice);await y.r.act('A',y.id,'leave');await y.p.step(y.id);
 assert.equal(y.outputs[0][0].amount,250000000);
});
test('accepts equivalent v0 transfers signed by the wallet and rejects altered amounts',()=>{
 const msg=transferMessage(alice.address,alice.address,[{to:bob.address,amount:500000000}],hash);
 const v0=Buffer.concat([Buffer.from([128]),msg,Buffer.from([0])]);
 const signed=()=>Buffer.concat([Buffer.from([1]),alice.sign(v0),v0]).toString('base64');
 const draft={message:msg.toString('base64')};
 assert.equal(acceptSignature(draft,signed(),alice.address).status,'pending');
 v0[v0.length-2]^=1;assert.throws(()=>acceptSignature(draft,signed(),alice.address));
});
test('RPC failure retains independent confirmation and closes an expired room before recovery',async t=>{
 const x=await fixture(t);await x.pay(alice);await x.pay(bob);
 let calls=0;
 x.chain.reconcile=async()=>{if(calls++===0)return 'finalized';throw Error('getSignatureStatuses · HTTP 429')};
 await x.p.step(x.id);const waiting=await x.r.act('A',x.id,'poll');
 assert.equal(waiting.payment.own,'finalized');assert.match(waiting.payment.rpcNotice,/429/);
 x.advance(301000);await x.p.step(x.id);assert.equal((await x.r.act('A',x.id,'poll')).phase,'closed');
 x.chain.reconcile=async(tx,opts)=>{assert.equal(opts.broadcast,false);return 'expired'};
 await x.p.step(x.id);assert.deepEqual(x.outputs[0],[{to:alice.address,amount:STAKE}]);
});
test('rate limits expose the HTTP status and suppress immediate retries',async()=>{
 let count=0;
 const chain=createChain('ba'.repeat(32),async()=>{count++;return new Response('',{status:429,headers:{'retry-after':'20'}})},'https://unit.invalid');
 await assert.rejects(chain.deposit('room',alice.address),/getGenesisHash · HTTP 429/);
 await assert.rejects(chain.deposit('room',alice.address),/HTTP 429/);assert.equal(count,1);
});
test('a throttled old receipt does not block preparation or first broadcast of a new deposit',async()=>{
 const calls=[];
 const rpc=async(url,req)=>{
   const {method}=JSON.parse(req.body);calls.push(method);
   if(method==='getSignatureStatuses')return new Response('',{status:429});
   const result={getGenesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getEpochInfo:{absoluteSlot:95},getLatestBlockhash:{context:{slot:96},value:{blockhash:hash,lastValidBlockHeight:250}},getBalance:{value:10000000},simulateTransaction:{value:{err:null}},getBlockHeight:90,sendTransaction:'new'}[method];
   return Response.json({result});
 };
 const chain=createChain('bc'.repeat(32),rpc,'https://unit.invalid');
 const old={signature:'old',lastHeight:75};
 await assert.rejects(chain.reconcile(old,{broadcast:false}),{status:503});
 await assert.rejects(chain.reconcile(old,{broadcast:false}),{status:503});
 const draft=await chain.deposit('new',alice.address);
 const tx={...draft,wire:'identical-signed-test-bytes',signature:'new'};
 assert.equal(await chain.reconcile(tx),'pending');assert.ok(tx.lastBroadcast);
 assert.equal(calls.filter(m=>m==='getSignatureStatuses').length,1);
 assert.equal(calls.at(-1),'sendTransaction');
});
test('a blockhash 429 falls back within the same deposit request and validates the backup cluster first',async()=>{
 const calls=[];
 let wrongCluster=false;
 const rpc=async(url,req)=>{
   const {method}=JSON.parse(req.body),host=new URL(url).hostname;calls.push([host,method]);
   if(host==='primary.invalid'&&method==='getLatestBlockhash')return new Response('',{status:429});
   const result={getGenesisHash:wrongCluster&&host==='backup.invalid'?'mainnet':'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
     getEpochInfo:{absoluteSlot:95},getLatestBlockhash:{context:{slot:96},value:{blockhash:hash,lastValidBlockHeight:250}},getBalance:{value:10000000},simulateTransaction:{value:{err:null}},getBlockHeight:90}[method];
   return Response.json({result});
 };
 const factory=()=>createChain('cd'.repeat(32),rpc,['https://primary.invalid','https://backup.invalid']);
 const chain=factory();
 assert.equal((await chain.deposit('room',alice.address)).status,'draft');
 await chain.deposit('room',bob.address);
 assert.equal(calls.filter(([h,m])=>h==='primary.invalid'&&m==='getLatestBlockhash').length,1);
 assert.equal(calls.find(([h])=>h==='backup.invalid')[1],'getGenesisHash');
 wrongCluster=true;calls.length=0;
 await assert.rejects(factory().deposit('room',alice.address),/Unexpected Solana network/);
 assert.deepEqual(calls.filter(([h])=>h==='backup.invalid'),[['backup.invalid','getGenesisHash']]);
});
test('refuses to open Phantom for a stale signing window',async()=>{
 const chain=createChain('bd'.repeat(32),async(_url,req)=>{
   const {method,params}=JSON.parse(req.body);
   if(method==='getLatestBlockhash')assert.equal(params[0].minContextSlot,110);
   if(method==='getBlockHeight')assert.equal(params[0].minContextSlot,112);
   return Response.json({result:{getGenesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getBalance:{value:10000000},simulateTransaction:{value:{err:null}},getEpochInfo:{absoluteSlot:110},getLatestBlockhash:{context:{slot:112},value:{blockhash:hash,lastValidBlockHeight:120}},getBlockHeight:115}[method]});
 },'https://unit.invalid');
 await assert.rejects(chain.deposit('room',alice.address),/short signing window/);
});
test('slow Phantom approval uses the durable nonce; expiry needs a finalized cancellation',async()=>{
 const seed='bc'.repeat(32),account=keyFor(randomBytes(32)).address;
 let current=hash,sends=0,status=null,cancelled=false,authority;
 const rpc=async(_,req)=>{
   const {method,params}=JSON.parse(req.body);
   if(method==='getBlockHeight'||method==='getLatestBlockhash')assert.fail('Durable deposit used an expiring blockhash');
   let result;
   if(method==='getGenesisHash')result='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
   if(method==='getAccountInfo'){const raw=Buffer.alloc(80);raw.writeUInt32LE(1,0);raw.writeUInt32LE(1,4);decodeKey(authority).copy(raw,8);decodeKey(current).copy(raw,40);result={value:{owner:'11111111111111111111111111111111',data:[raw.toString('base64'),'base64']}}}
   if(method==='getBalance')result={value:10000000};
   if(method==='simulateTransaction')result={value:{err:null}};
   if(method==='sendTransaction'){sends++;result=tx.cancelSignature||tx.signature}
   if(method==='getSignatureStatuses')result={value:[params[0][0]===tx?.cancelSignature&&cancelled?{confirmationStatus:'finalized',err:null}:status]};
   if(method==='getTransaction')result=null;
   return Response.json({result});
 };
 const chain=createChain(seed,rpc,'https://unit.invalid');authority=chain.sponsor;
 let tx;
 const draft=await chain.durableDeposit('room',alice.address,STAKE),bytes=Buffer.from(draft.unsigned,'base64');
 const msg=bytes.subarray(129);alice.sign(msg).copy(bytes,1);tx=acceptSignature(draft,bytes.toString('base64'),alice.address);chain.authorize(tx);
 const signed=Buffer.from(tx.wire,'base64');assert(!signed.subarray(65,129).equals(Buffer.alloc(64)));
 assert.equal(await chain.reconcile(tx),'pending');assert.equal(sends,1);
 assert.equal(await chain.reconcile(tx,{broadcast:false}),'pending');assert.equal(sends,2);
 current=account;assert.equal(await chain.reconcile(tx,{broadcast:false}),'pending');
 cancelled=true;assert.equal(await chain.reconcile(tx,{broadcast:false}),'expired');
 status={confirmationStatus:'finalized',err:null};assert.equal(await chain.reconcile(tx),'finalized');
});

test('durable deposit verifies recompiled account indices, nonce, transfer and driver signature',async()=>{
 const {durableTransfer}=await import('./nonce-wire.mjs');
 const nonce=keyFor(randomBytes(32)).address,vault=keyFor(randomBytes(32)).address;
 const original=durableTransfer(alice.address,bob.address,nonce,vault,STAKE,hash);
 const draft={nonceAccount:nonce,message:original.toString('base64')};
 const reordered=Buffer.concat([Buffer.from([128,2,1,3,7]),original.subarray(4,68),
   decodeKey(vault),decodeKey(nonce),original.subarray(164,196),original.subarray(132,164),
   decodeKey('ComputeBudget111111111111111111111111111111'),decodeKey(hash),
   Buffer.from([3,4,3,3,5,1,4,4,0,0,0,6,0,5,2,32,161,7,0,4,2,0,2,12]),original.subarray(-12),Buffer.from([0])]);
 const submit=(msg,key=alice)=>acceptSignature(draft,Buffer.concat([Buffer.from([2]),key.sign(msg),Buffer.alloc(64),msg]).toString('base64'),alice.address);
 assert.equal(submit(reordered).status,'pending');
 assert.throws(()=>submit(reordered,bob),/signature did not verify/);
 for(const [offset,reason] of [[reordered.length-2,/amount/],[230,/durable nonce/],[264,/authority or account/]]){
   const changed=Buffer.from(reordered);changed[offset]^=1;assert.throws(()=>submit(changed),reason);
 }
});

test('new durable drafts specify fees after advance; prepended wallet fees trigger a fresh-signature retry',async()=>{
 const {durableTransfer,validateDurableMessage}=await import('./nonce-wire.mjs');
 const draft=durableTransfer(alice.address,bob.address,keyFor(randomBytes(32)).address,keyFor(randomBytes(32)).address,STAKE,hash);
 const start=4+32*draft[3]+32+1;
 const nonce=draft.subarray(start,start+10),limit=draft.subarray(start+10,start+18),price=draft.subarray(start+18,start+30);
 assert.deepEqual([...nonce],[5,3,2,4,1,4,4,0,0,0]);
 assert.deepEqual([...limit],[6,0,5,2,32,78,0,0]);
 assert.deepEqual([...price],[6,0,9,3,0,0,0,0,0,0,0,0]);
 validateDurableMessage(draft,draft);
 const shifted=Buffer.concat([draft.subarray(0,start),limit,nonce,price,draft.subarray(start+30)]);
 assert.throws(()=>validateDurableMessage(shifted,draft),{code:'WALLET_PREPENDED_FEE'});
});
