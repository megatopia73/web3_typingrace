// MegaRace LAN player. Uses only Node.js built-ins. Keep this terminal open.
'use strict';
const http=require('node:http');
const https=require('node:https');
const {X509Certificate}=require('node:crypto');
const {isIPv4}=require('node:net');
const {checkServerIdentity}=require('node:tls');

const browserHost='127.0.0.1:4182';
const origin='http://'+browserHost;

function makeBridge({ip,port,cert}){
  const identity=new X509Certificate(cert);
  if(!isIPv4(ip)||!identity.checkIP(ip))throw Error('Invalid LAN host certificate.');
  const fingerprint=identity.fingerprint256;
  const cookie='mr_lan_'+fingerprint.replaceAll(':','').slice(0,16).toLowerCase();
  // Trust only the host certificate delivered with this file. Never add it
  // to the operating system or change browser security settings.
  const agent=new https.Agent({keepAlive:true,ca:cert,minVersion:'TLSv1.2',rejectUnauthorized:true,
    checkServerIdentity:(_,peer)=>checkServerIdentity(ip,peer)||
      (peer.fingerprint256===fingerprint?undefined:Error('Wrong MegaRace host.'))});
  const server=http.createServer((req,res)=>{
    const h=req.headers;
    const deny=(status,message)=>{
      if(res.headersSent)return res.destroy();
      res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
      res.end(message);
    };
    if(req.socket.remoteAddress!=='127.0.0.1'||h.host!==browserHost||
       (h.origin&&h.origin!==origin)||!['GET','POST'].includes(req.method)||
       Object.keys(h).some(name=>/^(forwarded|via|x-forwarded|x-real-ip)/.test(name))||
       (req.method==='POST'&&(h.origin!==origin||h['sec-fetch-site']==='cross-site')))
      return deny(403,'Open '+origin+' on this computer.');
    const path=req.url.split('?')[0];
    if(!['/','/index.html','/game.js','/theme.css','/MegaRace-Join.cjs'].includes(path)&&
       !/^\/api\/(?:health(?:\/rpc)?|me|history|network|wallet\/mainnet|auth\/(?:challenge|verify|logout|wallet-error)|races(?:\/[a-f0-9-]+\/(?:join|input|poll|leave|resume))?)$/.test(path))
      return deny(404,'This route is not part of LAN racing.');
    if(req.method==='POST'&&(!path.startsWith('/api/')||!/^application\/json(?:;|$)/i.test(h['content-type']||'')))
      return deny(415,'Expected JSON.');
    // Localhost cookies span ports. Forward only this host's isolated race session.
    const headers={host:browserHost};
    for(const key of ['origin','content-type','sec-fetch-site'])if(h[key])headers[key]=h[key];
    const session=h.cookie?.split(/;\s*/).find(v=>v.startsWith(cookie+'='));
    if(session&&/^[a-f0-9-]{36}$/.test(session.slice(cookie.length+1)))headers.cookie=session;
    const upstream=https.request({hostname:ip,port,agent,path:req.url,method:req.method,headers},reply=>{
      const safe={};
      for(const key of ['content-type','content-security-policy','cache-control','x-content-type-options',
        'referrer-policy','permissions-policy','x-frame-options','content-disposition','retry-after'])
        if(reply.headers[key])safe[key]=reply.headers[key];
      const set=reply.headers['set-cookie']?.find(v=>v.startsWith(cookie+'='));
      if(set)safe['set-cookie']=set;
      res.writeHead(reply.statusCode,safe);
      reply.on('error',()=>res.destroy());
      reply.pipe(res);
    });
    upstream.setTimeout(60000,()=>upstream.destroy());
    upstream.on('error',()=>deny(502,'Cannot reach the MegaRace host. Check Wi-Fi, the host terminal and your copy of MegaRace-Join.cjs.'));
    res.on('close',()=>{if(!res.writableEnded)upstream.destroy()});
    req.pipe(upstream);
  });
  server.once('close',()=>agent.destroy());
  return server;
}

function join(target){
  const server=makeBridge(target);
  server.once('error',err=>{
    console.error(err.code==='EADDRINUSE'?'Port 4182 is busy. Check for an existing MegaRace terminal.':'Could not start the local player.');
    process.exitCode=1;
  });
  server.listen(4182,'127.0.0.1',()=>{
    console.log('MegaRace · Open '+origin+' in the browser with your Solana wallet.');
    console.log('Host '+target.ip+' · Keep this window open. Press Ctrl+C to stop.');
    http.get(origin+'/api/health',res=>{
      res.resume();
      console.log(res.statusCode===200?'Connected to the race host.':'Host unavailable. Check Wi-Fi and ask for the latest join file.');
    }).on('error',()=>console.error('Cannot reach the local player.'));
  });
}
module.exports={makeBridge,origin};
