import {tiers,sol} from './stakes.mjs';
import {confirmSwitch,raceRequest} from './race-flow.mjs';
import {FriendInvite,MainnetChoices,TestControls} from './race-options.jsx';
import {authenticateWallet,checkNetwork,disconnectWallet,networkNames,onWalletListChange,watchWallet} from './wallet.mjs';
import {NetworkSelector,WalletDashboard} from './wallet.jsx';
import {MainnetStatus,DemoPanel} from './mainnet-local.jsx';
import {Funding,Receipts} from './funding.jsx';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {drawCircuit} from './circuit.mjs';
import {passages,score,speed} from './rules.mjs';
const offline=location.protocol==='file:';
const modes={random:{name:'Random race',tag:'MATCHMAKING',copy:'Find another driver and race the same passage, live.',icon:'radar',action:'Find a race'},friend:{name:'Friend duel',tag:'PRIVATE ROOM',copy:'Send an invite link and meet your friend on the grid.',icon:'flag',action:'Create invite'},solo:{name:'Practice run',tag:'SOLO',copy:'Get a clean lap in and chase your personal best.',icon:'gauge',action:'Start practice'}};
async function api(path,data){if(offline)throw Error('Open the hosted app for multiplayer and wallet sign-in. Solo practice runs here.');const res=await fetch('/api/'+path,{signal:AbortSignal.timeout(path.startsWith('wallet/')?52000:30000),method:data?'POST':'GET',headers:{'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});if(!res.ok){const msg=await res.json().catch(()=>({}));throw Object.assign(Error(msg.error||'Could not reach the race server.'),{status:res.status,code:msg.code})}return res.json()}
function Icon({name,size=23}){const paths={radar:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m12 12 7-7"/><circle cx="12" cy="12" r="1"/></>,flag:<><path d="M4 21V4c5-4 10 5 16 0v10c-6 5-11-4-16 0"/><path d="M8 4v9m5-7v9m5-10v9M5 8c4-2 10 5 14 1"/></>,gauge:<><path d="M3 18a10 10 0 1 1 18 0zM12 15l4-6M5 13l2 1m10 0 2-1M9 6l1 3"/><circle cx="12" cy="15" r="1"/></>,helmet:<><path d="M3 15a9 9 0 0 1 18 0l-2 5H9l-5-3z"/><path d="M21 13H10l3 4h7"/></>,clock:<><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,bolt:<path d="M14 2 4 14h7l-1 8 10-13h-7z"/>,road:<><path d="m4 21 5-18m11 18L15 3M12 5v4m0 4v5"/></>};return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>}
function Hero(){const canvas=useRef();useEffect(()=>drawCircuit(canvas.current),[]);return <section className="hero"><canvas ref={canvas} aria-label="Lime racing coupe on a pixel-art neon city circuit"/><div className="hero-text"><div className="kicker"><span className="checks"/> TYPING CIRCUIT</div><h1>TYPE FAST.<br/><em>FINISH FIRST.</em></h1><p>Race head-to-head. Hold 95% accuracy.<br/>Be the first driver across the line.</p></div><span className="circuit"><i/> NEON CITY CIRCUIT</span></section>}
function previous(){try{return JSON.parse(localStorage.mrHistory||'[]').map((r,i)=>({room_id:'old'+i,mode:r.mode==='Friend Duel'?'friend':'solo',outcome:'completed',wpm:r.wpm,accuracy:r.acc})).reverse()}catch{return []}}
function savedSolo(){try{return JSON.parse(localStorage.mrSolo||'[]')}catch{return []}}
function Modal({title,onClose,children,wide}){const ref=useRef();useEffect(()=>{ref.current.showModal()},[]);return <dialog className={wide?'wallet-modal':''} aria-label={title} ref={ref} onCancel={onClose}><header><h2>{title}</h2><button onClick={onClose} aria-label="Close">×</button></header>{children}</dialog>}
function App(){
 const sessionEpoch=useRef(0);
 const [race,setRace]=useState(null),[tab,setTab]=useState('arena'),[modal,setModal]=useState(new URLSearchParams(location.search).has('join')?'join':''),[error,setError]=useState(''),[wallet,setWallet]=useState(''),[rows,setRows]=useState([...savedSolo(),...previous()]),[pending,setPending]=useState(false);
 const [tick,setTick]=useState(Date.now()),[typed,setTyped]=useState([]),[copied,setCopied]=useState(false);
 const [network,setNetwork]=useState('free'),[enabled,setEnabled]=useState({free:true});
 const [activity,setActivity]=useState([]),[balances,setBalances]=useState({});
 const [ready,setReady]=useState(offline),[maintenance,setMaintenance]=useState(false);
 const [lan,setLan]=useState(false);
 const [switching,setSwitching]=useState(false);
 const devnet=network==='devnet',demo=network==='demo';
 const [demoTier,setDemoTier]=useState('100'),[demoFriend,setDemoFriend]=useState('100');
 const walletEpoch=useRef(0),historyEpoch=useRef(0),disconnecting=useRef(false);
 const [friendAmount,setFriendAmount]=useState('0.01'),[tier,setTier]=useState(tiers[0]);
 const [preview,setPreview]=useState(false),[chosen,setChosen]=useState('');
 const acting=useRef(false);
 const previewing=network==='mainnet'&&preview;
 const testing=devnet||previewing;
 const current=useRef(null),keys=useRef([]),box=useRef(null),epoch=useRef(0),offset=useRef(0),inFlight=useRef(false),sent=useRef(0),finishQueued=useRef(false),authReady=useRef();
 function refresh(selected=network){
   if(offline)return;
   const version=++historyEpoch.current;
   if(selected==='devnet'){
     api('devnet/activity').then(data=>{if(version===historyEpoch.current)setActivity(data)}).catch(()=>{});
   }else setActivity([]);
   api('history?network='+selected).then(data=>{
     if(version===historyEpoch.current)setRows(selected==='free'?[...data,...savedSolo(),...previous()]:data);
   }).catch(e=>{if(version===historyEpoch.current)setError(e.message)});
 }
 function refreshWallet(){
   const version=++walletEpoch.current;
   const names=['mainnet','devnet'].filter(name=>enabled[name]);
   setBalances(Object.fromEntries(names.map(name=>[name,{loading:true}])));
   for(const name of names){
     const update=value=>{
       if(version===walletEpoch.current)setBalances(old=>({...old,[name]:value}));
     };
     api('wallet/'+name).then(data=>{
       if(data.network!==name)throw Error('Unexpected network.');
       update({data});
     }).catch(()=>update({error:true}));
   }
 }
 function applySession(me){
   sessionEpoch.current++;
   walletEpoch.current++;
   historyEpoch.current++;
   setLan(me.lan===true);
   setWallet(me.wallet||'');
   setNetwork(me.network);
   if(me.network!=='mainnet')setPreview(false);
   if(me.network!=='devnet')setChosen('');
   setEnabled(me.enabled);
   setMaintenance(me.maintenance);
   setBalances({});
   setRows([]);
   setActivity([]);
   refresh(me.network);
 }
 function show(r){current.current=r;setRace(r)}
 function startView(r){
   if(!offline)sessionStorage.setItem('mrRoom',r.id);
   keys.current=r.resumeKeys||[];sent.current=keys.current.length;finishQueued.current=false;setTyped(keys.current);setCopied(false);setModal('');setTab('arena');offset.current=(r.now||Date.now())-Date.now();show(r);setTick(Date.now());window.scrollTo(0,0)}
 async function restore(me){
   const version=sessionEpoch.current;
   const id=sessionStorage.getItem('mrRoom')||sessionStorage.getItem('mrDevnetRoom');
   const invite=new URLSearchParams(location.search).get('join');
   if(!id||(invite&&invite!==id))return;
   try{
     const room=await api('races/'+encodeURIComponent(id)+'/resume',{network:me.network});
     if(!current.current&&version===sessionEpoch.current)startView(room);
   }catch(e){
     if(e.status===404||e.status===403&&me.wallet)sessionStorage.removeItem('mrRoom');
     else if(e.status!==403)setError(e.message);
   }
 }
 // Browser tabs share cookies but can display different wallets or networks.
 async function checkSession(target){
   const version=sessionEpoch.current;
   const me=await api('me');
   if(sessionEpoch.current!==version||disconnecting.current)return false;
   if((me.wallet||'')!==wallet){
     sessionEpoch.current++;
     setReady(false);
     setError('Wallet session changed in another tab. Refresh and check your account.');
     return false;
   }
   if(me.enabled.devnet!==enabled.devnet)setEnabled(me.enabled);
   if(me.maintenance!==maintenance)setMaintenance(me.maintenance);
   if(me.maintenance&&target===network)throw Error('Maintenance in progress. New races are paused.');
   if(me.network!==network&&me.network!==target)
     throw Error('Network changed in another tab. Select '+networkNames[me.network]+' here before racing.');
   if(me.enabled[target]!==true)throw Error('This network is unavailable. Choose another network.');
   return true;
 }
 async function switchNetwork(name,mode=''){
   if(pending||acting.current||name===network)return;
   if(current.current){setError('Finish or leave your current race before switching networks.');return}
   const version=sessionEpoch.current;
   acting.current=true;
   setPending(true);
   setError('');
   setSwitching(true);
   if(mode)setChosen(mode);
   try{
     if(enabled[name]!==true)throw Error('This network is unavailable. Choose another network.');
     if(wallet)checkNetwork(wallet,name);
     if(!await checkSession(name)||version!==sessionEpoch.current)return;
     const result=await api('network',{network:name});
     if(version!==sessionEpoch.current)return;
     confirmSwitch(result,name,{wallet});
     applySession(result);
     const url=new URL(location.href);
     url.searchParams.set('network',name);
     history.replaceState(null,'',url);
     // Choosing a test amount never resumes or enters a room automatically.
     if(!mode)await restore(result);
   }catch(e){
     if(version===sessionEpoch.current)setError(e.message);
   }finally{acting.current=false;setSwitching(false);setPending(false)}
 }
 useEffect(()=>{
   if(offline)return;
   authReady.current=api('me').then(async me=>{
     if(!me.enabled||!me.network)throw Error('Server update required. Restart MegaRace and refresh this tab.');
     const params=new URLSearchParams(location.search);
     // The server supplies invite terms independently of URL hints.
     const requested=!me.enabled[me.network]?'free':params.has('join')?null:params.get('network');
     if(requested&&requested!==me.network){
       try{
         if(me.wallet&&me.enabled[requested]===true)checkNetwork(me.wallet,requested);
         const next=await api('network',{network:requested});
         confirmSwitch(next,requested,{wallet:me.wallet||''});
         me=next;
       }catch(e){setError(e.message)}
     }
     applySession(me);
     await restore(me);
   }).then(()=>setReady(true)).catch(e=>setError(e.message));
 },[]);
 useEffect(()=>{
   if(!wallet)return;
   const changed=()=>logout(true);
   let stop=watchWallet(wallet,changed);
   const unsubscribe=onWalletListChange(()=>{stop();stop=watchWallet(wallet,changed)});
   return ()=>{unsubscribe();stop()};
 },[wallet]);
 useEffect(()=>{
   if(wallet&&!demo)refreshWallet();
   return ()=>{walletEpoch.current++};
 },[wallet,network]);
 useEffect(()=>{
   if(offline||!devnet||!(tab==='history'||['closed','done'].includes(race?.phase)))return;
   const watching=activity.some(a=>!a.complete&&['done','closed'].includes(a.phase));
   if(!watching&&(!race?.payment||activity.some(a=>a.id===race.id&&a.complete)))return;
   const version=historyEpoch.current;
   const timer=setInterval(()=>api('devnet/activity').then(data=>{if(version===historyEpoch.current)setActivity(data)}).catch(()=>{}),3500);
   return ()=>clearInterval(timer);
 },[tab,race?.id,race?.phase,activity,network]);
 useEffect(()=>{if(!race||race.phase==='done'||race.phase==='closed')return;const id=setInterval(()=>setTick(Date.now()),120);return ()=>clearInterval(id)},[race?.id,race?.phase]);
 async function enter(mode,invite=null){
   if(acting.current||pending||!ready||maintenance||current.current)return;
   if(devnet&&!wallet&&mode!=='solo'){setModal('profile');return}
   const version=sessionEpoch.current;
   acting.current=true;
   setPending(true);setError('');
   try{
     await authReady.current;
     if(offline&&mode==='solo'){
       startView({id:'local'+Date.now(),mode,phase:'racing',role:'host',passage:passages[Math.floor(Math.random()*passages.length)],start:Date.now()+3000,players:{host:{},guest:{}}});
       return;
     }
     if(!await checkSession(network)||version!==sessionEpoch.current)return;
     if(devnet&&mode!=='solo')checkNetwork(wallet,network);
     const request=raceRequest({mode,network,invite,preview:previewing,
       amount:mode==='friend'?friendAmount:tier,credits:mode==='friend'?demoFriend:demoTier});
     const room=await api(...request);
     if(version===sessionEpoch.current)startView(room);
   }catch(e){
     if(version===sessionEpoch.current)setError(e.message);
   }finally{acting.current=false;setPending(false)}
 }
 async function sync(){
  const r=current.current;if(!r||offline||inFlight.current||['done','closed'].includes(r.phase))return;
  const requested=Date.now(),token=epoch.current, log=keys.current.slice(),dirty=log.length>sent.current;
  inFlight.current=true;finishQueued.current=false;
  try{const state=await api('races/'+r.id+'/'+(dirty?'input':'poll'),dirty?{keys:log,network:r.network}:{network:r.network});
   if(token!==epoch.current)return;
   if(!r.start&&state.start){
     offset.current=state.now-Math.round((requested+Date.now())/2);
     setTick(Date.now());
   }
   if(dirty)sent.current=log.length;
   show(state);setError('');if(['done','closed'].includes(state.phase))refresh()
  }catch(e){if(token===epoch.current)setError(e.message)}finally{inFlight.current=false;if(finishQueued.current&&token===epoch.current)sync()}
 }
 useEffect(()=>{if(!race||offline||['done','closed'].includes(race.phase))return;const id=setInterval(sync,race.phase==='waiting'?1100:550);return ()=>clearInterval(id)},[race?.id,race?.phase]);
 const local=score(race?.passage||'',typed),me=race?.players[race.role],opponent=race?.players[race.role==='host'?'guest':'host'];
 const remaining=race?.start?Math.max(0,Math.ceil((race.start-tick-offset.current)/1000)):0;
 const active=race?.phase==='racing'&&!remaining&&me?.finish==null&&local.text!==race.passage;
 useEffect(()=>{if(active)box.current?.focus()},[active]);
 function change(e){const next=e.target.value,old=local.text;let key;
 if(next===old.slice(0,-1)&&old)key='Backspace';else if(next.startsWith(old)&&next.length===old.length+1&&old.length<race.passage.length)key=next.slice(-1);else return;
 const log=[...keys.current,key];keys.current=log;setTyped(log);
 if(next===race.passage){
  if(offline){const ms=Date.now()-race.start,acc=score(next,log).accuracy;const row={room_id:race.id,mode:'solo',outcome:'practice',wpm:speed(next.length,ms),accuracy:acc,elapsed:ms,finished:Date.now()};localStorage.mrSolo=JSON.stringify([row,...savedSolo()].slice(0,100));setRows([row,...rows]);show({...race,phase:'done',winner:'host',players:{...race.players,host:{finish:ms,progress:next.length,accuracy:acc}}})}
  else{finishQueued.current=true;sync()}
 }}
 async function leave(){const r=current.current;if(!r)return;setPending(true);epoch.current++;try{if(!offline&&!['done','closed'].includes(r.phase)){
   const left=await api('races/'+r.id+'/leave',{network:r.network});
   if(r.demo&&r.phase!=='waiting'){show(left);setModal('');setError('');refresh();return}
  }
  if(!offline){
   sessionStorage.removeItem('mrRoom');
   sessionStorage.removeItem('mrDevnetRoom');
   if(r.payment&&['funding','racing'].includes(r.phase))setTab('history');
  }
  show(null);setError('');setModal('');if(!offline)history.replaceState(null,'','/');refresh()}catch(e){setError(e.message)}finally{setPending(false)}}
 async function authenticate({provider,injected}){
   if(!ready||pending)return;
   setError('');
   setPending(true);
   try{
     const me=await authenticateWallet(network,api,provider,injected);
     applySession(me);
     setModal(new URLSearchParams(location.search).has('join')?'join':'profile');
     await restore(me);
   }catch(e){
     setError(e.message);
     if(!e.status){
       const reason=/declined/i.test(e.message)?'declined':/Enable a compatible/.test(e.message)?'unavailable':'connection';
       api('auth/wallet-error',{network,reason}).catch(()=>{});
     }
   }finally{setPending(false)}
 }
 async function logout(changed=false){
   if(disconnecting.current)return;
   disconnecting.current=true;
   sessionEpoch.current++;
   setPending(true);
   epoch.current++;
   walletEpoch.current++;
   setWallet('');
   setBalances({});
   setRows([]);
   setActivity([]);
   show(null);
   setModal('');
   try{
     const me=await api('auth/logout',{});
     applySession(me);
     if(!changed)await disconnectWallet(wallet).catch(()=>{});
     setError(changed?'Wallet account changed. Sign in again to continue.':'');
   }catch{
     setReady(false);
     setError('Could not close the server session. Refresh and disconnect again.');
   }finally{setPending(false);disconnecting.current=false}
 }
 if(!ready)return <main className="wrap"><section className="panel" role="status">
   <div className="kicker"><span className="checks"/> MEGARACE</div>
   {error?<><p>{error}</p><button onClick={()=>location.reload()}>Try again</button></>:<p>Loading arena…</p>}
 </section></main>;
 const link=race?location.origin+'/?join='+race.id+'&network='+race.network:'';
 const result=race?.phase==='closed'?'Room closed':race?.winner==='cancelled'?'Race cancelled':race?.winner==='none'?'No qualifying finish':race?.mode==='solo'?'Practice complete':race?.winner==='draw'?'Photo finish · Draw':race?.winner===race?.role?'You won the race!':'Opponent wins';
 return <><header className="top"><div className="wrap nav"><a className="brand" href={offline?'#':'/'} onClick={e=>{e.preventDefault();if(!race)setTab('arena')}}><span className="brandmark">ϟ</span>Mega<span>Race</span></a><nav><button className={tab==='arena'?'selected':''} onClick={()=>setTab('arena')}>Arena</button><button className={tab==='history'?'selected':''} onClick={()=>{setTab('history');refresh()}}>Race history</button></nav>
 <div className="nav-actions">
   {!offline&&<NetworkSelector enabled={enabled} network={network} disabled={!!race||pending||!ready} onChange={switchNetwork}/>}
   {demo?<button className="profile" disabled={!!race||pending} onClick={()=>switchNetwork('mainnet')}>Back to Mainnet</button>:
   <button className="profile"  disabled={!ready||pending} onClick={()=>{setError('');setModal('profile')}}>
     <Icon name="helmet" size={19}/>{wallet?wallet.slice(0,4)+'…'+wallet.slice(-4):offline?'Guest driver':'Connect wallet'}
   </button>}
 </div></div></header>
 <main className="wrap">{switching&&<p className="network-note" role="status">Switching network…</p>}{maintenance&&<p className="network-note" role="status">Maintenance in progress. New races are paused.</p>}{error&&!modal&&<p className="error" role="alert">{error}</p>}
 {tab==='history'?<section><h1 className="page-title">Race history</h1>{activity.length>0&&<div className="panel"><h3>Devnet transactions</h3>{activity.map(a=><div className="devnet-activity" key={a.id}>
   <span>{a.id.slice(0,8)} · Deposit {a.own} · {a.phase}</span>
   {a.rpcNotice&&<span> · Retrying Devnet confirmation</span>}
   <Receipts payment={a}/>
 </div>)}<button onClick={()=>refresh()}>Refresh receipts</button></div>}{rows.length?<div className="history">{rows.map(r=><article key={r.room_id}><Icon name={modes[r.mode]?.icon||'flag'}/><strong>{modes[r.mode.replace(/^dev-/,'')]?.name||r.mode}</strong><small>{r.outcome}</small><b>{r.wpm} WPM</b><span>{Number(r.accuracy).toFixed(1)}%</span></article>)}</div>:<div className="panel"><h2>Your grid is clear.</h2><p>Finished runs will appear here with your speed and accuracy.</p><button className="primary" onClick={()=>setTab('arena')}>Return to arena</button></div>}</section>:
 !race?<><Hero/>{lan&&<details className="lan-help">
   <summary><span>Local multiplayer</span> Connect another computer</summary>
   <p>Use the same Wi-Fi as the host. On each other computer, run the host’s join file with Node.js 22.13+ and open this same address. Keep the terminal running.</p>
   <code>node MegaRace-Join.cjs</code>
   <p>Each player can connect a different Solana wallet. Choose the same network before finding a race. Invite links work on computers running the join file.</p>
   <a href="/MegaRace-Join.cjs" download>Download join file</a>
 </details>}<div className="section-title"><h2>Race modes</h2><hr/></div>
 {network==='mainnet'&&(enabled.demo?
   <MainnetStatus api={api} disabled={pending||!ready} onDemo={()=>switchNetwork('demo')}/>:
   <MainnetChoices available={enabled.devnet===true} testing={previewing} disabled={pending}
     onChange={value=>{setPreview(value);setChosen('');setError('')}}/>)}
 {demo&&<p className="network-note">Local demo · Practice deposits, payouts and refunds with credits. No wallet or SOL required.</p>}
 {devnet&&<p className="network-note">Solana Devnet · Each driver deposits the same amount · Winner receives 1.6× their deposit · No cash value</p>}
 <div className={testing?'grid test-grid':'grid'}>{Object.entries(modes).map(([id,m])=>
 <article className={'card '+id+(testing&&chosen===id?' chosen':'')} key={id}><div className="card-top"><span className="icon"><Icon name={m.icon} size={26}/></span><small>{m.tag}</small></div><h3>{m.name}</h3><p>{m.copy}</p>
 {demo&&id==='friend'&&<label className="stake-field">Demo credits per driver
   <input type="number" min="5" max="10000" step="5" value={demoFriend} onChange={e=>setDemoFriend(e.target.value)}/>
 </label>}
 {demo&&id==='random'&&<label className="stake-field">Match credits
   <select value={demoTier} onChange={e=>setDemoTier(e.target.value)}>
     {[10,20,30,50,100,500,1000,5000,10000].map(n=><option key={n} value={n}>{n} credits</option>)}
   </select>
 </label>}
 {testing&&id!=='solo'?
   <TestControls mode={id} amount={id==='friend'?friendAmount:tier}
     change={value=>{if(id==='friend')setFriendAmount(value);else setTier(value);setChosen(id);setError('')}}
     preview={previewing} chosen={chosen===id} disabled={pending||maintenance||!enabled.devnet}
     onSwitch={mode=>switchNetwork('devnet',mode)} onEnter={enter}/>:
   <button disabled={pending||maintenance} onClick={()=>enter(id)}>{id==='solo'?m.action:
     demo?(id==='friend'?'Create demo invite':'Find demo race'):id==='friend'?'Create free invite':'Find free race'}</button>}
 </article>)}</div><div className="section-title"><h2>Driver stats</h2><hr/></div><div className="metrics">{[['gauge','Best speed',rows.length?Math.max(...rows.map(r=>r.wpm)):'—','WPM'],['radar','Best accuracy',rows.length?Math.max(...rows.map(r=>r.accuracy)).toFixed(1):'—','%'],['flag','Races recorded',rows.length,'']].map(([icon,label,value,unit])=><div key={label}><Icon name={icon}/><span>{label}<strong>{value} <small>{unit}</small></strong></span></div>)}</div></>:
 <section className="racepage"><div className="section-title"><span className={'icon '+race.mode}><Icon name={modes[race.mode].icon}/></span><h2>{modes[race.mode].name}</h2><hr/><button disabled={pending} onClick={()=>['done','closed','waiting'].includes(race.phase)?leave():setModal('leave')}>{['done','closed'].includes(race.phase)?'Back to arena':race.phase==='waiting'?'Cancel':'Leave'}</button></div>
 <div className="panel"><div className="kicker"><span className="checks"/> NEON CITY CIRCUIT</div><h2 aria-live="polite">{race.phase==='funding'?(race.demo?'Confirm demo credits':'Confirm your test deposit'):race.phase==='waiting'?(race.mode==='friend'?'Invite your opponent':'Finding an opponent…'):['closed','done'].includes(race.phase)?result:remaining?'Starting in '+remaining:me?.finish?'Waiting for your opponent':'Race in progress'}</h2>
 {race.demo&&<DemoPanel key={race.id} race={race} api={api} serverTime={tick+offset.current}/>}
 {race.payment?.rpcNotice&&<p role="status">Devnet is taking longer than usual. We’ll check the saved transaction again.</p>}{race.payment&&<p className="network-note">Solana Devnet only · No cash value. Each driver deposits {sol(race.payment.stake)} test SOL. The winner receives {sol(race.payment.prize)} of the {sol(2*race.payment.stake)} test SOL pool. View settlement receipts in Race history.</p>}
 {race.payment&&['done','closed'].includes(race.phase)&&<Receipts payment={activity.find(a=>a.id===race.id&&a.phase===race.phase)||race.payment}/>}
 {race.phase==='funding'?race.demo?null:<Funding key={race.id} race={race} wallet={wallet} api={api} sync={sync} serverTime={tick+offset.current}/>: race.phase==='waiting'?<><p>{race.demo?(race.mode==='friend'?'Open this invite in another browser profile. Both drivers confirm demo credits before the countdown.':'Waiting for a driver who chose the same demo credits.'):race.mode==='friend'?(race.payment?'Share the devnet invite link. Both drivers confirm deposits after joining.':'Share the free invite link. The countdown starts when your friend joins.'):race.payment?'Both drivers can sign once you’re matched.':'The countdown will start when a second driver joins the queue.'}</p>{race.mode==='friend'&&<div className="share"><input aria-label="Friend invite link" readOnly value={link} onFocus={e=>e.target.select()}/><button onClick={()=>navigator.clipboard.writeText(link).then(()=>setCopied(true)).catch(()=>setError('Select the invite link and copy it.'))}>{copied?'Copied':'Copy link'}</button></div>}</>:
 race.phase!=='closed'&&<><div className="lanes">{(race.mode==='solo'?['You']:['You','Opponent']).map((name,i)=><div className="lane" key={name}><small>{name}</small><div><b style={{width:(100*Math.min(1,(i?opponent?.progress||0:local.progress)/(race.passage.length||1)))+'%'}}/></div><span>⚑</span></div>)}</div>
 {race.phase!=='done'&&<><div className="passage" aria-label={'Passage: '+race.passage}>{Array.from(race.passage,(c,i)=><span key={i} className={i<local.text.length?(local.text[i]===c?'good':'bad'):i===local.text.length?'caret':''}>{c}</span>)}</div><input ref={box} className="typing" aria-label="Type the passage" value={local.text} onChange={change} disabled={!active} spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off" onBeforeInput={e=>{if(e.nativeEvent?.inputType==='insertFromPaste'||e.nativeEvent?.inputType==='insertFromDrop')e.preventDefault()}} onPaste={e=>e.preventDefault()} onDrop={e=>e.preventDefault()} placeholder={remaining?'Wait for green…':'Start typing the passage…'}/></>}
 <div className="readouts"><div><small>Accuracy</small><b>{(me?.finish?me.accuracy:local.accuracy).toFixed(1)}%</b></div><div><small>Speed</small><b>{speed(local.progress,me?.finish||Math.max(0,tick+offset.current-race.start))} WPM</b></div><div><small>To qualify</small><b>95%</b></div></div></>}</div></section>}
 </main><footer className="wrap"><span className="checks"/> MegaRace <span>Typing circuit</span></footer>
 {modal&&<Modal wide={modal==='profile'&&!!wallet} title={{profile:wallet?'Your wallet':'Connect wallet',join:'Friend duel',leave:'Leave this race?'}[modal]} onClose={()=>{setModal('');setError('')}}>{modal==='profile'?
   <WalletDashboard wallet={wallet} enabled={enabled} network={network} balances={balances} refresh={refreshWallet} authenticate={authenticate} disconnect={()=>logout()} pending={pending||!ready}/>:
   modal==='join'?<FriendInvite id={new URLSearchParams(location.search).get('join')}
     api={api} wallet={wallet} network={network} enabled={enabled} disabled={pending||maintenance}
     connect={()=>{setError('');setModal('profile')}} onSwitch={switchNetwork} onJoin={room=>enter('friend',room)}/>:<><p>Leaving cancels the current race for both drivers.</p><button disabled={pending} onClick={leave}>Leave race</button> <button className="primary" onClick={()=>setModal('')}>Keep racing</button></>}{error&&<p className="error" role="alert">{error}</p>}</Modal>}</>
}
createRoot(document.getElementById('root')).render(<App/>);
