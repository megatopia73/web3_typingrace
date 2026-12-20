import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {decodeKey,encode58} from './devnet-chain.mjs';
import {reject} from './races.mjs';

const lifetime=7*86400000;
const digest=value=>createHash('sha256').update(value).digest('hex');
const driverFor=(id,wallet)=>wallet?digest('wallet:'+wallet):id;
const bytes=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(b=>Number.isInteger(b)&&b>=0&&b<=255);

function message(origin,challenge,network){
  return [
    'Sign in to MegaRace at '+origin,
    'Wallet: '+challenge.address,
    'Selected network: '+network,
    'This message verifies wallet ownership only. It grants no transfer permission.',
    'One-time challenge: '+challenge.nonce,
    'Expires: '+new Date(Number(challenge.expires)).toISOString()
  ].join('\n');
}

// Serialize switches against matchmaking. A second browser using the same
// wallet must also wait for a pending Devnet deposit or settlement.
async function busyNetwork(tx,driver,now){
  const rooms=await tx.sql(`SELECT r.mode,r.phase,r.touched,n.network,p.data,p.active
    FROM rooms r JOIN race_networks n ON n.room_id=r.id
    LEFT JOIN devnet_payments p ON p.room_id=r.id
    WHERE (r.host=? OR r.guest=?) AND
    (p.active=1 OR (r.phase IN ('waiting','funding','racing') AND r.touched>?))`,
    [driver,driver,now-900000]);
  for(const room of rooms){
    if(room.active){
      const f=JSON.parse(room.data);
      if(Object.values(f.deposits||{}).some(d=>['pending','finalized'].includes(d.status))||
        f.settlement?.status==='pending')return 'devnet';
    }
    if(room.phase==='waiting'&&now-room.touched>(room.mode.endsWith('random')?20000:900000))continue;
    if(room.network==='demo'&&room.phase==='funding'&&now-room.touched>=300000)continue;
    if(['waiting','racing','funding'].includes(room.phase))return room.network;
  }
  return null;
}

// The legacy driver table is also used to pick default wallets for the
// Devnet nonce utility. Mainnet and Free Play logins must not enroll there.
async function rememberDevnetDriver(tx,session,time){
  if(!session.wallet||session.network!=='devnet')return;
  const [known]=await tx.sql('SELECT id FROM drivers WHERE id=?',[session.id]);
  if(!known)await tx.sql('INSERT INTO drivers (id,wallet,created) VALUES (?,?,?)',
    [session.id,session.wallet,time]);
}

export function sessions(store,config,now){
  const cookie={httpOnly:true,secure:config.production,sameSite:'lax',maxAge:lifetime,path:'/'};
  // Browsers share cookies across localhost ports. Keep the test login separate.
  const cookieName=config.lan?'mr_lan_'+config.lan:config.localMainnet?'mr_mainnet_local':'mr_driver';
  const cookiePattern=new RegExp('(?:^|;\\s*)'+cookieName+'=([a-f0-9-]{36})(?:;|$)');
  const tokenFor=req=>req.headers.cookie?.match(cookiePattern)?.[1];
  async function create(tx,token,network,wallet=null){
    const id=digest(token);
    const session={id,network,wallet,expires:now()+lifetime};
    await tx.sql('INSERT INTO app_sessions (id,network,wallet,expires) VALUES (?,?,?,?)',
      [id,network,wallet,session.expires]);
    return session;
  }
  async function current(tx,req){
    const [row]=await tx.sql('SELECT * FROM app_sessions WHERE id=?'+tx.lock,[req.session.id]);
    if(!row||row.expires<=now()||row.wallet!==req.session.wallet)reject(401,'Session changed. Refresh and sign in again.');
    if(row.network!==req.session.network)reject(409,'Network changed in another tab. Refresh to continue.');
    return row;
  }
  async function attach(req,res,next){
    const token=tokenFor(req);
    req.session=await store.transaction(async tx=>{
      if(token){
        const [row]=await tx.sql('SELECT * FROM app_sessions WHERE id=?',[digest(token)]);
        if(row&&row.expires>now())return row;
        if(req.method==='POST')reject(401,'Session expired. Refresh the page.');
        if(!row){
          // Pre-upgrade guest cookies identify existing free results.
          const [guest]=await tx.sql('SELECT driver FROM results WHERE driver=? LIMIT 1',[digest(token)]);
          if(guest)return create(tx,token,'free');
        }
      }
      const fresh=randomUUID();
      res.cookie(cookieName,fresh,cookie);
      return create(tx,fresh,config.defaultNetwork);
    });
    req.driver=driverFor(req.session.id,req.session.wallet);
    req.context={network:req.session.network,check:async(tx,entering)=>{
      const selected=await current(tx,req);
      // A separate browser could have started a Devnet payment since login.
      if(entering&&selected.wallet&&selected.network!=='devnet'&&
          await busyNetwork(tx,req.driver,now())==='devnet')
        reject(409,'Wait for your Devnet settlement before racing on another network.');
    }};
    if(req.query.network!==undefined&&req.query.network!==req.session.network||
       req.path!=='/network'&&req.body?.network!==undefined&&req.body.network!==req.session.network)
      reject(409,'Refresh and select the correct network.');
    if(!config.enabled[req.session.network]&&!['/me','/network','/auth/logout'].includes(req.path))
      reject(409,'This network is disabled. Select another network.');
    next();
  }
  function view(session){
    return {network:session.network,enabled:config.enabled,devnet:config.enabled.devnet,
      mainnetReadOnly:true,maintenance:config.maintenance,wallet:session.wallet,
      ...(config.lan?{lan:true}:{})};
  }
  async function select(req){
    const name=req.body.network;
    if(typeof name!=='string'||config.enabled[name]!==true)reject(400,'Choose an enabled network.');
    return store.transaction(async tx=>{
      await tx.sql('SELECT id FROM queue_lock WHERE id=1'+tx.lock);
      const session=await current(tx,req);
      if(session.network===name)return view(session);
      const active=await busyNetwork(tx,req.driver,now());
      if(active&&active!==name)reject(409,'Finish or leave the current race and wait for pending Devnet receipts.');
      await tx.sql('UPDATE app_sessions SET network=? WHERE id=?',[name,session.id]);
      await tx.sql('DELETE FROM challenges WHERE driver=?',[session.id]);
      await rememberDevnetDriver(tx,{...session,network:name},now());
      return view({...session,network:name});
    });
  }
  async function challenge(req){
    if(req.session.network==='demo')reject(403,'Demo credits do not require a wallet.');
    const {address}=req.body;
    if(typeof address!=='string'||address.length>44)reject(400,'Invalid wallet address.');
    try{decodeKey(address)}catch{reject(400,'Invalid wallet address.')}
    return store.transaction(async tx=>{
      const session=await current(tx,req);
      if(session.wallet)reject(409,'Disconnect your current wallet first.');
      const c={address,nonce:randomUUID().replaceAll('-',''),expires:now()+300000};
      await tx.sql('DELETE FROM challenges WHERE driver=?',[session.id]);
      await tx.sql('INSERT INTO challenges VALUES (?,?,?,?)',[session.id,c.nonce,c.address,c.expires]);
      return {message:message(req.siteOrigin,c,session.network)};
    });
  }
  async function login(req,res){
    const token=randomUUID();
    const result=await store.transaction(async tx=>{
      await tx.sql('SELECT id FROM queue_lock WHERE id=1'+tx.lock);
      const session=await current(tx,req);
      const [c]=await tx.sql('SELECT * FROM challenges WHERE driver=?'+tx.lock,[session.id]);
      const {key,signature}=req.body;
      if(session.wallet||!c||c.expires<=now()||!bytes(key,32)||!bytes(signature,64))reject(401,'Sign in again.');
      const raw=Buffer.from(key);
      if(encode58(raw)!==c.address)reject(401,'Wallet does not match.');
      const pub=createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
      if(!verify(null,Buffer.from(message(req.siteOrigin,c,session.network)),pub,Buffer.from(signature)))
        reject(401,'Signature verification failed.');
      if(await busyNetwork(tx,req.driver,now()))reject(409,'Leave your guest race before signing in.');
      const player=driverFor(session.id,c.address);
      const active=await busyNetwork(tx,player,now());
      if(active&&active!==session.network)reject(409,'Select '+active+' to resume your wallet’s active race or settlement.');
      await tx.sql('UPDATE results SET driver=? WHERE driver=?',[player,session.id]);
      await tx.sql('DELETE FROM challenges WHERE driver=?',[session.id]);
      await tx.sql('DELETE FROM app_sessions WHERE id=?',[session.id]);
      const next=await create(tx,token,session.network,c.address);
      await rememberDevnetDriver(tx,next,now());
      return view(next);
    });
    res.cookie(cookieName,token,cookie);
    return result;
  }
  async function logout(req,res){
    const token=randomUUID();
    const result=await store.transaction(async tx=>{
      const session=await current(tx,req);
      await tx.sql('DELETE FROM challenges WHERE driver=?',[session.id]);
      await tx.sql('DELETE FROM app_sessions WHERE id=?',[session.id]);
      return view(await create(tx,token,config.enabled[session.network]?session.network:config.defaultNetwork));
    });
    res.cookie(cookieName,token,cookie);
    return result;
  }
  return {attach,select,view,challenge,login,logout};
}
