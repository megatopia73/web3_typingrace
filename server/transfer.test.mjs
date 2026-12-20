import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getBase58Decoder,getCompiledTransactionMessageDecoder} from '@solana/kit';
import {ed25519} from '@noble/curves/ed25519.js';
import {clusters} from './networks.mjs';
import {localFiles} from './transfer/ledger.mjs';
import {mainnetClient} from './transfer/rpc.mjs';
import {service} from './transfer/service.mjs';
import {assets,transferApp} from './transfer/http.mjs';
import {validatePair,compileIntent,checkWire} from './transfer/policy.mjs';
import {walletClient} from '../app/transfer/phantom.mjs';
import {createStore} from './store.mjs';
import {appFor} from './start.mjs';

const base58=b=>getBase58Decoder().decode(b);
const origin='http://127.0.0.1:4181';
const mockUrl='https://mainnet.helius-rpc.com/?api-key=mock-only';
const sign=(key,data)=>Buffer.from(ed25519.sign(data,key.secretKey));
function signDraft(key,unsigned){
  const wire=Buffer.from(unsigned,'base64');
  sign(key,wire.subarray(65)).copy(wire,1);
  return wire.toString('base64');
}
function harness(t){
  const dir=mkdtempSync(join(tmpdir(),'mr-owner-'));
  const files=localFiles(dir);
  const keys={sender:ed25519.keygen(),site:ed25519.keygen()};
  const pair=validatePair({sender:base58(keys.sender.publicKey),site:base58(keys.site.publicKey)});
  files.save(pair);
  const f={files,pair,keys,genesis:clusters.mainnet.genesis,fee:5000,clock:100000,height:100,
    calls:[],wires:[],anchors:[{signature:base58(randomBytes(64))}],funds:2000000,valid:true};
  t.after(()=>{f.ledger?.close();rmSync(dir,{recursive:true,force:true})});
  const now=()=>f.clock;
  async function fetcher(url,params){
    assert.equal(url,mockUrl);
    const {method,params:p}=JSON.parse(params.body);
    f.calls.push(method);
    if(f.throttle)return new Response('',{status:429,headers:{'retry-after':'5'}});
    let result;
    const account=()=>({owner:'11111111111111111111111111111111',lamports:f.funds,data:['','base64'],executable:false});
    switch(method){
      case 'getGenesisHash':result=f.genesis;break;
      case 'getSignaturesForAddress':result=f.anchors;break;
      case 'getLatestBlockhash':result={value:{blockhash:base58(randomBytes(32)),lastValidBlockHeight:f.height+(f.life??150)},context:{slot:300}};break;
      case 'getMultipleAccounts':result={value:[account(),f.siteAccount===undefined?account():f.siteAccount]};break;
      case 'getMinimumBalanceForRentExemption':result=890880;break;
      case 'getBlockHeight':result=f.height;break;
      case 'getSlot':result=600;break;
      case 'isBlockhashValid':result={value:f.valid};break;
      case 'getFeeForMessage':result={value:f.fee};break;
      case 'simulateTransaction':result={value:{err:f.simError??null}};break;
      case 'sendTransaction':{
        const sig=base58(Buffer.from(p[0],'base64').subarray(1,65));
        f.wires.push(p[0]);
        f.committed=f.ledger.active()?.signature===sig;
        if(f.timeout)throw Error('timeout '+url);
        result=sig;
        break;
      }
      case 'getSignatureStatuses':result={value:[f.status??null]};break;
      case 'getTransaction':result=f.tx??null;break;
      default:throw Error('Unexpected method');
    }
    return Response.json({jsonrpc:'2.0',id:1,result});
  }
  f.rpc=mainnetClient(mockUrl,fetcher,now);
  f.boot=()=>{
    f.ledger?.close();
    f.ledger=files.open();
    f.options={rpc:f.rpc,ledger:f.ledger,readPair:files.pair,origin,now};
    f.s=service(f.options);
    f.client={csrf:f.s.token()};
  };
  f.boot();
  f.open=()=>{
    f.id=f.s.open(f.client,{previous:null,amount:100000}).test.id;
  };
  f.verify=(client=f.client)=>{
    for(const role of ['sender','site']){
      const body={test:f.id,role};
      const c=f.s.challenge(client,body);
      f.s.prove(client,{...body,signature:sign(keys[role],Buffer.from(c.message)).toString('base64')});
    }
  };
  f.ready=()=>{f.open();f.verify()};
  f.preview=()=>f.s.preview(f.client,{test:f.id});
  f.arm=async()=>{
    const d=await f.preview();
    const {unsigned}=f.s.arm(f.client,{test:f.id,id:d.id,account:d.from});
    const key=d.leg==='outbound'?keys.sender:keys.site;
    return {test:f.id,id:d.id,wire:signDraft(key,unsigned)};
  };
  f.final=async(err=null)=>{
    f.status={slot:340,confirmationStatus:'finalized',err};
    const delta=err?0:100000;
    f.tx={slot:340,transaction:[f.wires.at(-1),'base64'],meta:{err,fee:f.fee,
      preBalances:[2000000,2000000,1,1,1],postBalances:[2000000-delta-f.fee,2000000+delta,1,1,1]}};
    await f.s.reconcile();
  };
  f.reset=()=>{f.tx=f.status=null};
  return f;
}

test('private public-address mapping, strict pair validation and no overwrite',t=>{
  const f=harness(t);
  assert.deepEqual(JSON.parse(readFileSync(f.files.mapping)),f.pair);
  for(const file of [f.files.mapping,f.files.database])assert.equal(statSync(file).mode&0o077,0);
  assert.throws(()=>f.files.save(f.pair),/preserved/);
  for(const site of [null,'fake',f.pair.sender,'11111111111111111111111111111111','EKJpBy9zYiVnGBKk3PL7MoTW3mUnpASQXHdmWeUFqye8']){
    assert.throws(()=>validatePair({...f.pair,site}));
  }
  for(const amount of [0,100001,0.1,'5'])assert.throws(()=>f.s.open(f.client,{previous:null,amount}));
  f.open();
  assert.throws(()=>f.ledger.assertPair({sender:f.pair.site,site:f.pair.sender}));
});
test('proof is domain, role, session and test bound, expiring and single use',async t=>{
  const f=harness(t);f.open();
  const b={test:f.id,role:'sender'};
  function proof(){
    const {message}=f.s.challenge(f.client,b);
    assert.ok(message.includes(origin)&&message.includes(f.pair.site)&&message.includes(f.id));
    return {...b,signature:sign(f.keys.sender,Buffer.from(message)).toString('base64')};
  }
  const one=proof();
  assert.throws(()=>f.s.prove({},one));
  f.s.prove(f.client,one);
  assert.throws(()=>f.s.prove(f.client,one));
  await assert.rejects(f.preview(),/both accounts/);
  const two=proof();f.clock+=120001;
  assert.throws(()=>f.s.prove(f.client,two),/expired/);
  assert.throws(()=>f.s.prove(f.client,{...proof(),role:'site'}));
  f.verify();f.clock+=1800001;
  await assert.rejects(f.preview(),/both accounts/);
});
test('wrong genesis and Helius throttle stop requests, then recover without credential disclosure',async t=>{
  const f=harness(t);
  f.genesis=clusters.devnet.genesis;
  await assert.rejects(f.rpc.balances(f.pair),/Wrong Solana/);
  await assert.rejects(f.rpc.verify(),/Wrong Solana/);
  assert.deepEqual(f.calls,['getGenesisHash']);
  const g=harness(t);g.throttle=true;
  await assert.rejects(g.rpc.verify(),e=>e.status===429&&!e.message.includes('mock-only'));
  await assert.rejects(g.rpc.verify(),/cooling down/);
  assert.equal(g.calls.length,1);
  g.clock+=5100;g.throttle=false;assert.ok(await g.rpc.verify());
});
test('dry run gates rent, both fee reserves, plain accounts, fresh hash and simulation',async t=>{
  const f=harness(t);f.ready();
  f.funds=999999;await assert.rejects(f.preview(),/Sender needs/);f.funds=2000000;
  f.siteAccount=null;await assert.rejects(f.preview(),/plain SOL/);
  f.siteAccount={owner:'11111111111111111111111111111111',executable:false,lamports:890880,data:['','base64']};
  await assert.rejects(f.preview(),/Site Test needs/);
  f.siteAccount=undefined;f.fee=10001;await assert.rejects(f.preview(),/Fee/);
  f.fee=5000;f.life=15;await assert.rejects(f.preview(),/window/);
  f.life=150;f.simError='InstructionError';await assert.rejects(f.preview(),/Simulation/);
  assert.equal(f.wires.length,0);
});
test('SDK decode confirms exact payer, transfer, memo, limits. Signed mutations never pass',async t=>{
  const f=harness(t);f.ready();const a=await f.arm();
  const d=JSON.parse(f.ledger.active().plan);
  const message=compileIntent(d).message;
  const decoded=getCompiledTransactionMessageDecoder().decode(message);
  assert.equal(decoded.header.numSignerAccounts,1);
  assert.deepEqual(decoded.staticAccounts.slice(0,2),[f.pair.sender,f.pair.site]);
  const ix=decoded.instructions;
  assert.equal(ix.length,4);
  assert.equal(decoded.staticAccounts[ix[2].programAddressIndex],'11111111111111111111111111111111');
  assert.equal(Buffer.from(ix[2].data).readBigUInt64LE(4),100000n);
  assert.ok(Buffer.from(ix[3].data).toString().includes(d.id));
  for(const changes of [{amount:1},{to:base58(ed25519.keygen().publicKey)},{id:'wrong memo'}]){
    const wire=signDraft(f.keys.sender,compileIntent({...d,...changes}).wire);
    await assert.rejects(f.s.submit(f.client,{...a,wire}),/changed/);
  }
  for(const offset of [0,2,message.length-2, message.indexOf(Buffer.from(ix[1].data))+1]){
    const bytes=Buffer.from(a.wire,'base64');
    bytes[65+offset]^=1;
    assert.throws(()=>checkWire(d,signDraft(f.keys.sender,bytes)));
  }
  const extra=Buffer.concat([Buffer.from(a.wire,'base64'),Buffer.from([0,0,0])]);
  extra[65+4+5*32+32]++;
  assert.throws(()=>checkWire(d,signDraft(f.keys.sender,extra)),/changed/);
  assert.throws(()=>checkWire(d,signDraft(f.keys.site,a.wire)),/signature/);
  assert.equal(f.wires.length,0);
});
test('stale preview, changed account, revoked approval, fee change and delayed approval fail closed',async t=>{
  const f=harness(t);f.ready();
  const p=await f.preview();f.clock+=20001;
  assert.throws(()=>f.s.arm(f.client,{test:f.id,id:p.id,account:p.from}),/expired/);
  const q=await f.preview();
  assert.throws(()=>f.s.arm(f.client,{test:f.id,id:q.id,account:q.to}),/Account/);
  const a=await f.arm();
  f.fee=5500;
  await assert.rejects(f.s.submit(f.client,a),/Fee or balance/);
  f.fee=5000;f.valid=false;
  await assert.rejects(f.s.submit(f.client,a),/window/);
  f.valid=true;f.s.invalidate(f.client);
  await assert.rejects(f.s.submit(f.client,a),/expired/);
  assert.equal(f.wires.length,0);
  f.valid=false;f.clock+=100000;f.height+=200;
  await f.s.reconcile();
  assert.equal(f.ledger.attempt(a.id).status,'expired');
  f.valid=true;const b=await f.arm();f.clock+=120000;
  await assert.rejects(f.s.submit(f.client,b),/expired/);
});
test('concurrent tabs, timeout after broadcast, restart, manual return and duplicate return',async t=>{
  const f=harness(t);f.ready();
  const other={csrf:f.s.token()};f.verify(other);
  const stale=await f.s.preview(other,{test:f.id});
  const a=await f.arm();f.timeout=true;
  assert.throws(()=>f.s.arm(other,{test:f.id,id:stale.id,account:stale.from}),/Another tab/);
  await Promise.all([f.s.submit(f.client,a),f.s.submit(f.client,a)]);
  assert.ok(f.committed);assert.equal(f.wires.length,1);
  assert.ok(!JSON.stringify(f.ledger.active()).includes(a.wire));
  assert.equal(f.ledger.active().status,'pending');
  f.boot();f.verify();
  await assert.rejects(f.preview(),/existing/);
  await f.s.reconcile();assert.equal(f.wires.length,1);
  await f.final();assert.equal(f.ledger.latest().phase,'return');
  assert.equal(f.wires.length,1);f.reset();f.timeout=false;
  const b=await f.arm();
  const d=JSON.parse(f.ledger.active().plan);
  assert.equal(d.amount,100000);assert.equal(d.from,f.pair.site);assert.equal(d.to,f.pair.sender);
  await f.s.submit(f.client,b);await f.final();
  assert.equal(f.ledger.latest().phase,'done');
  await f.s.submit(f.client,b);
  assert.equal(f.wires.length,2);
  assert.deepEqual(f.ledger.history(f.id).map(x=>x.status),['finalized','finalized']);
  await assert.rejects(f.preview());
});
test('unverified receipt or missing history cannot unlock a second outbound',async t=>{
  const f=harness(t);f.ready();
  const a=await f.arm();await f.s.submit(f.client,a);
  f.status={confirmationStatus:'confirmed',err:null};
  await f.s.reconcile();f.status=null;f.height+=200;f.valid=false;
  await f.s.reconcile();assert.equal(f.ledger.active().status,'pending');
  f.status={confirmationStatus:'finalized',slot:340,err:null};
  f.tx={slot:340,transaction:[a.wire,'base64'],meta:{err:null,fee:5000,preBalances:[1,2,3,4,5],postBalances:[1,2,3,4,5]}};
  await f.s.reconcile();assert.equal(f.ledger.active().status,'pending');
  f.tx.meta.fee=10001;await f.s.reconcile();assert.equal(f.ledger.active().status,'pending');
  await f.final();assert.equal(f.ledger.latest().phase,'return');
});
test('only the failed return can be retried, history stays intact',async t=>{
  const f=harness(t);f.ready();
  await f.s.submit(f.client,await f.arm());await f.final();f.reset();
  await f.s.submit(f.client,await f.arm());await f.final('InstructionError');f.reset();
  assert.equal(f.ledger.latest().phase,'return');
  assert.throws(()=>f.open());
  await f.s.submit(f.client,await f.arm());await f.final();
  assert.deepEqual(f.ledger.history(f.id).map(a=>a.leg+':'+a.status),
    ['outbound:finalized','return:failed','return:finalized']);
});

async function serve(t,app){
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');t.after(()=>server.close());
  let cookie='',csrf='';
  return async(path,body,changes={})=>{
    const headers={host:'127.0.0.1:4181','x-megarace':'owner',cookie,
      ...(body?{'content-type':'application/json',origin,'x-csrf':csrf}:{}),...changes};
    const result=await new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:server.address().port,path,headers,method:body?'POST':'GET'},res=>{
        let content='';
        res.setEncoding('utf8');
        res.on('data',chunk=>content+=chunk);
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,content}));
      });
      req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
    if(result.headers['set-cookie'])cookie=result.headers['set-cookie'][0].split(';')[0];
    if(result.headers['content-type']?.startsWith('application/json')){
      result.data=JSON.parse(result.content);
      if(result.data.csrf)csrf=result.data.csrf;
    }
    return result;
  };
}

test('local HTTP blocks proxies, wrong sources, CSRF, untrusted parameters and race endpoints',async t=>{
  const f=harness(t),files=await assets();
  const {app}=transferApp({...f.options,files});
  const call=await serve(t,app);
  const page=await call('/');
  assert.equal(page.status,200);assert.match(page.headers['content-security-policy'],/script-src 'self'/);
  const script=await call('/transfer.js');
  assert.equal(script.status,200);
  assert.doesNotMatch(script.content,/mock-only|helius-rpc|DEVNET_SEED|sendTransaction\(|sendRawTransaction/);
  for(const h of [{host:'example.com'},{'x-forwarded-for':'10.0.0.1'},{via:'proxy'},{'sec-fetch-site':'cross-site'}])
    assert.equal((await call('/owner/session',null,h)).status,403);
  const session=await call('/owner/session');
  assert.match(session.headers['set-cookie'][0],/HttpOnly.*SameSite=Strict/);
  assert.equal((await call('/.local/mainnet-test-wallets.json')).status,404);
  for(const h of [{origin:'http://127.0.0.1:4179'},{origin:'http://127.0.0.1:4180'},{origin:'null'},{origin:''},{'x-csrf':'stale'}])
    assert.equal((await call('/owner/open',{previous:null,amount:2},h)).status,403);
  assert.equal((await call('/owner/open',{previous:null,amount:2,network:'devnet'})).status,400);
  for(const path of ['/api/races','/api/devnet/abc/submit','/owner/sendTransaction','/owner/rpc'])
    assert.equal((await call(path,{mode:'random'})).status,404);
  assert.equal(f.ledger.latest(),undefined);
  for(let i=0;i<7;i++){
    const r=await call('/owner/submit',{});
    assert.equal(r.status,i===6?429:400);
  }
  assert.equal(f.wires.length,0);
});

test('HTTP full transfer with mocked Phantom, session reload and two verified receipts',async t=>{
  const f=harness(t);
  const {app,reconcile}=transferApp({...f.options,files:{}});
  const call=await serve(t,app);
  const run=async(path,body)=>{
    const result=await call('/owner/'+path,body);
    assert.equal(result.status,200,result.data?.error);
    return result.data;
  };
  await run('session');
  const {test:{id:test}}=await run('open',{amount:100000,previous:null});
  let change;
  const phantom={name:'Phantom',accounts:[],features:{
    'standard:connect':{connect:async()=>({accounts:phantom.accounts})},
    'standard:events':{on:(_,callback)=>{change=callback;return ()=>{}}},
    'solana:signMessage':{signMessage:async({account,message})=>[{
      signedMessage:message,signature:sign(f.keys[account.role],message)}]},
    'solana:signTransaction':{signTransaction:async({account,chain,transaction})=>{
      assert.equal(chain,'solana:mainnet');
      return [{signedTransaction:Buffer.from(signDraft(f.keys[account.role],transaction),'base64')}];
    }}
  }};
  const client=walletClient(()=>{},{get:()=>[phantom]});
  function select(role){
    phantom.accounts=[{role,address:f.pair[role],chains:['solana:mainnet'],features:['solana:signMessage','solana:signTransaction']}];
    change?.({accounts:phantom.accounts});
  }
  for(const role of ['sender','site']){
    select(role);if(role==='sender')await client.connect();
    const {message}=await run('challenge',{test,role});
    const signature=await client.proof(f.pair[role],message);
    await run('prove',{test,role,signature});
  }
  for(const role of ['sender','site']){
    select(role);
    const p=await run('preview',{test});
    assert.equal(p.from,f.pair[role]);
    const wire=await client.approve(p.from,()=>run('arm',{test,id:p.id,account:p.from}));
    const b={test,id:p.id,wire};
    const first=await run('submit',b);
    assert.equal(first.test.history.at(-1).status,'pending');
    assert.ok(!JSON.stringify(first).includes(wire));
    await run('submit',b);
    const restored=await run('session');
    assert.equal(restored.test.history.at(-1).status,'pending');
    await f.final();await reconcile();f.reset();
  }
  const state=await run('state');
  assert.equal(state.test.phase,'done');assert.equal(f.wires.length,2);
  assert.deepEqual(state.test.history.map(a=>a.fee),[5000,5000]);
});

test('Phantom wrong network, rejection, account change and injected instructions abort signing',async t=>{
  const f=harness(t);f.ready();const b=await f.arm();
  const account={address:f.pair.sender,chains:['solana:devnet'],features:['solana:signMessage','solana:signTransaction']};
  const w={name:'Phantom',accounts:[account],features:{'standard:connect':{connect:async()=>{}},
    'standard:events':{on:()=>()=>{}},'solana:signMessage':{signMessage:()=>{}},
    'solana:signTransaction':{signTransaction:async()=>{throw Object.assign(Error('User declined'),{code:4001})}}}};
  const client=walletClient(()=>{},{get:()=>[w]});
  await assert.rejects(client.connect(),/Mainnet/);
  account.chains=['solana:mainnet'];await client.connect();
  const approve=()=>client.approve(account.address,async()=>({unsigned:b.wire}));
  await assert.rejects(approve(),/declined/);
  const feature=w.features['solana:signTransaction'];
  feature.signTransaction=async({transaction})=>{
    transaction[66]^=1;
    return [{signedTransaction:transaction}];
  };
  await assert.rejects(approve(),/changed/);
  feature.signTransaction=async({transaction})=>{
    w.accounts=[{...account,address:f.pair.site}];
    return [{signedTransaction:transaction}];
  };
  await assert.rejects(approve(),/Account changed/);
  assert.equal(f.wires.length,0);
});
test('ordinary race server and isolated local Mainnet launcher have no transfer routes',async t=>{
  for(const localMainnet of [false,true]){
    const store=await createStore({TEST_DB:':memory:'});t.after(()=>store.close());
    const app=appFor(store,null,Date.now,{localMainnet,env:{
      MEGARACE_DEFAULT_NETWORK:'mainnet',MEGARACE_DEVNET_ENABLED:'false',MEGARACE_MAINNET_ENABLED:'true'}});
    const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
    const url='http://127.0.0.1:'+server.address().port;
    for(const route of ['/owner/submit','/owner/arm','/api/owner/submit']){
      const res=await fetch(url+route,{method:'POST',headers:{'content-type':'application/json',origin:url},body:'{}'});
      assert.equal(res.status,404);
    }
    assert.equal((await fetch(url+'/transfer.js')).status,404);
  }
});

test('lost signature response recovers exact receipt, missing anchor never authorizes another attempt',async t=>{
  const f=harness(t);f.ready();
  const b=await f.arm();f.clock+=100000;f.height+=200;f.valid=false;
  const anchor=f.anchors[0];f.anchors=[];
  await f.s.reconcile();assert.equal(f.ledger.active().status,'signing');
  const signature=base58(Buffer.from(b.wire,'base64').subarray(1,65));
  f.anchors=[{signature},anchor];f.wires.push(b.wire);
  await f.final();assert.equal(f.ledger.latest().phase,'return');
  assert.equal(f.ledger.attempt(b.id).signature,signature);
});


test('conflicting finalized details are persisted even if the endpoint subsequently loses the receipt',async t=>{
  const f=harness(t);f.ready();
  const a=await f.arm();
  await f.s.submit(f.client,a);
  f.status={confirmationStatus:'finalized',slot:340,err:null};
  f.tx={slot:340,transaction:[a.wire,'base64'],meta:{err:null,fee:999999}};
  await f.s.reconcile();assert.equal(f.ledger.active().seen,1);
  f.boot();f.reset();f.height+=200;f.valid=false;
  await f.s.reconcile();assert.equal(f.ledger.active().status,'pending');
  await f.final();assert.equal(f.ledger.latest().phase,'return');
});
test('pending signature expires only with invalid hash, finalized height and matching complete history',async t=>{
  const f=harness(t);f.ready();
  const b=await f.arm();f.timeout=true;
  await f.s.submit(f.client,b);
  f.height+=200;await f.s.reconcile();
  assert.equal(f.ledger.active().status,'pending');
  f.valid=false;
  const history=f.anchors;f.anchors=[];await f.s.reconcile();
  assert.equal(f.ledger.active().status,'pending');
  f.anchors=history;await f.s.reconcile();
  assert.equal(f.ledger.attempt(b.id).status,'expired');
  f.valid=true;assert.equal((await f.preview()).leg,'outbound');
  assert.equal(f.wires.length,1);
});

