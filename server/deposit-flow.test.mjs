import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {request} from './test-http.mjs';
import {createPublicKey,randomBytes,verify} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createStore} from './store.mjs';
import {appFor} from './start.mjs';
import {createChain,decodeKey,encode58,keyFor} from './devnet-chain.mjs';
import {signDeposit} from '../app/devnet-wallet.mjs';

function walletProvider(driver,change=msg=>msg){
  return [{
    name:'Phantom',accounts:[{address:driver.address,chains:['solana:devnet'],features:['solana:signTransaction']}],
    features:{'solana:signTransaction':{
      supportedTransactionVersions:['legacy',0],
      async signTransaction({chain,transaction}){
        assert.equal(chain,'solana:devnet');
        const wire=Buffer.from(transaction);
        const start=1+wire[0]*64;
        const message=change(wire.subarray(start));
        const signedTransaction=Buffer.concat([wire.subarray(0,start),message]);
        driver.sign(message).copy(signedTransaction,1);
        return [{signedTransaction}];
      }
    }}
  }];
}
const signDraft=(driver,draft,change)=>signDeposit(driver.address,draft.unsigned,undefined,walletProvider(driver,change));

function simulatedRpc(){
  const hash=encode58(randomBytes(32));
  const sent=new Map(),calls=[];
  const rpc={
    hash,calls,sent,finalize:false,timeout:false,outage:false,advanced:false,
    async fetch(_url,request){
      const {method,params}=JSON.parse(request.body);
      calls.push(method);
      const respond=result=>Response.json({result});
      switch(method){
        case 'getGenesisHash':return respond('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
        case 'getAccountInfo':{
          const raw=Buffer.alloc(80);
          raw.writeUInt32LE(1,0);
          raw.writeUInt32LE(1,4);
          decodeKey(rpc.authority).copy(raw,8);
          decodeKey(rpc.advanced?rpc.authority:hash).copy(raw,40);
          return respond({value:{owner:'11111111111111111111111111111111',data:[raw.toString('base64'),'base64']}});
        }
        case 'getBalance':return respond({value:1000000000});
        case 'getEpochInfo':return respond({absoluteSlot:100});
        case 'getBlockHeight':return respond(rpc.height??100);
        case 'isBlockhashValid':return respond({value:false});
        case 'getLatestBlockhash':return respond({context:{slot:101},value:{blockhash:hash,lastValidBlockHeight:250}});
        case 'simulateTransaction':
          if(rpc.hold)await rpc.hold;
          return respond({value:{err:null}});
        case 'getTransaction':return respond(rpc.receipt??null);
        case 'getSignatureStatuses':{
          if(rpc.holdStatus)await rpc.holdStatus;
          if(rpc.outage)return new Response('',{status:429});
          const exists=sent.has(params[0][0])&&!rpc.hideStatus;
          return respond({value:[exists?{confirmationStatus:rpc.finalize?'finalized':'confirmed',err:null}:null]});
        }
        case 'sendTransaction':{
          const bytes=Buffer.from(params[0],'base64');
          const sig=encode58(bytes.subarray(1,65));
          const msg=bytes.subarray(1+bytes[0]*64);
          const first=msg[0]===128?5:4;
          for(let i=0;i<bytes[0];i++){
            const key=msg.subarray(first+i*32,first+(i+1)*32);
            const pub=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki'});
            assert.ok(verify(null,msg,pub,bytes.subarray(1+64*i,65+64*i)));
          }
          sent.set(sig,msg);
          if(rpc.timeout){rpc.timeout=false;throw Error('Simulated lost acknowledgement')}
          return respond(sig);
        }
        default:throw Error('Unexpected RPC method '+method);
      }
    }
  };
  return rpc;
}

async function fixture(t,{disk=false,mode='friend'}={}){
  const directory=disk?await mkdtemp(join(tmpdir(),'megarace-sqlite-')):null;
  const database=directory?join(directory,'race.sqlite'):':memory:';
  const seed=randomBytes(32).toString('hex'),rpc=simulatedRpc();
  let time=Date.now(),db,app,server,chain;
  async function restart(){
    if(db)await db.close();
    db=await createStore({TEST_DB:database});
    chain=createChain(seed,rpc.fetch,'https://mock.invalid');
    rpc.authority=chain.sponsor;
    app=appFor(db,chain,()=>time,{env:{}});
    server=createServer(app);
  }
  await restart();
  t.after(async()=>{
    await nextTurn();
    await db.close();
    if(directory)await rm(directory,{recursive:true});
  });
  async function login(){
    const key=keyFor(randomBytes(32));
    let {token}=await request(server,'me');
    assert.ok(token);
    async function call(path,body,status=200){
      const result=await request(server,path,body,token);
      if(result.token)token=result.token;
      assert.equal(result.status,status,path+' '+(result.data.error||''));
      return result.data;
    }
    await call('network',{network:'devnet'});
    const {message}=await call('auth/challenge',{address:key.address});
    await call('auth/verify',{key:[...decodeKey(key.address)],signature:[...key.sign(Buffer.from(message))]});
    return {key,call};
  }
  const [a,b]=await Promise.all([login(),login()]);
  const options={mode:'dev-'+mode,amount:mode==='friend'?'0.125':'0.1'};
  const {id}=await a.call('races',options);
  const guest=mode==='friend'?await b.call('races/'+id+'/join',{}):await b.call('races',options);
  assert.equal(guest.id,id);
  assert.equal(guest.phase,'funding');
  for(const user of [a,b]){
    user.prepare=(standard=false,status=200)=>user.call('devnet/'+id+'/prepare',{standard},status);
    user.submit=(wire,status=200)=>user.call('devnet/'+id+'/submit',{wire},status);
    user.race=(action='poll',body={})=>user.call('races/'+id+'/'+action,body);
  }
  return {id,a,b,rpc,restart,advance:ms=>time+=ms,step:()=>app.locals.devnet.step(id),tick:()=>app.locals.devnet.tick()};
}

for(const seconds of [0,15,45,90,120]){
  test('HTTP dual-wallet funding and single payout after '+seconds+'s approval delay',async t=>{
    const {a,b,rpc,advance,step,tick}=await fixture(t,{mode:seconds===15?'random':'friend'});
    const [d1,d2,copy]=await Promise.all([a.prepare(),b.prepare(),a.prepare()]);
    assert.ok(d1.durable&&d2.durable);
    assert.equal(copy.unsigned,d1.unsigned);
    assert.equal(rpc.calls.filter(method=>method==='simulateTransaction').length,2);
    const first=await signDraft(a.key,d1);
    const p1=a.submit(first);
    if(seconds){
      await p1;
      await step();
      advance(seconds*1000);
      assert.equal((await a.race('resume')).payment.own,'pending');
    }
    const second=await signDraft(b.key,d2,msg=>Buffer.concat([Buffer.from([128]),msg,Buffer.alloc(1)]));
    const [saved,,duplicate]=await Promise.all([p1,b.submit(second),a.submit(first)]);
    assert.equal(saved.signature,duplicate.signature);
    await step();
    assert.equal(rpc.sent.size,2);
    assert.equal((await a.race()).phase,'funding');
    await a.prepare(false,409);
    rpc.finalize=true;
    await Promise.all([step(),tick()]);
    const [host,guest]=await Promise.all([a.race(),b.race()]);
    assert.equal(host.phase,'racing');
    assert.equal(host.start,guest.start);
    assert.equal(host.start-host.now,5000);
    await a.submit(first,409);
    advance(6200);
    const result=await a.race('input',{keys:[...host.passage]});
    assert.equal(result.winner,'host');
    advance(3500);
    await Promise.all([step(),tick(),step()]);
    await Promise.all([step(),step()]);
    await tick();
    await tick();
    const [activity]=await a.call('devnet/activity');
    assert.equal(activity.resolution,'payout');
    assert.equal(activity.settlement,'finalized');
    assert.equal(rpc.sent.size,3);
    assert.equal(rpc.calls.filter(m=>m==='sendTransaction').length,3);
    const paid=rpc.sent.get(activity.receipt);
    const stake=BigInt(host.payment.stake);
    assert.equal(paid.readBigUInt64LE(paid.length-25),stake*8n/5n);
    assert.equal(paid.readBigUInt64LE(paid.length-8),stake*2n/5n);
    assert.equal(encode58(paid.subarray(68,100)),a.key.address);
  });
}

test('delayed preparation leaves polling and cancellation responsive, late drafts fail',async t=>{
  const {rpc,a,b}=await fixture(t);
  const hold=Promise.withResolvers();
  rpc.hold=hold.promise;
  const preparing=a.prepare(false,409);
  await nextTurn();
  const result=await Promise.race([b.race('leave'),new Promise(resolve=>setTimeout(()=>resolve(null),300).unref())]);
  hold.resolve();
  assert.equal(result?.phase,'closed');
  await preparing;
});

test('Phantom rejection and altered messages never reach the network, compatible retry gets a new signature',async t=>{
  const {a,b,rpc,step}=await fixture(t);
  const draft=await a.prepare();
  await assert.rejects(signDraft(a.key,draft,()=>{throw {code:4001}}),/Approval rejected/);
  const change=position=>msg=>{
    const copy=Buffer.from(msg);
    copy[position]^=1;
    return copy;
  };
  await a.submit(await signDraft(a.key,draft,change(100)),400);
  await a.submit(await signDraft(a.key,draft,change(Buffer.from(draft.unsigned,'base64').length-130)),400);
  await b.prepare();
  await b.submit(await signDraft(a.key,draft),400);
  const badOrder=await signDraft(a.key,draft,msg=>{
    const offset=4+msg[3]*32+33;
    return Buffer.concat([msg.subarray(0,offset),msg.subarray(offset+10,offset+18),msg.subarray(offset,offset+10),msg.subarray(offset+18)]);
  });
  const rejected=await a.submit(badOrder,400);
  assert.equal(rejected.code,'WALLET_PREPENDED_FEE');
  assert.equal(rpc.sent.size,0);
  const standard=await a.prepare(true);
  assert.equal(standard.durable,false);
  await a.submit(await signDraft(a.key,draft),400);
  await a.submit(await signDraft(a.key,standard));
  await step();
  assert.equal(rpc.sent.size,1);
});

test('lost acknowledgement, refresh and SQLite restart preserve one deposit and one refund',async t=>{
  const {a,b,rpc,step,restart,tick}=await fixture(t,{disk:true});
  const [d1,d2]=await Promise.all([a.prepare(),b.prepare()]);
  const late=await signDraft(b.key,d2);
  rpc.timeout=true;
  const wire=await signDraft(a.key,d1);
  const first=await a.submit(wire);
  await step();
  assert.equal(rpc.sent.size,1);
  await restart();
  assert.equal((await a.race('resume')).payment.depositSignature,first.signature);
  await a.prepare(false,409);
  assert.equal((await a.submit(wire)).signature,first.signature);
  await b.race('leave');
  await b.submit(late,409);
  await step();
  assert.equal((await a.race()).payment.settlement,null);
  rpc.finalize=true;
  await tick();
  await step();
  await restart();
  await Promise.all([tick(),step()]);
  await tick();
  const {payment}=await a.race();
  assert.equal(payment.settlement,'finalized');
  assert.equal(payment.resolution,'refund');
  assert.equal(rpc.sent.size,2);
  assert.equal(rpc.calls.filter(m=>m==='sendTransaction').length,2);
  assert.equal(rpc.sent.get(payment.receipt).readBigUInt64LE(rpc.sent.get(payment.receipt).length-8),125000000n);
});
test('recent payment waits for final expiry proof and recovers a receipt missing from the status cache',async t=>{
  const {a,rpc,step}=await fixture(t);
  const approved=await signDraft(a.key,await a.prepare(true));
  const {signature}=await a.submit(approved);
  await step();
  rpc.sent.clear();
  rpc.height=250;
  await step();
  await a.prepare(false,409);
  rpc.height=251;
  rpc.receipt={transaction:{signatures:[signature]},meta:null};
  await step();
  assert.equal((await a.race()).payment.own,'pending');
  rpc.receipt.meta={err:null};
  await step();
  assert.equal((await a.race()).payment.own,'finalized');
  await a.prepare(false,409);
});

test('standard expiry allows a fresh draft only after history and validity checks',async t=>{
  const {a,rpc,step}=await fixture(t);
  const first=await a.prepare(true);
  rpc.hideStatus=true;
  await a.submit(await signDraft(a.key,first));
  await step();
  rpc.sent.clear();
  rpc.height=251;
  await step();
  assert.equal((await a.race()).payment.own,'expired');
  assert.ok(rpc.calls.includes('isBlockhashValid'));
  assert.ok(rpc.calls.includes('getTransaction'));
  const fresh=await a.prepare();
  assert.equal(fresh.durable,true);
  await a.submit(await signDraft(a.key,first),400);
});

test('RPC throttling retains the same pending durable signature through a temporary outage',async t=>{
  const {a,rpc,step,restart}=await fixture(t,{disk:true});
  const {signature}=await a.submit(await signDraft(a.key,await a.prepare()));
  await step();
  rpc.outage=true;
  await step();
  const {payment}=await a.race('resume');
  assert.equal(payment.own,'pending');
  assert.equal(payment.depositSignature,signature);
  await a.prepare(true,409);
  rpc.outage=false;
  rpc.finalize=true;
  await restart();
  await step();
  assert.equal((await a.race()).payment.own,'finalized');
  assert.equal(rpc.calls.filter(method=>method==='sendTransaction').length,1);
});

test('unexplained nonce change remains pending even after the room deadline',async t=>{
  const {a,rpc,step,advance}=await fixture(t);
  const {signature}=await a.submit(await signDraft(a.key,await a.prepare()));
  await step();
  rpc.sent.clear();
  rpc.advanced=true;
  advance(300001);
  await step();
  const state=await a.race();
  assert.equal(state.phase,'closed');
  assert.equal(state.payment.own,'pending');
  assert.equal(state.payment.settlement,null);
  rpc.receipt={transaction:{signatures:[signature]},meta:{err:null}};
  await step();
  await step();
  rpc.finalize=true;
  await step();
  const {payment}=await a.race();
  assert.equal(payment.resolution,'refund');
  assert.equal(payment.settlement,'finalized');
});

test('confirmation checks for another driver do not hold a room lock or delay a first broadcast',async t=>{
  const {a,b,rpc,step}=await fixture(t);
  const d1=await a.prepare(),d2=await b.prepare();
  await a.submit(await signDraft(a.key,d1));
  await step();
  const hold=Promise.withResolvers();
  rpc.holdStatus=hold.promise;
  const polling=step();
  await nextTurn();
  const submit=b.submit(await signDraft(b.key,d2));
  try{
    await Promise.race([submit,new Promise((_,reject)=>setTimeout(()=>reject(Error('submit blocked')),500).unref())]);
    await nextTurn();
    assert.equal(rpc.sent.size,2);
    assert.equal((await b.race()).phase,'funding');
  }finally{
    hold.resolve();
    await polling;
  }
});
test('a confirmed signature missing from historical RPC results never unlocks a duplicate deposit',async t=>{
  const {a,rpc,step}=await fixture(t);
  const draft=await a.prepare(true);
  await a.submit(await signDraft(a.key,draft));
  await step();
  rpc.height=300;
  rpc.hideStatus=true;
  await step();
  await a.prepare(true,409);
  assert.equal((await a.race()).payment.own,'pending');
  rpc.hideStatus=false;
  rpc.finalize=true;
  await step();
  assert.equal((await a.race()).payment.own,'finalized');
});

test('price and limit prepended ahead of an explicit nonce budget require a fresh approval',async t=>{
  const {a,rpc}=await fixture(t);
  const draft=await a.prepare();
  const changed=await signDraft(a.key,draft,msg=>{
    const size=4+32*(msg[3]+1);
    const start=size+1;
    const limit=msg.subarray(start+10,start+18),price=msg.subarray(start+18,start+30);
    return Buffer.concat([msg.subarray(0,size),Buffer.from([6]),price,limit,msg.subarray(start)]);
  });
  const reply=await a.submit(changed,400);
  assert.equal(reply.code,'WALLET_PREPENDED_FEE');
  assert.equal(rpc.sent.size,0);
});
test('a payout that lost its RPC response is reconciled on restart without a second transfer',async t=>{
  const {a,b,rpc,step,tick,restart,advance}=await fixture(t,{disk:true});
  const [host,guest]=await Promise.all([a.prepare(),b.prepare()]);
  await Promise.all([a.submit(await signDraft(a.key,host)),b.submit(await signDraft(b.key,guest))]);
  await step();
  rpc.finalize=true;
  await step();
  const state=await b.race();
  advance(7000);
  await b.race('input',{keys:[...state.passage]});
  advance(4000);
  await step();
  rpc.timeout=true;
  await step();
  const pending=(await b.race()).payment;
  assert.equal(pending.settlement,'pending');
  assert.equal(rpc.sent.size,3);
  await restart();
  await tick();
  await tick();
  const completed=(await b.race()).payment;
  assert.equal(completed.settlement,'finalized');
  assert.equal(completed.receipt,pending.receipt);
  assert.equal(rpc.calls.filter(method=>method==='sendTransaction').length,3);
});
