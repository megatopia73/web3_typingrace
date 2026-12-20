export const passages=[
"The engine hums beneath the city lights. You find your rhythm on the final turn and cross the line just as the sun begins to rise.",
"A quiet street becomes a ribbon of light. Keep your eyes on the road and let each steady movement carry you closer to the finish.",
"Beyond the bridge the hills turn purple in the evening light. Take a breath and follow the winding road all the way home.",
"Rain shines on the empty track while the grandstand waits in silence. The lights go out and every driver makes a dash for the first corner."];
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
export async function api(request,db){
 const url=new URL(request.url), route=url.pathname, post=request.method==='POST';
 const query=(sql,...args)=>db.prepare(sql).bind(...args);
 const body=post?await request.json():{};
 const key=request.headers.get('X-Driver')||'';
 if(route==='/api/session'){
  const token=request.headers.get('cookie')?.match(/(?:^|; )mr_session=([\w-]+)/)?.[1]||'';
  const session=await query('SELECT address FROM sessions WHERE token=? AND expires>?',token,Date.now()).first();
  return json({address:session?.address||null});
 }
 if(post&&route==='/api/challenge'){
  if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(body.address))return json({error:'Invalid wallet address'},400);
  const nonce=crypto.randomUUID();await query('INSERT INTO challenges VALUES (?,?,?)',nonce,body.address,Date.now()+300000).run();
  return json({nonce,message:message(url.host,body.address,nonce)});
 }
 if(post&&route==='/api/verify'){
  const record=await query('DELETE FROM challenges WHERE nonce=? AND expires>? RETURNING address',String(body.nonce),Date.now()).first();
  if(!record)return json({error:'Sign-in expired. Try again.'},401);
  const raw=Uint8Array.from(body.publicKey||[]),sig=Uint8Array.from(body.signature||[]);
  if(raw.length!==32||sig.length!==64||base58(raw)!==record.address)return json({error:'Invalid signature'},401);
  const pub=await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);
  const valid=await crypto.subtle.verify('Ed25519',pub,sig,new TextEncoder().encode(message(url.host,record.address,body.nonce)));
  if(!valid)return json({error:'Invalid signature'},401);
  const token=crypto.randomUUID();await query('INSERT INTO sessions VALUES (?,?,?)',token,record.address,Date.now()+86400000).run();
  return json({address:record.address},200,{'Set-Cookie':'mr_session='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400'});
 }
 if(!/^[a-f0-9-]{36}$/.test(key))return json({error:'Missing driver identity'},400);
 if(post&&route==='/api/rooms'){
  const id=crypto.randomUUID(),passage=passages[Math.floor(Math.random()*passages.length)];
  await query('INSERT INTO rooms (id,host,passage,created) VALUES (?,?,?,?)',id,key,passage,Date.now()).run();return json({id});
 }
 const match=route.match(/^\/api\/rooms\/([a-f0-9-]{36})(?:\/(join|finish))?$/);
 if(!match)return json({error:'Unknown route'},404);
 const [,id,action]=match;
 let room=await query('SELECT * FROM rooms WHERE id=? AND created>?',id,Date.now()-3600000).first();
 if(!room)return json({error:'This invite expired or does not exist.'},404);
 if(post&&action==='join'&&room.host!==key&&!room.guest){
  await query('UPDATE rooms SET guest=?,start=? WHERE id=? AND guest IS NULL',key,Date.now()+5000,id).run();
  room=await query('SELECT * FROM rooms WHERE id=?',id).first();
 }
 const role=room.host===key?'host':room.guest===key?'guest':null;
 if(!role)return json({error:'This race is already reserved for two drivers.'},403);
 if(post&&action==='finish'){
  if(!room.start||Date.now()<room.start||!Array.isArray(body.keys)||body.keys.length>5000)return json({error:'Invalid finish'},400);
  let typed='',errors=0;
  for(const key of body.keys){if(key==='Backspace')typed=typed.slice(0,-1);else if(typeof key==='string'&&key.length===1){if(key!==room.passage[typed.length])errors++;typed+=key}else return json({error:'Invalid input'},400)}
  if(typed!==room.passage)return json({error:'Complete the passage first'},400);
  const inputs=body.keys.filter(k=>k!=='Backspace').length;
  const accuracy=(inputs-errors)/inputs*100;
  await query('UPDATE rooms SET '+role+'Finish=?, '+role+'Errors=? WHERE id=? AND '+role+'Finish IS NULL',Date.now()-room.start,100-accuracy,id).run();
  room=await query('SELECT * FROM rooms WHERE id=?',id).first();
 }
 const qualified=['host','guest'].filter(r=>room[r+'Finish']!==null&&room[r+'Errors']<=5).sort((a,b)=>room[a+'Finish']-room[b+'Finish']||room[a+'Errors']-room[b+'Errors']);
 let winner=null;
 if(room.hostFinish!==null&&room.guestFinish!==null&&room.hostFinish===room.guestFinish&&room.hostErrors===room.guestErrors&&qualified.length)winner='draw';
 else if(qualified.length)winner=qualified[0];
 else if(room.hostFinish!==null&&room.guestFinish!==null)winner='none';
 return json({role,passage:room.start?room.passage:'',start:room.start,now:Date.now(),winner,finished:room[role+'Finish']!==null,ms:room[role+'Finish']});
}
function message(host,address,nonce){return 'Sign in to MegaRace at '+host+'\nWallet: '+address+'\nOne-time code: '+nonce}
function base58(bytes){const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';let v=0n,out='';for(const b of bytes)v=v*256n+BigInt(b);while(v){out=alphabet[Number(v%58n)]+out;v/=58n}for(const b of bytes){if(b)break;out='1'+out}return out}
