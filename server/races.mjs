import {stakeFor,split} from '../app/stakes.mjs';
import {baseMode,isDev,initPayment,pairPayment,paymentView,paymentRow} from './devnet.mjs';
import {randomUUID,randomInt} from 'node:crypto';
import {score,passages,speed} from '../app/rules.mjs';
export function reject(status,message){throw Object.assign(new Error(message),{status})}
const fresh=()=>({keys:0,progress:0,accuracy:100,finish:null,left:false});
// Demo counters live in the test room only. They never represent wallet funds.
function demoView(r){
  const d=r.state.demo;
  if(r.network!=='demo'||!d)return null;
  const {prize,fee}=split(d.credits);
  const final=['done','closed'].includes(r.phase);
  const paid=final&&['host','guest'].includes(r.state.winner);
  const returned=role=>paid?(r.state.winner===role?prize:0):(final&&d.confirmed[role]?d.credits:0);
  return {...d,prize,fee,resolution:!final?null:paid?'payout':'refund',
    returned:{host:returned('host'),guest:returned('guest')},site:paid?fee:0};
}
export function raceService(store,now=Date.now){
  const persist=(tx,r)=>tx.sql('UPDATE rooms SET guest=?,phase=?,touched=?,state=? WHERE id=?',[r.guest,r.phase,r.touched,JSON.stringify(r.state),r.id]);
  async function snapshot(tx,r,who,resume=false){
    const role=r.host===who?'host':'guest';
    const {passage,start,players,winner}=r.state;
    return {id:r.id,network:r.network,role,...(resume?{resumeKeys:r.state.logs?.[role]||[]}:{}),mode:baseMode(r.mode),
      ...(r.network==='demo'?{demo:demoView(r)}:{}),
      payment:isDev(r.mode)?paymentView(await paymentRow(tx,r.id),role):null,phase:r.phase,now:now(),start,passage:start?passage:'',players,winner,expires:r.touched+(baseMode(r.mode)==='friend'?900000:20000)};
  }
  async function load(tx,id){const [r]=await tx.sql('SELECT r.*,n.network FROM rooms r JOIN race_networks n ON n.room_id=r.id WHERE r.id=?'+tx.lock,[id]);if(!r)reject(404,'Race could not be found.');r.state=JSON.parse(r.state);return r}
  function expired(r){
    if(r.network==='demo'&&r.phase==='funding')return now()>=r.state.demo.deadline;
    return r.phase==='waiting'&&now()-r.touched>(baseMode(r.mode)==='friend'?900000:20000);
  }
  async function settle(tx,r,winner){
    if(r.phase==='done')return;
    r.phase='done';r.state.winner=winner;r.state.settledAt=now();
    for(const role of ['host','guest']){
      if(!r[role])continue;
      const p=r.state.players[role],elapsed=p.finish??Math.max(1,now()-r.state.start);
      const outcome=winner==='cancelled'?'cancelled':r.mode==='solo'?'practice':winner===role?'win':winner==='draw'?'draw':winner==='none'?'unqualified':'loss';
      await tx.sql('INSERT INTO results (room_id,driver,mode,outcome,wpm,accuracy,elapsed,finished) VALUES (?,?,?,?,?,?,?,?)',[r.id,r[role],r.mode,outcome,speed(p.progress,elapsed),p.accuracy,elapsed,now()]);
    }
  }
  async function join(tx,r,who,wallet){
    if(r.host===who||r.guest===who)return;
    if(r.phase!=='waiting'||r.guest||expired(r))reject(409,'This room is full or the invite expired.');
    if(isDev(r.mode)&&!wallet)reject(401,'Sign in with a Solana wallet to join the devnet race.');
    r.guest=who;
    r.phase=isDev(r.mode)||r.state.demo?'funding':'racing';
    r.state.start=r.phase==='funding'?null:now()+3500;
    if(isDev(r.mode))await pairPayment(tx,r.id,wallet,now());
    r.touched=now();
    if(r.state.demo)r.state.demo.deadline=r.touched+300000;
    await persist(tx,r);
  }
  return {
    // A guest needs the room's actual terms before selecting a network. Never
    // expose player identities, payment records, or the passage in this view.
    invite:(who,id,context)=>store.transaction(async tx=>{
      await context.check(tx,false);
      const r=await load(tx,id);
      if(baseMode(r.mode)!=='friend')reject(403,'A friend invite is required.');
      if(r.host!==who&&r.guest!==who&&(r.phase!=='waiting'||r.guest||expired(r)))
        reject(409,'This room is full or the invite expired.');
      const view={id:r.id,network:r.network};
      if(r.network==='devnet'){
        if(r.mode!=='dev-friend')reject(409,'Invalid Devnet invite.');
        view.stake=paymentView(await paymentRow(tx,r.id),'guest').stake;
      }
      return view;
    }),
    enter:(who,mode,wallet,amount,context={})=>store.transaction(async tx=>{
      const network=context.network??(isDev(mode)?'devnet':'free');
      if(!['solo','random','friend','dev-random','dev-friend'].includes(mode))reject(400,'Choose a race mode.');
      if(isDev(mode)!==(network==='devnet'&&mode!=='solo'))reject(403,'Select the correct race network.');
      if(network==='mainnet'&&amount!==undefined)reject(403,'Mainnet races are free.');
      const demo=network==='demo'&&mode!=='solo';
      const credits=context.credits;
      if(demo&&(!Number.isSafeInteger(credits)||credits<5||credits>10000||credits%5!==0))
        reject(400,'Choose 5 to 10,000 demo credits in steps of 5.');
      let stake;if(isDev(mode)){try{stake=stakeFor(mode,amount)}catch(e){reject(400,e.message)}}
      if(isDev(mode)&&!wallet)reject(401,'Sign in with a Solana wallet to enter a devnet race.');
      await tx.sql('SELECT id FROM queue_lock WHERE id=1'+tx.lock);
      await context.check?.(tx,true);
      const candidates=await tx.sql("SELECT id FROM rooms WHERE (host=? OR guest=?) AND phase IN ('waiting','funding','racing') ORDER BY touched DESC",[who,who]);
      for(const row of candidates){
        const r=await load(tx,row.id);
        if(expired(r)||now()-r.touched>=900000)continue;
        if(network!==r.network)reject(409,'An active room uses the other network. Switch back and leave it first.');
        if(network==='devnet'&&mode!==r.mode)reject(409,'Leave your existing race before changing modes.');
        if(isDev(mode)&&((await paymentRow(tx,r.id)).stake??10000000)!==stake)reject(409,'Leave your existing room before changing the stake.');
        return snapshot(tx,r,who,true);
      }
      if(baseMode(mode)==='random'){
        const filter=demo?" AND JSON_EXTRACT(state,'$.demo.credits')=?":isDev(mode)?" AND EXISTS (SELECT 1 FROM devnet_payments p WHERE p.room_id=rooms.id AND COALESCE(CAST(JSON_EXTRACT(p.data,'$.stake') AS SIGNED),10000000)=?)":"";
        const args=[mode,now()-20000,who,network];if(isDev(mode))args.push(stake);
        if(demo)args.push(credits);
        const [candidate]=await tx.sql("SELECT id FROM rooms WHERE mode=? AND phase='waiting' AND touched>? AND host<>? AND EXISTS (SELECT 1 FROM race_networks n WHERE n.room_id=rooms.id AND n.network=?)"+filter+" ORDER BY touched,id LIMIT 1"+tx.lock,args);
        if(candidate){const r=await load(tx,candidate.id);await join(tx,r,who,wallet);return snapshot(tx,r,who)}
      }
      const r={id:randomUUID(),mode,network,phase:mode==='solo'?'racing':'waiting',host:who,guest:null,touched:now(),state:{logs:{host:[],guest:[]},passage:passages[randomInt(passages.length)],start:mode==='solo'?now()+3000:null,players:{host:fresh(),guest:fresh()},winner:null}};
      if(demo)r.state.demo={credits,confirmed:{host:false,guest:false},deadline:null};
      await tx.sql('INSERT INTO rooms VALUES (?,?,?,?,?,?,?)',[r.id,mode,r.phase,who,null,r.touched,JSON.stringify(r.state)]);
      await tx.sql('INSERT INTO race_networks (room_id,network) VALUES (?,?)',[r.id,network]);
      if(isDev(mode))await initPayment(tx,r.id,wallet,stake);return snapshot(tx,r,who)
    }),
    act:(who,id,action,body={},wallet=null,context={})=>{const received=now();return store.transaction(async tx=>{
      if(action==='join')await tx.sql('SELECT id FROM queue_lock WHERE id=1'+tx.lock);
      await context.check?.(tx,action==='join');
      const r=await load(tx,id);
      if(context.network&&context.network!==r.network)reject(409,'Choose the network shown on this invite.');
      if(isDev(r.mode)&&r.network!=='devnet')reject(403,'Invalid payment network.');
      if(action==='join'&&who!==r.host&&who!==r.guest){
        const others=await tx.sql("SELECT id FROM rooms WHERE (host=? OR guest=?) AND phase IN ('waiting','funding','racing') AND id<>? AND touched>? ORDER BY touched DESC",[who,who,id,now()-900000]);
        for(const row of others){const active=await load(tx,row.id);if(!expired(active))reject(409,'Leave your current race before joining this invite.')}
      }
      if(action==='join'){if(baseMode(r.mode)!=='friend')reject(403,'A friend invite is required.');await join(tx,r,who,wallet)}
      const role=r.host===who?'host':r.guest===who?'guest':null;
      if(!role)reject(403,'This room belongs to another driver.');
      if(expired(r)){r.phase='closed';await persist(tx,r)}
      if(action==='confirm-demo'){
        if(r.network!=='demo'||!r.state.demo)reject(403,'Choose a local demo duel.');
        if(r.phase==='funding'){
          const {confirmed}=r.state.demo;
          confirmed[role]=true;
          if(confirmed.host&&confirmed.guest){
            r.phase='racing';
            r.state.start=now()+3500;
          }
        }
      }
      if(r.phase==='racing'&&now()-r.state.start>600000)await settle(tx,r,'cancelled');
      const p=r.state.players[role],other=r.state.players[role==='host'?'guest':'host'];
      if(action==='leave'){
        if(['waiting','funding'].includes(r.phase))r.phase='closed';
        else if(r.phase==='racing'){p.left=true;await settle(tx,r,'cancelled')}
      }
      const simultaneous=r.phase==='done'&&['host','guest'].includes(r.state.winner)&&other.finish===received-r.state.start;
      if(action==='input'&&(r.phase==='racing'||simultaneous)&&p.finish===null){
        if(received<r.state.start)reject(409,'Wait for the green light.');
        const keys=body.keys;
        if(!Array.isArray(keys)||keys.length>4000||keys.some(k=>typeof k!=='string'||(k.length!==1&&k!=='Backspace')))reject(400,'Invalid typing data.');
        r.state.logs??={host:[],guest:[]};
        if(r.state.logs[role].some((key,i)=>keys[i]!==key))reject(409,'Typing history changed. Rejoin this race to resume.');
        if(keys.length>p.keys){
          const result=score(r.state.passage,keys);
          const elapsed=received-r.state.start;
          const bulkFinish=p.keys===0&&result.text===r.state.passage;
          const burst=keys.length-p.keys;
          if(result.text===r.state.passage&&elapsed<1000&&burst>50&&r.mode!=='solo')
            reject(409,'Invalid typing burst. Rejoin to resume.');
          r.state.samples??={};
          const samples=r.state.samples[role]??={firstMs:elapsed,batches:0,maxBurst:0};
          samples.batches++;
          samples.lastMs=elapsed;
          samples.maxBurst=Math.max(samples.maxBurst,burst);
          if(bulkFinish||speed(result.progress,elapsed)>300){
            r.state.audit??={};
            r.state.audit[role]={elapsed,keys:keys.length,bulkFinish};
          }
          r.state.logs[role]=keys;
          Object.assign(p,{keys:keys.length,progress:result.progress,accuracy:result.accuracy});
          if(result.text===r.state.passage){p.finish=Math.max(1,received-r.state.start);
            if(simultaneous&&p.accuracy>=95){
              const winner=p.accuracy===other.accuracy?'draw':p.accuracy>other.accuracy?role:r.state.winner;
              await tx.sql('DELETE FROM results WHERE room_id=?',[r.id]);r.phase='racing';await settle(tx,r,winner);
            }else if(p.accuracy>=95||r.mode==='solo')await settle(tx,r,role);
            else if(other.finish!==null)await settle(tx,r,'none');
          }
        }
      }
      if(r.phase==='waiting'&&baseMode(r.mode)==='random')r.touched=now();
      await persist(tx,r);return snapshot(tx,r,who,action==='join'||action==='resume');
    })},
    history:(who,network)=>store.transaction(tx=>tx.sql(
      'SELECT r.room_id,r.mode,r.outcome,r.wpm,r.accuracy,r.elapsed,r.finished,n.network FROM results r JOIN race_networks n ON n.room_id=r.room_id WHERE r.driver=?'+
      (network?' AND n.network=?':'')+' ORDER BY r.finished DESC LIMIT 100',network?[who,network]:[who]))
  };
}
