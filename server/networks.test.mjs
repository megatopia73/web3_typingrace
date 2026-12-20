import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {appFor} from './start.mjs';
import {localSettings} from './mainnet-local.mjs';
import {createStore} from './store.mjs';
import {clusters,networkConfig} from './networks.mjs';
import {createReader} from './wallet-rpc.mjs';
import {keyFor,decodeKey,createChain} from './devnet-chain.mjs';
import {authenticateWallet,explorer,formatBalance,watchWallet} from '../app/wallet.mjs';

const address='1'.repeat(32);
const testDriver=()=>keyFor(randomBytes(32));
const environment={
  MEGARACE_MAINNET_ENABLED:'true',
  MEGARACE_MAINNET_RPC_URL:'https://main.example/?api-key=private-fixture',
  MEGARACE_DEVNET_RPC_URL:'https://dev.example/'
};
const reply=result=>Response.json({jsonrpc:'2.0',id:1,result});
function mockRpc(log=[],intercept=()=>{}){
  return async(url,options)=>{
    const {method,params}=JSON.parse(options.body);
    const host=new URL(url).hostname;
    const network=host==='dev.example'?'devnet':'mainnet';
    log.push({host,method,params});
    const response=await intercept(host,method,options);
    if(response)return response;
    const row={signature:(network==='devnet'?'3':'2').repeat(87),slot:12,err:null,blockTime:111};
    return reply({
      getGenesisHash:clusters[network].genesis,getSlot:128,getBlockHeight:123,getHealth:'ok',
      getBalance:{value:network==='devnet'?505:101},getSignaturesForAddress:[row,row]
    }[method]);
  };
}

async function fixture(t,overrides={},fetcher=mockRpc(),localMainnet=false){
  let time=1800000000000;
  const store=await createStore({TEST_DB:':memory:'});
  const chain=createChain(randomBytes(32).toString('hex'),async()=>{throw Error('Unexpected Devnet RPC')},'https://dev.example/');
  const env=localMainnet?localSettings({...environment,...overrides}):{...environment,...overrides};
  const app=appFor(store,localMainnet?null:chain,()=>time,{env,fetcher,localMainnet});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await store.close();
  });
  const origin='http://127.0.0.1:'+server.address().port;
  function client(initial=''){
    let cookie=initial;
    async function call(path,body,status=200,extra={}){
      const res=await fetch(origin+'/api/'+path,{
        method:body===undefined?'GET':'POST',body:JSON.stringify(body),
        headers:{origin,cookie,'content-type':'application/json',...extra}
      });
      const next=res.headers.get('set-cookie');
      if(next){
        assert.match(next,/HttpOnly/i);
        assert.match(next,/SameSite=Lax/i);
        cookie=next.split(';')[0];
      }
      const data=await res.json();
      assert.equal(res.status,status,path+' '+(data.error||'unexpected response'));
      return data;
    }
    return {call,cookie:()=>cookie,select:name=>call('network',{network:name})};
  }
  return {store,origin,client,advance:ms=>time+=ms};
}
function phantom(driver){
  const account={address:driver.address,publicKey:decodeKey(driver.address),chains:['solana:mainnet','solana:devnet'],features:['solana:signMessage']};
  return {accounts:[account],features:{
    'standard:connect':{connect:()=>({accounts:[account]})},
    'solana:signMessage':{signMessage:({message})=>[{signature:driver.sign(message)}]}
  }};
}
async function proof(client,driver){
  const {message}=await client.call('auth/challenge',{address:driver.address});
  return {key:[...decodeKey(driver.address)],signature:[...driver.sign(Buffer.from(message))]};
}

test('configuration fails closed on disabled or unknown networks, signing settings and unsafe providers',()=>{
  for(const env of [
    {MEGARACE_DEFAULT_NETWORK:'testnet'},{MEGARACE_DEFAULT_NETWORK:'devnet'},
    {MEGARACE_DEVNET_ENABLED:'true'},{MEGARACE_MAINNET_ENABLED:'ok'},
    {MEGARACE_MAINNET_READ_ONLY:'false'},{MEGARACE_MAINNET_SEED:'forbidden'},
    {MEGARACE_MAINNET_RPC_URL:'http://main.example'},{MEGARACE_MAINNET_RPC_URL:clusters.devnet.public},
    {MEGARACE_DEVNET_RPC_FALLBACK_URL:clusters.mainnet.public},
    {...environment,MEGARACE_DEVNET_RPC_URL:environment.MEGARACE_MAINNET_RPC_URL},
    {NODE_ENV:'production',MEGARACE_ORIGIN:'https://example.org',MEGARACE_MAINNET_ENABLED:'true'},
    {...environment,NODE_ENV:'production',MEGARACE_ORIGIN:'http://example.org'}
  ])assert.throws(()=>networkConfig(env));
  assert.throws(()=>createChain('ab'.repeat(32),mockRpc(),clusters.mainnet.public));
  assert.equal(networkConfig({NODE_ENV:'production',MEGARACE_ORIGIN:'https://example.org'}).enabled.mainnet,false);
});

for(const network of ['mainnet','devnet']){
  test(network+' verifies identity once, deduplicates in-flight calls and returns only finalized history',async()=>{
    const calls=[];
    const reader=createReader(network,[network==='mainnet'?'https://main.example':'https://dev.example'],mockRpc(calls));
    const [one,two,state]=await Promise.all([reader.wallet(address),reader.wallet(address),reader.health()]);
    assert.deepEqual(one,two);
    assert.equal(one.network,network);
    assert.equal(one.lamports,network==='mainnet'?'101':'505');
    assert.equal(one.history.length,1);
    assert.equal(state.height,123);
    assert.equal(state.verified,true);
    await reader.health();
    assert.equal(calls.filter(c=>c.method==='getGenesisHash').length,1);
    assert.equal(calls.filter(c=>c.method==='getBalance').length,1);
    assert.equal(calls.filter(c=>c.method==='getHealth').length,1);
    assert.equal(calls.find(c=>c.method==='getSignaturesForAddress').params[1].commitment,'finalized');
    assert.equal(explorer(network,'tx',one.history[0].signature).endsWith('?cluster=devnet'),network==='devnet');
  });
}
test('exact u64 lamports survive JSON parsing and display',async()=>{
  const reader=createReader('mainnet',['https://main.example'],mockRpc([],(_,method)=>{
    if(method==='getBalance')return new Response('{"jsonrpc":"2.0","id":1,"result":{"value":18446744073709551615}}');
  }));
  const data=await reader.wallet(address);
  assert.equal(data.lamports,'18446744073709551615');
  assert.equal(formatBalance(data.lamports),'18446744073.709551615');
  assert.equal(formatBalance('1'),'0.000000001');
  assert.equal(formatBalance('0'),'0');
});

test('mismatched genesis quarantines the endpoint before any wallet lookup',async()=>{
  const calls=[];
  const reader=createReader('mainnet',['https://dev.example','https://main.example'],mockRpc(calls));
  await reader.wallet(address);
  await reader.health();
  assert.deepEqual(calls.filter(c=>c.host==='dev.example').map(c=>c.method),['getGenesisHash']);
  assert.equal(reader.stats().quarantined,1);
});

test('rate limiting honors retry-after then re-verifies a recovered primary',async()=>{
  let time=300000;
  const calls=[];
  const reader=createReader('mainnet',['https://main.example','https://backup.example'],mockRpc(calls,(host,method)=>{
    if(host==='main.example'&&time===300000)return new Response('',{status:429,headers:{'retry-after':'15'}});
  }),()=>time);
  await reader.wallet(address);
  time+=10000;
  await reader.wallet(address);
  assert.equal(calls.filter(c=>c.host==='main.example').length,1);
  time+=6000;
  await reader.wallet(address);
  assert.equal(calls.filter(c=>c.host==='main.example'&&c.method==='getGenesisHash').length,2);
});

test('timeout with unavailable fallback hides provider details and backs off',async()=>{
  let count=0;
  const reader=createReader('mainnet',[environment.MEGARACE_MAINNET_RPC_URL,'https://backup.example'],async(url,options)=>{
    count++;
    assert.ok(options.signal instanceof AbortSignal);
    throw new DOMException(url,'TimeoutError');
  });
  for(let n=0;n<2;n++)await assert.rejects(reader.health(),e=>e.status===503&&!e.message.includes('private-fixture'));
  assert.equal(count,2);
  assert.equal(reader.stats().failures,2);
});

test('wallet events catch account replacement and disconnect, and stop on cleanup',()=>{
  let event,changes=0;
  const provider={features:{'standard:events':{on:(_,fn)=>{event=fn;return ()=>event=null}}}};
  const stop=watchWallet(address,()=>changes++,provider);
  event({accounts:[{address}]});
  event({accounts:[{address:'other'}]});
  event({accounts:[]});
  stop();
  assert.equal(changes,2);
  assert.equal(event,null);
});
test('Phantom rejection or unsuitable network never verifies a session',async()=>{
  const provider=phantom(testDriver());
  const requests=[];
  const api=path=>{requests.push(path);return {message:'Test login'}};
  provider.features['solana:signMessage'].signMessage=()=>{throw {code:4001}};
  await assert.rejects(authenticateWallet('mainnet',api,provider),/declined/);
  provider.accounts[0].chains=['solana:devnet'];
  await assert.rejects(authenticateWallet('mainnet',api,provider),/Choose Solana Mainnet/);
  assert.deepEqual(requests,['auth/challenge']);
});

test('HTTP wallet login is bound to the site and cluster, rotates cookies, restores and revokes sessions',async t=>{
  const calls=[];
  const {client,origin,store}=await fixture(t,{},mockRpc(calls));
  const browser=client(),wallet=testDriver();
  await browser.select('mainnet');
  await browser.call('wallet/mainnet',undefined,401);
  const old=browser.cookie();
  const provider=phantom(wallet);
  let proofBody,shown;
  const result=await authenticateWallet('mainnet',async(path,body)=>{
    if(path==='auth/verify')proofBody=body;
    const response=await browser.call(path,body);
    if(response.message)shown=response.message;
    return response;
  },provider);
  assert.ok(shown.includes(origin)&&shown.includes('mainnet')&&shown.includes(wallet.address)&&shown.includes('no transfer permission'));
  assert.equal(result.wallet,wallet.address);
  assert.notEqual(browser.cookie(),old);
  await client(old).call('auth/verify',proofBody,401);
  await browser.call('auth/verify',proofBody,401);
  const restored=client(browser.cookie());
  assert.equal((await restored.call('me')).wallet,wallet.address);
  assert.equal((await restored.call('wallet/mainnet')).lamports,'101');
  assert.equal((await restored.call('wallet/devnet')).lamports,'505');
  assert.ok(calls.filter(c=>c.method==='getBalance').every(c=>c.params[0]===wallet.address));
  assert.equal((await store.transaction(tx=>tx.sql('SELECT * FROM drivers'))).length,0);
  await browser.call('auth/logout',{});
  assert.equal((await restored.call('me')).wallet,null);
});

test('expired, invalid and cross-network proofs fail',async t=>{
  const {client,advance}=await fixture(t);
  const driver=testDriver(),browser=client();
  const expired=await proof(browser,driver);
  advance(300001);
  await browser.call('auth/verify',expired,401);
  const signed=await proof(browser,driver);
  await browser.call('auth/verify',{...signed,signature:Array(64).fill(0)},401);
  await browser.select('mainnet');
  await browser.call('auth/verify',signed,401);
  assert.equal((await browser.call('me')).wallet,null);
});

test('cross-site requests and malformed network claims fail before races start',async t=>{
  const {client}=await fixture(t);
  const {call}=client();
  await call('network',{network:'devnet'},403,{origin:'https://elsewhere.example'});
  for(const network of [null,{},['mainnet'],'invalid','constructor','__proto__'])await call('network',{network},400);
  await call('races',{network:null,mode:'random'},400);
  await call('races',{network:'mainnet',mode:'random'},409);
  assert.equal((await call('network')).network,'free');
});

test('Mainnet refuses all paid modes, unsigned and signed submissions, and Devnet actions even after login',async t=>{
  const {client,store}=await fixture(t);
  const browser=client();
  await browser.select('mainnet');
  await authenticateWallet('mainnet',browser.call,phantom(testDriver()));
  for(const data of [{mode:'dev-friend'},{mode:'dev-random'},{mode:'friend',amount:'0.1'},{mode:'random',stake:1},{mode:'random',wire:'mock'}])
    await browser.call('races',data,403);
  await browser.call('devnet/id/prepare',{},403);
  await browser.call('devnet/id/submit',{wire:'mock'},403);
  await browser.call('devnet/id/submit',{network:'devnet',wire:'mock'},409);
  await browser.call('mainnet/id/submit',{wire:'mock'},404);
  await browser.call('mainnet/wager',{amount:1},404);
  await browser.call('devnet/activity',undefined,403);
  assert.equal((await store.transaction(tx=>tx.sql('SELECT * FROM devnet_payments'))).length,0);
});

test('concurrent matchmaking is idempotent and free queues stay separate across networks',async t=>{
  const {client,advance}=await fixture(t);
  const a=client(),b=client(),free=client();
  await Promise.all([a.select('mainnet'),b.select('mainnet')]);
  const enter=browser=>browser.call('races',{mode:'random'});
  const [one,two,separate]=await Promise.all([enter(a),enter(a),enter(free)]);
  assert.equal(one.id,two.id);
  assert.notEqual(one.id,separate.id);
  assert.equal(separate.network,'free');
  const paired=await enter(b);
  assert.equal(paired.id,one.id);
  assert.equal(paired.payment,null);
  await b.call('network',{network:'free'},409);
  const path='races/'+one.id+'/';
  const host=await a.call(path+'poll',{});
  assert.equal(host.start,paired.start);
  assert.equal(host.passage,paired.passage);
  const keys=[...host.passage];
  await a.call(path+'input',{keys},409);
  advance(3600);
  await a.call(path+'input',{keys},409);
  await a.call(path+'input',{keys:keys.slice(0,4)});
  await a.call(path+'input',{keys:['x']},409);
  assert.deepEqual((await client(a.cookie()).call(path+'resume',{})).resumeKeys,keys.slice(0,4));
  advance(28000);
  const result=await a.call(path+'input',{keys});
  assert.equal(result.winner,'host');
  await a.call(path+'input',{keys});
  assert.equal((await a.call('history')).length,1);
  assert.equal((await b.call('history'))[0].outcome,'loss');
  await a.select('free');
  assert.deepEqual(await a.call('history'),[]);
  await a.select('mainnet');
  assert.equal((await a.call('history'))[0].network,'mainnet');
});

test('friend invites enforce the network and allow a single opponent, cancellation and free practice',async t=>{
  const {client}=await fixture(t);
  const a=client(),b=client(),c=client();
  await a.select('mainnet');
  const room=await a.call('races',{mode:'friend'});
  const path='races/'+room.id+'/';
  await b.call(path+'join',{},409);
  await b.select('mainnet');
  await c.select('mainnet');
  assert.equal((await b.call(path+'join',{})).phase,'racing');
  await c.call(path+'join',{},409);
  await c.call(path+'poll',{},403);
  await a.call(path+'leave',{});
  assert.equal((await b.call(path+'poll',{})).winner,'cancelled');
  await a.select('free');
  assert.equal((await a.call('races',{mode:'solo'})).payment,null);
});

test('unresolved Devnet submission prevents network switch after room cancellation',async t=>{
  const {client,store}=await fixture(t);
  const a=client(),other=client(),driver=testDriver();
  await other.select('mainnet');
  await authenticateWallet('mainnet',other.call,phantom(driver));
  await a.select('devnet');
  await authenticateWallet('devnet',a.call,phantom(driver));
  const room=await a.call('races',{mode:'dev-friend',amount:'0.123456789'});
  assert.equal(room.payment.stake,123456789);
  await a.call('races/'+room.id+'/leave',{});
  await store.transaction(tx=>tx.sql('UPDATE devnet_payments SET data=? WHERE room_id=?',
    [JSON.stringify({deposits:{host:{status:'pending'}}}),room.id]));
  await a.call('network',{network:'mainnet'},409);
  await other.call('races',{mode:'random'},409);
  await store.transaction(tx=>tx.sql('UPDATE devnet_payments SET active=0 WHERE room_id=?',[room.id]));
  assert.equal((await a.select('mainnet')).network,'mainnet');
});

test('public health is sanitized and a provider outage leaves free races available',async t=>{
  const {client}=await fixture(t,{},async url=>{throw Error(url)});
  const browser=client();
  assert.equal((await browser.call('health')).status,'ok');
  const state=await browser.call('health/rpc');
  assert.equal(state.mainnet.verified,false);
  const settings=await browser.select('mainnet');
  assert.doesNotMatch(JSON.stringify({state,settings}),/private-fixture|https:|SEED|RPC_URL/);
  assert.equal((await browser.call('races',{mode:'solo'})).network,'mainnet');
});

test('two startup migrations preserve legacy payments, results and existing network IDs',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'megarace-migration-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const config={TEST_DB:join(dir,'legacy.sqlite')};
  let store=await createStore(config);
  await store.transaction(async tx=>{
    for(const [id,mode] of [['a','dev-friend'],['b','solo'],['c','random']])
      await tx.sql('INSERT INTO rooms VALUES (?,?,?,?,?,?,?)',[id,mode,'done','driver',null,111,'{}']);
    await tx.sql('INSERT INTO race_networks VALUES (?,?)',['c','mainnet']);
    await tx.sql('INSERT INTO devnet_payments VALUES (?,?,?)',['a',0,'{"complete":true}']);
    await tx.sql('INSERT INTO results VALUES (?,?,?,?,?,?,?,?)',['b','driver','solo','practice',90,99.5,20000,111]);
  });
  await store.close();
  for(let run=0;run<2;run++){
    store=await createStore(config);
    await store.transaction(async tx=>{
      assert.deepEqual((await tx.sql('SELECT * FROM race_networks ORDER BY room_id')).map(r=>r.network),['devnet','free','mainnet']);
      assert.equal((await tx.sql('SELECT data FROM devnet_payments'))[0].data,'{"complete":true}');
      assert.equal((await tx.sql('SELECT wpm FROM results'))[0].wpm,90);
    });
    await store.close();
  }
});

test('production checks origin, content type, cookie flags and security headers',async t=>{
  const site='https://race.example';
  const {origin}=await fixture(t,{NODE_ENV:'production',MEGARACE_ORIGIN:site});
  // A loopback server cannot impersonate a TLS terminator. Exercise the
  // production Host and Origin checks with the Node HTTP client.
  const {request}=await import('node:http');
  async function post(from=site,type='application/json'){
    return new Promise((resolve,reject)=>{
      const req=request(origin+'/api/network',{method:'POST',headers:{
        Host:'race.example','Content-Type':type,...(from?{Origin:from}:{})
      }},res=>{
        res.resume();
        res.on('end',()=>resolve(res));
      });
      req.on('error',reject);
      req.end(JSON.stringify({network:'mainnet'}));
    });
  }
  assert.equal((await post('')).statusCode,403);
  assert.equal((await post('https://other.example')).statusCode,403);
  assert.equal((await post(site,'text/plain')).statusCode,415);
  const response=await post();
  assert.equal(response.statusCode,200);
  assert.match(response.headers['set-cookie'][0],/Secure/);
  assert.ok(response.headers['content-security-policy'].includes("frame-ancestors 'none'"));
  assert.equal(response.headers['cache-control'],'no-store');
  assert.equal(response.headers['access-control-allow-origin'],undefined);
  assert.equal(response.headers['x-powered-by'],undefined);
});
test('maintenance keeps wallet reads available and blocks matchmaking',async t=>{
  const {client}=await fixture(t,{MEGARACE_MAINTENANCE:'true'});
  const browser=client();
  await browser.select('mainnet');
  await authenticateWallet('mainnet',browser.call,phantom(testDriver()));
  assert.equal((await browser.call('wallet/mainnet')).network,'mainnet');
  assert.equal((await browser.call('health')).status,'maintenance');
  await browser.call('races',{mode:'solo'},503);
});
test('an old tab cannot override the current session network, and wallet sessions expire',async t=>{
  const {client,advance}=await fixture(t);
  const a=client();
  await a.select('mainnet');
  await authenticateWallet('mainnet',a.call,phantom(testDriver()));
  const tab=client(a.cookie());
  await a.select('devnet');
  await tab.call('races',{mode:'friend',network:'mainnet'},409);
  await tab.call('races?network=mainnet',{mode:'dev-friend',network:'devnet'},409);
  await tab.call('history?network=mainnet',undefined,409);
  advance(7*86400000+1);
  assert.equal((await tab.call('me')).wallet,null);
});
test('wallet rate limits are separate from game traffic and recover after the cooldown',async t=>{
  const {client,advance}=await fixture(t);
  const browser=client();
  for(let i=0;i<60;i++)await browser.call('wallet/mainnet',undefined,401);
  await browser.call('wallet/mainnet',undefined,429);
  assert.equal((await browser.call('races',{mode:'solo'})).network,'free');
  advance(60001);
  await browser.call('wallet/mainnet',undefined,401);
});
test('a disabled Mainnet cannot be selected or read using a valid Devnet session',async t=>{
  const {client}=await fixture(t,{MEGARACE_MAINNET_ENABLED:'false'});
  const browser=client();
  await browser.select('devnet');
  await authenticateWallet('devnet',browser.call,phantom(testDriver()));
  await browser.call('network',{network:'mainnet'},400);
  await browser.call('wallet/mainnet',undefined,404);
  assert.equal((await browser.call('health/rpc')).mainnet,undefined);
});

test('local Mainnet launcher isolates cookies, Mainnet-only RPC reads and regular app permissions',async t=>{
  const log=[];
  const {client}=await fixture(t,{},mockRpc(log),true);
  const driver=client();
  const me=await driver.call('me');
  assert.match(driver.cookie(),/^mr_mainnet_local=/);
  assert.equal(me.network,'mainnet');
  assert.equal(me.mainnetReadOnly,true);
  assert.equal(me.enabled.devnet,false);
  assert.equal(me.enabled.demo,true);
  const health=await driver.call('health/rpc');
  assert.ok(health.mainnet.verified);
  assert.equal(health.devnet,undefined);
  const wallet=testDriver();
  await authenticateWallet('mainnet',driver.call,phantom(wallet));
  assert.equal((await driver.call('wallet/mainnet')).lamports,'101');
  await driver.call('wallet/devnet',undefined,404);
  await driver.call('network',{network:'devnet'},400);
  await driver.call('races',{mode:'friend',credits:100},403);
  await driver.call('races',{mode:'friend',amount:'0.1'},403);
  await driver.call('devnet/test/prepare',{},403);
  await driver.call('mainnet/test/submit',{wire:'fake'},404);
  await driver.call('races/test/confirm-demo',{},404);
  await driver.select('demo');
  await driver.call('wallet/mainnet',undefined,403);
  assert.ok(log.every(({host,method})=>host==='main.example'&&method.startsWith('get')));
  const standard=await fixture(t);
  const regular=standard.client();
  await regular.call('network',{network:'demo'},400);
  await regular.call('races/test/confirm-demo',{},404);
  assert.match(regular.cookie(),/^mr_driver=/);
});

test('local launcher ignores database and signer settings, rejects production and missing RPC',()=>{
  assert.throws(()=>localSettings({NODE_ENV:'production'}));
  assert.throws(()=>localSettings({}));
  const settings=localSettings({...environment,MEGARACE_DEVNET_SEED:'fake',DB_NAME:'unused',MEGARACE_DEVNET_ENABLED:'true'});
  assert.equal(settings.MEGARACE_DEVNET_SEED,undefined);
  assert.equal(settings.DB_NAME,undefined);
  assert.equal(settings.MEGARACE_DEVNET_ENABLED,'false');
  assert.equal(settings.MEGARACE_MAINNET_READ_ONLY,'true');
});

test('demo friend race waits for both players and settles credits from the race result exactly once',async t=>{
  const rpc=[];
  const {client,advance,store}=await fixture(t,{},mockRpc(rpc),true);
  const a=client(),b=client();
  await a.select('demo');
  for(const credits of [0,3,5.5,'50',10005])await a.call('races',{mode:'friend',credits},400);
  const room=await a.call('races',{mode:'friend',credits:100});
  const path='races/'+room.id+'/';
  await b.call(path+'join',{},409);
  await b.select('demo');
  const joined=await b.call(path+'join',{});
  assert.equal(joined.phase,'funding');
  assert.equal(joined.payment,null);
  await b.call(path+'confirm-demo',{credits:1000},400);
  const one=await a.call(path+'confirm-demo',{});
  assert.equal(one.start,null);
  assert.equal(one.demo.confirmed.host,true);
  assert.deepEqual((await client(a.cookie()).call(path+'resume',{})).demo,one.demo);
  assert.equal((await a.call(path+'confirm-demo',{})).phase,'funding');
  advance(45000);
  const both=await b.call(path+'confirm-demo',{});
  assert.equal(both.phase,'racing');
  assert.equal(both.start,(await a.call(path+'poll',{})).start);
  advance(25000);
  const win=await a.call(path+'input',{keys:[...both.passage]});
  assert.equal(win.demo.resolution,'payout');
  assert.equal(win.demo.returned.host,160);
  assert.equal(win.demo.returned.guest,0);
  assert.equal(win.demo.site,40);
  assert.deepEqual((await b.call(path+'confirm-demo',{})).demo,win.demo);
  assert.equal((await a.call('history')).length,1);
  await a.select('mainnet');
  assert.deepEqual(await a.call('history'),[]);
  assert.equal((await store.transaction(tx=>tx.sql('SELECT * FROM devnet_payments'))).length,0);
  assert.deepEqual(rpc,[]);
});

test('demo matchmaking separates tiers and returns confirmed credits on cancel or timeout',async t=>{
  const {client,advance}=await fixture(t,{},mockRpc(),true);
  const a=client(),b=client(),c=client();
  await Promise.all([a,b,c].map(driver=>driver.select('demo')));
  const match=(driver,credits)=>driver.call('races',{mode:'random',credits});
  const room=await match(a,50);
  assert.notEqual((await match(c,100)).id,room.id);
  assert.equal((await match(b,50)).id,room.id);
  const path='races/'+room.id+'/';
  await a.call(path+'confirm-demo',{});
  const cancelled=await b.call(path+'leave',{});
  assert.equal(cancelled.demo.resolution,'refund');
  assert.deepEqual(cancelled.demo.returned,{host:50,guest:0});
  assert.equal(cancelled.demo.site,0);
  assert.deepEqual((await b.call(path+'confirm-demo',{})).demo,cancelled.demo);
  const second=await match(a,100);
  const next='races/'+second.id+'/';
  await a.call(next+'confirm-demo',{});
  advance(300001);
  const expired=await c.call(next+'confirm-demo',{});
  assert.equal(expired.phase,'closed');
  assert.equal(expired.demo.resolution,'refund');
  assert.deepEqual(expired.demo.returned,{host:0,guest:100});
  await a.select('mainnet');
});
