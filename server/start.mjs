import express from 'express';
import {fileURLToPath} from 'node:url';
import {loadEnvironment,networkConfig} from './networks.mjs';
import {readersFor} from './wallet-rpc.mjs';
import {sessions} from './sessions.mjs';
import {createStore} from './store.mjs';
import {raceService,reject} from './races.mjs';
import {createChain} from './devnet-chain.mjs';
import {devnetService,paymentView} from './devnet.mjs';

function protections(config,now){
  const windows=new Map();
  let cleanup=0;
  return (req,res,next)=>{
    const started=performance.now();
    if(config.lan){
      if(!req.socket.encrypted||req.headers.host!==new URL(config.origin).host||
         (req.method==='POST'&&req.headers.origin!==config.origin)||
         Object.keys(req.headers).some(name=>/^(forwarded|via|x-forwarded|x-real-ip)/.test(name)))
        return res.status(403).json({error:'Use the local MegaRace join file on this computer.'});
    }
    if(config.localMainnet){
      const port=req.socket.localPort;
      if(req.socket.remoteAddress!=='127.0.0.1'||!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host))
        return res.status(403).json({error:'Open the local Mainnet test from this computer.'});
    }
    res.set({
      'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
      'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'"
    });
    if(config.production)res.set('Strict-Transport-Security','max-age=31536000');
    if(!req.path.startsWith('/api/'))return next();
    res.set('Cache-Control','no-store');
    res.once('finish',()=>{
      const record={event:'http',route:req.route?.path||'api',status:res.statusCode,ms:Math.round(performance.now()-started)};
      if(config.trace||record.status>=500||req.path.startsWith('/api/auth/')&&record.status>=400)
        console.info(JSON.stringify(record));
    });
    req.siteOrigin=config.origin||'http://'+req.headers.host;
    if(!req.headers.host||!config.origin&&!/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(req.headers.host))
      reject(403,'Host is not configured.');
    if(config.origin&&req.headers.host!==new URL(config.origin).host)reject(403,'Unexpected host.');
    if(req.headers.origin&&req.headers.origin!==req.siteOrigin)reject(403,'Invalid origin.');
    if(req.method==='POST'){
      if(req.headers['sec-fetch-site']==='cross-site'||config.production&&!req.headers.origin)reject(403,'Use the same site.');
      if(!req.is('application/json'))reject(415,'JSON required.');
    }
    const group=req.path.startsWith('/api/auth/')?'auth':req.path.startsWith('/api/wallet/')?'wallet':'api';
    const key=req.ip+'|'+group;
    const time=now();
    if(time>=cleanup){
      for(const [id,row] of windows)if(row.until<=time)windows.delete(id);
      cleanup=time+60000;
    }
    let row=windows.get(key);
    if(!row||row.until<=time){
      row={count:0,until:time+60000};
      windows.set(key,row);
    }
    if(++row.count>({auth:40,wallet:60,api:1200})[group]){
      res.set('Retry-After',String(Math.ceil((row.until-time)/1000)));
      reject(429,'Too many requests. Retry in a minute.');
    }
    next();
  };
}

export function appFor(store,chain,now=Date.now,options={}){
  const env=options.env??process.env;
  const config=networkConfig(env,chain===undefined?!!env.MEGARACE_DEVNET_SEED:!!chain);
  if(options.lan){
    if(config.production||chain||config.enabled.devnet||!config.enabled.mainnet||options.localMainnet||
        config.defaultNetwork!=='mainnet'||config.origin!=='http://127.0.0.1:4182'||config.loopbackProxy||
        !/^[a-f0-9]{16}$/.test(options.lan.id))
      throw Error('Invalid LAN race configuration.');
    config.lan=options.lan.id;
  }
  if(options.localMainnet===true){
    if(config.production||chain||config.enabled.devnet||!config.enabled.mainnet||
        config.defaultNetwork!=='mainnet'||config.origin||config.loopbackProxy)
      throw Error('Invalid local Mainnet test configuration.');
    config.localMainnet=true;
    config.enabled.demo=true;
  }
  if(config.enabled.devnet&&chain===undefined){
    chain=createChain(env.MEGARACE_DEVNET_SEED,fetch,config.endpoints.devnet);
    if(!chain)throw Error('Invalid Devnet configuration.');
  }
  const app=express(),races=raceService(store,now);
  const payments=config.enabled.devnet?devnetService(store,chain,now):null;
  const readers=readersFor(config,options.fetcher,now);
  const auth=sessions(store,config,now);
  app.locals.devnet=payments;
  app.disable('x-powered-by');
  if(config.loopbackProxy)app.set('trust proxy','loopback');
  app.enable('case sensitive routing');
  app.use(protections(config,now));
  if(config.lan){
    app.get('/MegaRace-Join.cjs',(req,res)=>{
      res.set('Cache-Control','no-store')
      .attachment('MegaRace-Join.cjs').type('application/octet-stream').send(options.lan.connector);
    });
  }
  app.use(express.json({limit:'64kb'}));
  const handle=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).then(data=>res.json(data)).catch(next);

  app.get('/api/health',handle(async()=>{
    const [row]=await store.transaction(tx=>tx.sql("SELECT COUNT(*) AS active FROM rooms WHERE phase IN ('waiting','funding','racing') AND touched>?",[now()-900000]));
    if(config.trace)console.info(JSON.stringify({event:'activeRooms',count:row.active}));
    return {status:config.maintenance?'maintenance':'ok'};
  }));
  app.use('/api',(req,res,next)=>{
    if(req.method==='POST'&&(!req.body||Array.isArray(req.body)||typeof req.body!=='object'))reject(400,'Expected a JSON object.');
    if(req.method==='POST'&&req.path!=='/network'&&Object.hasOwn(req.body,'network')&&typeof req.body.network!=='string')
      reject(400,'Invalid network.');
    auth.attach(req,res,next).catch(next);
  });
  app.get(['/api/me','/api/network'],handle(req=>auth.view(req.session)));
  app.post('/api/network',handle(auth.select));
  app.post('/api/auth/wallet-error',handle(req=>{
    // Count client reports separately. Never accept wallet error text or account details.
    const reason=req.body.reason;
    if(!['unavailable','declined','connection'].includes(reason))reject(400,'Invalid wallet status.');
    if(config.trace)console.info(JSON.stringify({event:'walletFailure',network:req.session.network,reason}));
    return {ok:true};
  }));
  app.post('/api/auth/challenge',handle(auth.challenge));
  app.post('/api/auth/verify',handle(auth.login));
  app.post('/api/auth/logout',handle(auth.logout));
  app.get('/api/health/rpc',handle(async()=>{
    const states=await Promise.all(Object.entries(readers).map(async([name,reader])=>{
      try{return [name,await reader.health()]}
      catch{return [name,{network:name,verified:false,health:'unavailable'}]}
      finally{if(config.trace)console.info(JSON.stringify({event:'rpc',network:name,...reader.stats()}))}
    }));
    return Object.fromEntries(states);
  }));
  app.get('/api/wallet/:cluster',handle(async req=>{
    if(req.session.network==='demo')reject(403,'Select Mainnet to view your wallet.');
    if(!req.session.wallet)reject(401,'Sign in with Phantom.');
    const name=req.params.cluster;
    if(!Object.hasOwn(readers,name))reject(404,'Network unavailable.');
    return readers[name].wallet(req.session.wallet);
  }));
  app.get('/api/history',handle(req=>races.history(req.driver,req.session.network)));
  app.get('/api/devnet/activity',handle(async req=>{
    if(req.session.network!=='devnet'||!payments)reject(403,'Select Devnet for test receipts.');
    const rows=await store.transaction(tx=>tx.sql(`SELECT r.id,r.host,r.phase,p.data FROM rooms r
      JOIN devnet_payments p ON p.room_id=r.id JOIN race_networks n ON n.room_id=r.id
      WHERE n.network='devnet' AND (r.host=? OR r.guest=?) ORDER BY r.touched DESC LIMIT 20`,[req.driver,req.driver]));
    return rows.map(row=>({id:row.id,phase:row.phase,...paymentView(JSON.parse(row.data),row.host===req.driver?'host':'guest')}));
  }));
  app.post('/api/devnet/:id/:action',handle(async req=>{
    if(req.session.network!=='devnet'||!payments)reject(403,'Test transactions require Devnet.');
    const address=req.session.wallet;
    if(!address)reject(401,'Sign in with a Solana wallet first.');
    if(req.params.action==='prepare'){
      const draft=await payments.prepare(req.params.id,address,req.body.standard===true);
      return {...draft,trace:config.trace};
    }
    if(req.params.action==='submit'){
      const receipt=await payments.submit(req.params.id,address,req.body.wire);
      void payments.step(req.params.id).catch(()=>console.warn('Devnet immediate reconciliation deferred'));
      return receipt;
    }
    reject(404,'Unknown deposit action.');
  }));
  app.get('/api/races',handle(req=>{
    const {invite}=req.query;
    if(typeof invite!=='string'||!/^[a-f0-9-]{36}$/.test(invite)||Object.keys(req.query).length!==1)
      reject(400,'Open the original friend invite.');
    return races.invite(req.driver,invite,req.context);
  }));
  app.post('/api/races',handle(async req=>{
    if(config.maintenance)reject(503,'Maintenance in progress. Existing races can finish.');
    const {mode,amount}=req.body;
    if(typeof mode!=='string')reject(400,'Choose a race mode.');
    const demo=config.localMainnet&&req.session.network==='demo'&&['friend','random'].includes(mode);
    const fields=demo?['mode','network','credits']:['mode','network'];
    if(req.session.network!=='devnet'&&(mode.startsWith('dev-')||
       Object.keys(req.body).some(key=>!fields.includes(key))))reject(403,'Only free races are available here.');
    const started=performance.now();
    const context=demo?{...req.context,credits:req.body.credits}:req.context;
    const room=await races.enter(req.driver,mode,req.session.wallet,amount,context);
    if(config.trace)console.info(JSON.stringify({event:'matchmaking',phase:room.phase,network:room.network,ms:Math.round(performance.now()-started)}));
    return room;
  }));
  app.post('/api/races/:id/:action',handle(async req=>{
    const {id,action}=req.params;
    const demoConfirm=config.localMainnet&&req.session.network==='demo'&&action==='confirm-demo';
    if(!demoConfirm&&!['join','poll','input','leave','resume'].includes(action))reject(404,'Unknown action.');
    if(config.maintenance&&action==='join')reject(503,'Maintenance in progress.');
    if(Object.keys(req.body).some(key=>key!=='network'&&!(action==='input'&&key==='keys')))
      reject(400,'Unexpected race data.');
    return races.act(req.driver,id,action,req.body,req.session.wallet,req.context);
  }));
  app.use('/api',(req,res)=>res.status(404).json({error:'Unknown endpoint.'}));
  app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url))));
  app.use((err,req,res,next)=>{
    const status=Number.isInteger(err.status)&&err.status>=400&&err.status<600?err.status:500;
    const code=err.code==='WALLET_PREPENDED_FEE'?err.code:undefined;
    let error=err.type?'Invalid request body.':err.message;
    if(status>=500)error='The race server is unavailable. Please retry.';
    if(status===503&&req.path.startsWith('/api/devnet/'))error='Devnet is busy. Wait a few seconds and retry.';
    if(status===503&&req.path.startsWith('/api/wallet/'))error='RPC unavailable. Try refreshing in a moment.';
    if(status===400&&req.path.endsWith('/submit'))error='Payment details did not match this race. Check your wallet and retry.';
    res.status(status).json({code,error});
  });
  return app;
}

async function start(){
  loadEnvironment();
  const config=networkConfig(process.env);
  if(config.enabled.devnet&&!/^[0-9a-f]{64}$/i.test(process.env.MEGARACE_DEVNET_SEED))throw Error('Invalid Devnet configuration.');
  const store=await createStore();
  const app=appFor(store);
  const port=Number(process.env.PORT||4179);
  const server=app.listen(port,config.production?'0.0.0.0':'127.0.0.1',()=>{
    server.off('error',onStartupError);
    console.log('MegaRace listening on port '+port);
    if(app.locals.devnet){
      let busy=false;
      const work=async()=>{
        if(busy)return;
        busy=true;
        try{await app.locals.devnet.tick()}
        catch{console.warn('Devnet worker deferred')}
        finally{busy=false}
      };
      work();
      setInterval(work,4000).unref();
    }
    setInterval(()=>store.transaction(async tx=>{
      await tx.sql('DELETE FROM app_sessions WHERE expires<=?',[Date.now()]);
      await tx.sql('DELETE FROM challenges WHERE expires<=?',[Date.now()]);
    }).catch(()=>console.warn('Session cleanup deferred')),3600000).unref();
  });
  function onStartupError(error){
    process.exitCode=1;
    if(error.code==='EADDRINUSE'){
      console.error('Port '+port+' is already in use. This second server did not start.');
      if(!config.production)console.error('If MegaRace is already running, open http://localhost:'+port+' in your browser.');
    }else{
      console.error('MegaRace could not listen on port '+port+'. Check the server configuration.');
    }
    Promise.resolve().then(()=>store.close()).catch(()=>console.error('Could not close the database connection.'));
  }
  server.once('error',onStartupError);
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  start().catch(error=>{
    // Driver errors may include connection details or SQL parameters.
    const detail=error.code||error.sql?'Check the database and server configuration.':error.message;
    console.error('MegaRace startup failed.',detail);
    process.exitCode=1;
  });
}
