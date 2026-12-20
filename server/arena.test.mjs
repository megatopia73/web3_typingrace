import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {appFor} from './start.mjs';
import {createStore} from './store.mjs';
import {decodeKey,keyFor} from './devnet-chain.mjs';
import {request} from './test-http.mjs';

async function fixture(t,{lan=false,production=false}={}){
  const host=lan?'127.0.0.1:4182':production?'race.example':'localhost:4179';
  const origin=(production?'https://':'http://')+host;
  const env={MEGARACE_ORIGIN:origin};
  if(production)env.NODE_ENV='production';
  if(lan)env.MEGARACE_DEFAULT_NETWORK='mainnet';
  const options={env,fetcher:async()=>{throw Error('No network expected')}};
  if(lan)options.lan={id:'1122334455667788',connector:'test'};
  const store=await createStore({TEST_DB:':memory:'});
  t.after(()=>store.close());
  const server=createServer(appFor(store,lan?null:{sponsor:'fixture'},Date.now,options));
  function client(){
    let cookie;
    async function call(path,body,status=200){
      const result=await request(server,path,body,cookie,{origin,host,encrypted:lan});
      if(result.token)cookie=result.token;
      assert.equal(result.status,status,path+' '+(result.data.error||'unexpected response'));
      return result.data;
    }
    async function login(){
      const key=keyFor(randomBytes(32));
      await call('me');
      const {message}=await call('auth/challenge',{address:key.address});
      const me=await call('auth/verify',{key:[...decodeKey(key.address)],signature:[...key.sign(Buffer.from(message))]});
      assert.equal(me.wallet,key.address);
      assert.ok(!Object.hasOwn(me,'access'));
    }
    return {call,login};
  }
  return {client,sql:(q,args)=>store.transaction(tx=>tx.sql(q,args))};
}

for(const [name,options] of [['local',{}],['LAN',{lan:true}],['hosted',{production:true}]]){
  test(name+' guests can join free races directly and keep history after wallet sign-in',async t=>{
    const {client}=await fixture(t,options);
    const a=client(),b=client();
    const me=await a.call('me');
    assert.equal(me.wallet,null);
    assert.ok(!Object.hasOwn(me,'access'));
    await a.call('team/request',{},404);
    await a.call('team/wallets',undefined,404);
    await a.call('team/wallets',{},404);
    const room=await a.call('races',{mode:'friend'});
    const path='races/'+room.id+'/';
    assert.equal(room.payment,null);
    assert.equal((await b.call(path+'join',{})).phase,'racing');
    await a.call(path+'leave',{});
    assert.equal((await a.call('history'))[0].room_id,room.id);
    await a.login();
    assert.equal((await a.call('history'))[0].room_id,room.id);
    const [one,two]=await Promise.all([a.call('races',{mode:'random'}),b.call('races',{mode:'random'})]);
    assert.equal(one.id,two.id);
  });
}

test('Mainnet rejects stakes and switching to Devnet alone does not create a room',async t=>{
  const {client,sql}=await fixture(t);
  const player=client();
  await player.login();
  const {network,enabled,mainnetReadOnly}=await player.call('network',{network:'mainnet'});
  assert.deepEqual({network,enabled,mainnetReadOnly},{
    network:'mainnet',enabled:{free:true,devnet:true,mainnet:true},mainnetReadOnly:true
  });
  for(const mode of ['random','friend','dev-random','dev-friend','solo']){
    await player.call('races',{mode,network,amount:'0.1'},403);
  }
  const free=await player.call('races',{network,mode:'friend'});
  assert.equal(free.payment,null);
  const blocked=await player.call('network',{network:'devnet'},409);
  assert.match(blocked.error,/Finish or leave/);
  assert.equal((await player.call('me')).network,'mainnet');
  await player.call('races/'+free.id+'/leave',{network});
  const switched=await player.call('network',{network:'devnet'});
  assert.equal(switched.network,'devnet');
  assert.equal(switched.wallet,(await player.call('me')).wallet);
  await player.call('races',{network,mode:'random'},409);
  assert.equal((await sql('SELECT * FROM devnet_payments')).length,0);
  const create=()=>player.call('races',{network:'devnet',mode:'dev-friend',amount:'0.100000001'});
  const [room,retry]=await Promise.all([create(),create()]);
  assert.equal(retry.id,room.id);
  assert.equal(room.payment.stake,100000001);
  assert.equal((await sql('SELECT * FROM devnet_payments')).length,1);
  await player.call('races',{network:'devnet',mode:'dev-friend',amount:'0.1'},409);
  await player.call('races',{network:'devnet',mode:'solo'},409);
  await player.call('races',{network:'devnet',mode:'dev-random',amount:'0.1'},409);
});

test('guests can preview Devnet invites but must sign in to join or create a test race',async t=>{
  const {client,sql}=await fixture(t);
  const host=client(),player=client();
  await host.login();
  await host.call('network',{network:'devnet'});
  const room=await host.call('races',{mode:'dev-friend',amount:'0.123456789'});
  const lookup='races?invite='+room.id,join='races/'+room.id+'/join';
  await player.call('network',{network:'mainnet'});
  assert.deepEqual(await player.call(lookup),{network:'devnet',id:room.id,stake:123456789});
  await player.call(lookup+'&amount=5',undefined,400);
  assert.equal((await player.call('me')).network,'mainnet');
  await player.call(join,{network:'mainnet'},409);
  await player.call('network',{network:'devnet'});
  await player.call(join,{network:'devnet'},401);
  await player.call('races',{mode:'dev-random',network:'devnet',amount:'0.1'},401);
  assert.equal((await sql('SELECT guest FROM rooms WHERE id=?',[room.id]))[0].guest,null);
  await player.login();
  await player.call(join,{network:'devnet',amount:'9'},400);
  const joined=await player.call(join,{network:'devnet'});
  assert.equal(joined.payment.stake,123456789);
  assert.equal(joined.phase,'funding');
});

test('LAN only offers free rooms and cannot switch to Devnet',async t=>{
  const {client}=await fixture(t,{lan:true});
  const {call}=client();
  const state=await call('me');
  assert.equal(state.enabled.devnet,false);
  assert.equal(state.mainnetReadOnly,true);
  await call('network',{network:'devnet'},400);
  await call('races',{network:'mainnet',mode:'random',amount:'1.0'},403);
  const free=await call('races',{mode:'friend'});
  assert.deepEqual(await call('races?invite='+free.id),{id:free.id,network:'mainnet'});
  await call('races/'+free.id+'/leave',{});
  const random=await call('races',{mode:'random'});
  await call('races?invite='+random.id,undefined,403);
});
