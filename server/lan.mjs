import {networkInterfaces} from 'node:os';
import {BlockList,isIPv4} from 'node:net';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {X509Certificate,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {join} from 'node:path';
import fs from 'node:fs';
import bridge from './lan-client.cjs';
import {appFor} from './start.mjs';
import {createStore} from './store.mjs';
import {localSettings} from './mainnet-local.mjs';

const lanPort=4183;
const privateRange=new BlockList();
for(const [ip,bits] of [['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16]])
  privateRange.addSubnet(ip,bits);

export function selectInterface(requested,interfaces=networkInterfaces()){
  const candidates=[];
  for(const [name,entries] of Object.entries(interfaces)){
    if(!requested&&/^(utun|tun|tap|docker|vmnet|veth|bridge|tailscale|awdl|llw|wg)/i.test(name))continue;
    for(const nic of entries){
      const {address:ip,cidr}=nic;
      if(nic.internal||!isIPv4(ip)||!privateRange.check(ip)||!cidr||requested&&requested!==ip)continue;
      const prefix=Number(cidr.split('/')[1]);
      if(!Number.isInteger(prefix)||prefix<8||prefix>30)continue;
      const subnet=new BlockList();
      subnet.addSubnet(ip,prefix);
      candidates.push({ip,accept:other=>isIPv4(other)&&privateRange.check(other)&&subnet.check(other)});
    }
  }
  if(candidates.length!==1)throw Error('Choose one private Wi-Fi address with MEGARACE_LAN_IP. Available interfaces: '+
    (candidates.map(n=>n.ip).join(', ')||'connect the Mac to Wi-Fi first'));
  return candidates[0];
}

// An app-local TLS identity, never a wallet key. No system trust store edits.
export function identityFor(dir,ip){
  if(!isIPv4(ip))throw Error('Choose an IPv4 address.');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(!fs.lstatSync(dir).isDirectory())throw Error('Expected a local LAN configuration folder.');
  const certPath=join(dir,ip+'.crt'),keyPath=join(dir,ip+'.key');
  if(!fs.existsSync(certPath)||!fs.existsSync(keyPath)||
      Date.parse(new X509Certificate(fs.readFileSync(certPath)).validTo)<Date.now()+86400000){
    const tmp=join(dir,randomUUID());
    try{
      execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
        '-nodes','-days','30','-subj','/CN=MegaRace LAN','-addext','subjectAltName=IP:'+ip,
        '-addext','basicConstraints=critical,CA:FALSE','-addext','extendedKeyUsage=serverAuth',
        '-keyout',tmp+'.key','-out',tmp+'.crt'],{stdio:'ignore',timeout:12000});
      fs.chmodSync(tmp+'.key',0o600);
      fs.renameSync(tmp+'.key',keyPath);
      fs.renameSync(tmp+'.crt',certPath);
    }catch{throw Error('Could not create local TLS identity. OpenSSL 3 or newer must be available on the host.')}
    finally{for(const suffix of ['.key','.crt'])fs.rmSync(tmp+suffix,{force:true})}
  }
  if(!fs.lstatSync(keyPath).isFile()||fs.statSync(keyPath).mode&0o077)throw Error('Expected an owner-only LAN key.');
  const cert=new X509Certificate(fs.readFileSync(certPath));
  if(!cert.checkIP(ip)||cert.ca)throw Error('Wrong LAN certificate.');
  return {cert:cert.toString(),key:fs.readFileSync(keyPath),id:cert.fingerprint256.replaceAll(':','').slice(0,16).toLowerCase()};
}

export function joinFile(target){
  const code=fs.readFileSync(new URL('./lan-client.cjs',import.meta.url),'utf8');
  const {ip,port,cert}=target;
  return code+'\nif(require.main===module)join('+JSON.stringify({ip,port,cert})+');\n';
}

export function raceHost({store,identity,accept,env,connector,fetcher}){
  const app=appFor(store,null,Date.now,{env:{...env,MEGARACE_ORIGIN:bridge.origin},fetcher,
    lan:{id:identity.id,connector}});
  const server=createServer({key:identity.key,cert:identity.cert,minVersion:'TLSv1.2'},(req,res)=>{
    if(!accept(req.socket.remoteAddress)){res.writeHead(403);res.end();return}
    app(req,res);
  });
  return server;
}

async function listen(server,port,ip){
  server.listen(port,ip);
  await once(server,'listening');
}

async function launch(){
  process.umask(0o077);
  const nic=selectInterface(process.env.MEGARACE_LAN_IP);
  const file=fs.existsSync('.env.mainnet')?parseEnv(fs.readFileSync('.env.mainnet','utf8')):{};
  const env=localSettings(process.env,file);
  const identity=identityFor('.local/lan',nic.ip);
  const target={ip:nic.ip,port:lanPort,cert:identity.cert};
  const connector=joinFile(target);
  const store=await createStore({TEST_DB:'.local/lan/arena.sqlite'});
  const host=raceHost({store,identity,accept:nic.accept,env,connector});
  const client=bridge.makeBridge(target);
  try{
    await listen(host,lanPort,nic.ip);
    await listen(client,4182,'127.0.0.1');
    const health=await fetch(bridge.origin+'/api/health',{signal:AbortSignal.timeout(6000)});
    if(!health.ok||(await health.json()).status!=='ok')throw Error('Local LAN connection check failed.');
    const tmp=join('.local','lan',randomUUID()+'.cjs');
    fs.writeFileSync(tmp,connector,{flag:'wx'});
    fs.renameSync(tmp,'MegaRace-Join.cjs');
    console.log('MegaRace LAN · Open '+bridge.origin+' on this Mac.');
    console.log('Same Wi-Fi · Encrypted race host '+nic.ip+':'+lanPort+' · Free races · Wallet optional.');
    console.log('Share only '+join(process.cwd(),'MegaRace-Join.cjs'));
    console.log('Other computers: node MegaRace-Join.cjs  →  '+bridge.origin);
    console.log('Keep this terminal open. Ctrl+C stops the host and this Mac’s player.');
    const cleanup=setInterval(()=>store.transaction(async tx=>{
      await tx.sql('DELETE FROM app_sessions WHERE expires<=?',[Date.now()]);
      await tx.sql('DELETE FROM challenges WHERE expires<=?',[Date.now()]);
    }).catch(()=>console.warn('LAN session cleanup deferred.')),3600000);
    cleanup.unref();
  }catch(error){
    client.close();host.close();await store.close();throw error;
  }
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  launch().catch(error=>{
    console.error(error.code==='EADDRINUSE'?'Port 4182 or 4183 is already in use. No other servers were stopped.':
      error.code?'Cannot open the LAN server. Check Wi-Fi, file permissions and available ports.':error.message);
    process.exitCode=1;
  });
}
