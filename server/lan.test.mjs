import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {once} from 'node:events';
import {generateKeyPairSync,sign} from 'node:crypto';
import {getBase58Decoder} from '@solana/kit';
import {selectInterface,identityFor,joinFile,raceHost} from './lan.mjs';
import bridge from './lan-client.cjs';
import {createStore} from './store.mjs';
import {appFor} from './start.mjs';
import {localSettings} from './mainnet-local.mjs';
import {walletOptions,watchWallet,authenticateWallet,selectedWallet} from '../app/wallet.mjs';

function wallet(name){
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const account={address:getBase58Decoder().decode(raw),publicKey:raw,
    chains:['solana:mainnet','solana:devnet'],features:['solana:signMessage']};
  let change;
  return {name,accounts:[account],chains:account.chains,features:{
    'standard:connect':{connect:async()=>({accounts:[account]})},
    'standard:events':{on:(_,fn)=>{change=fn;return ()=>{change=null}}},
    'solana:signMessage':{signMessage:async({message})=>[{
      signature:sign(null,Buffer.from(message),privateKey),signedMessage:message
    }]}
  },emit:accounts=>change?.({accounts})};
}
const loopback='127.0.0.1';
async function listen(t,server){
  server.listen(0,loopback);
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
  return server.address().port;
}
function browser(port){
  let cookie='';
  const call=(path,body,expect=200,extra={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:loopback,port,path,method:body?'POST':'GET',
      headers:{host:new URL(bridge.origin).host,cookie,...(body?{origin:bridge.origin,'content-type':'application/json'}:{}),...extra}},res=>{
      res.setEncoding('utf8');
      let text='';
      res.on('data',chunk=>text+=chunk);
      res.on('end',()=>{
        try{
          assert.equal(res.statusCode,expect,path+' '+text.slice(0,120));
          if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];
          resolve(res.headers['content-type']?.startsWith('application/json')?JSON.parse(text):text);
        }catch(e){reject(e)}
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
  const api=(p,...args)=>call('/api/'+p,...args);
  return {call,api,cookie:()=>cookie};
}
const env=localSettings({MEGARACE_MAINNET_RPC_URL:'https://main.example/?api-key=fixture-private'});
async function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'lan-races-'));
  const identity=identityFor(dir,loopback);
  const store=await createStore({TEST_DB:':memory:'});
  t.after(async()=>{await store.close();rmSync(dir,{recursive:true,force:true})});
  const connector=joinFile({...identity,ip:loopback,port:4183});
  const host=raceHost({store,identity,env,connector,accept:ip=>ip===loopback,
    fetcher:async()=>{throw Error('Unexpected RPC call.')}});
  const port=await listen(t,host);
  const client=async(cert=identity.cert)=>browser(await listen(t,bridge.makeBridge({ip:loopback,port,cert})));
  return {client,connector,store,identity,dir};
}
test('LAN selects a private subnet only and refuses ambiguous or public interfaces',()=>{
  const mock={en0:[{address:'172.20.10.2',cidr:'172.20.10.2/28'}],other:[{address:'203.0.113.2',cidr:'203.0.113.2/24'}]};
  const net=selectInterface('',mock);
  assert.equal(net.ip,'172.20.10.2');
  assert.ok(net.accept('172.20.10.3'));
  assert.ok(!net.accept('172.20.10.19'));
  assert.ok(!net.accept('203.0.113.2'));
  assert.throws(()=>selectInterface('203.0.113.2',mock));
  mock.en1=[{address:'192.168.0.3',cidr:'192.168.0.3/24'}];
  assert.throws(()=>selectInterface('',mock));
  assert.equal(selectInterface('192.168.0.3',mock).ip,'192.168.0.3');
});
test('wallet picker supports Solana message signers, late selection and independent account changes',async()=>{
  const a=wallet('Phantom'),b=wallet('Solflare'),c=wallet('Backpack');
  c.chains=['solana:devnet'];
  const providers=[a,b,c,{name:'Non-Solana',chains:['ethereum:1'],features:a.features},{name:'no signMessage',features:{}}];
  const list=walletOptions('mainnet',providers,null);
  assert.deepEqual(list.map(w=>w.name),['Phantom','Solflare']);
  assert.equal(walletOptions('devnet',providers,null).length,3);
  const address=b.accounts[0].address;
  await authenticateWallet('mainnet',async route=>route.endsWith('challenge')?{message:'login only'}:{wallet:address},list[1].provider);
  assert.equal(selectedWallet(address,providers),b);
  let changed=0;
  const off=watchWallet(address,()=>changed++,b);
  a.emit([]);b.emit(b.accounts);assert.equal(changed,0);
  b.emit(a.accounts);assert.equal(changed,1);off();b.emit([]);assert.equal(changed,1);
  b.features['solana:signMessage'].signMessage=async()=>[{signature:new Uint8Array(64),signedMessage:new Uint8Array(1)}];
  await assert.rejects(authenticateWallet('mainnet',async()=>({message:'login only'}),b),/did not match/);
});
test('independent LAN clients authenticate three unregistered wallets, race by invite and random, keep sessions separate',async t=>{
  const {client,store}=await setup(t);
  const clients=await Promise.all([client(),client(),client()]);
  const wallets=['Phantom','Solflare','Backpack'].map(wallet);
  const messages=[];
  await Promise.all(clients.map(async(c,i)=>{
    const me=await c.api('me');
    assert.equal(me.lan,true);assert.equal(me.network,'mainnet');
    assert.equal(me.enabled.devnet,false);assert.equal(me.mainnetReadOnly,true);
    const signedIn=await authenticateWallet('mainnet',async(route,body)=>{
      const result=await c.api(route,body);
      if(result.message)messages.push(result.message);
      return result;
    },wallets[i]);
    assert.equal(signedIn.wallet,wallets[i].accounts[0].address);
    assert.match(c.cookie(),/^mr_lan_[a-f0-9]{16}=/);
  }));
  assert.equal(new Set(clients.map(c=>c.cookie())).size,3);
  assert.equal(new Set(messages).size,3);
  assert.ok(messages.every(m=>m.includes(bridge.origin)&&m.includes('no transfer permission')));
  const [a,b,c]=clients;
  const invite=await a.api('races',{network:'mainnet',mode:'friend'});
  const guest=await b.api('races/'+invite.id+'/join',{network:'mainnet'});
  const resumed=await a.api('races/'+invite.id+'/resume',{network:'mainnet'});
  assert.equal(resumed.role,'host');assert.equal(guest.role,'guest');
  assert.equal(guest.start,resumed.start);assert.ok(guest.start);
  assert.equal(guest.passage,resumed.passage);
  await c.api('races/'+invite.id+'/poll',{network:'mainnet'},403);
  await b.api('races/'+invite.id+'/leave',{network:'mainnet'});
  const random=await Promise.all([a,c].map(x=>x.api('races',{network:'mainnet',mode:'random'})));
  assert.equal(random[0].id,random[1].id);
  assert.equal((await b.api('auth/logout',{})).wallet,null);
  assert.equal((await a.api('me')).wallet,wallets[0].accounts[0].address);
  assert.equal((await c.api('me')).wallet,wallets[2].accounts[0].address);
  const payments=await store.transaction(tx=>tx.sql('SELECT * FROM devnet_payments'));
  assert.equal(payments.length,0);
});
test('LAN rejects altered origins, proxies, wallet transfers, private paths and cross-server certificate mismatch',async t=>{
  const {client,connector,store,identity,dir}=await setup(t);
  const c=await client();
  assert.equal(await c.call('/MegaRace-Join.cjs'),connector);
  assert.match(connector,/BEGIN CERTIFICATE/);
  assert.doesNotMatch(connector,/PRIVATE KEY|fixture-private|DEVNET_SEED|MR_TRANSFER|api-key|\.env/);
  assert.equal(statSync(join(dir,loopback+'.key')).mode&0o077,0);
  assert.equal(identityFor(dir,loopback).id,identity.id);
  await c.call('/api/me',null,403,{host:'example.com'});
  await c.call('/api/me',null,403,{'x-forwarded-for':'192.168.0.10'});
  await c.api('network',{network:'mainnet'},403,{origin:'http://127.0.0.1:4181'});
  await c.api('me');
  await c.api('network',{network:'devnet'},400);
  await c.api('races',{network:'mainnet',mode:'random',amount:'0.1'},403);
  for(const path of ['/owner/session','/owner/submit','/api/devnet/activity','/api/mainnet/submit','/.env.mainnet','/.local/mainnet-test-wallets.json'])
    await c.call(path,null,404);
  assert.throws(()=>appFor(store,null,Date.now,{env,lan:{id:identity.id}}),/Invalid LAN/);
  const wrong=identityFor(join(dir,'other'),loopback);
  const stranger=await client(wrong.cert);
  await stranger.api('me',null,502);
});
