import React,{useEffect,useState} from 'react';
import {sol,split,stakeFor,tiers} from './stakes.mjs';
import {networkNames} from './wallet.mjs';

export function MainnetChoices({available,testing,disabled,onChange}){
  return <section className="race-options" aria-label="Multiplayer settings">
    <span className="race-network">Mainnet wallet · Read-only</span>
    {available?<div className="race-options-row">
      <div className="race-toggle" role="group" aria-label="Multiplayer race type">
        <button disabled={disabled} aria-pressed={!testing} onClick={()=>onChange(false)}>Free race</button>
        <button disabled={disabled} aria-pressed={testing} onClick={()=>onChange(true)}>Test SOL race · Devnet</button>
      </div>
      <p>{testing?'Choose an amount below, then switch to Devnet. ':'Free races use no SOL. '}Devnet SOL has no cash value.</p>
    </div>:<>
      <p>This server only offers free races. Devnet test SOL is unavailable.</p>
      {testing&&<button disabled={disabled} onClick={()=>onChange(false)}>Free race</button>}
    </>}
  </section>;
}

function Breakdown({stake}){
  const {prize}=split(stake);
  return <dl className="stake-preview" aria-label="Test SOL breakdown">
    {[['Each driver',stake],['Total',2*stake],['Winner',prize]].map(([label,value])=>
      <div key={label}><dt>{label}</dt><dd>{sol(value)} test SOL</dd></div>)}
  </dl>;
}

export function TestControls({mode,amount,change,preview,chosen,disabled,onSwitch,onEnter}){
  const friend=mode==='friend';
  let stake,error;
  try{stake=stakeFor('dev-'+mode,amount)}catch(e){error=e.message}
  return <>
    <label className="stake-field">{friend?'Invite amount':'Match tier'} · test SOL
      {friend?<input inputMode="decimal" autoComplete="off" value={amount} disabled={disabled}
        aria-invalid={!!error} aria-describedby="friend-minimum" onChange={e=>change(e.target.value)}/>:
        <select value={amount} disabled={disabled} onChange={e=>change(e.target.value)}>
          {tiers.map(t=><option key={t} value={t}>{t} test SOL</option>)}
        </select>}
    </label>
    <span className="stake-hint" id={friend?'friend-minimum':undefined}>
      {friend?'Minimum 0.001 · Up to 9 decimal places':'Matched with the same deposit'}
    </span>
    <div aria-live="polite" aria-atomic="true">
      {error?<div className="error">{error}</div>:<Breakdown stake={stake}/>}
    </div>
    {!preview&&chosen&&!error&&<span className="stake-ready" role="status">Selected · {amount} test SOL per driver</span>}
    <button disabled={disabled||!!error} onClick={e=>{
      // A fast second click on the switch must not also create the room.
      if(e.detail>1||error)return;
      if(preview)onSwitch(mode);
      else onEnter(mode);
    }}>{preview?'Switch to Devnet to continue':friend?'Create Devnet invite':'Find Devnet race'}</button>
  </>;
}

// The invite URL is a room locator. Only the server supplies its network and deposit.
export function FriendInvite({id,api,network,enabled,wallet,disabled,connect,onSwitch,onJoin}){
  const [room,setRoom]=useState(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    setRoom(null);setError('');
    api('races?invite='+encodeURIComponent(id)).then(data=>{
      if(active)setRoom(data);
    }).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[id,attempt,api]);
  if(error)return <><p role="alert">{error}</p><button onClick={()=>setAttempt(n=>n+1)}>Check invite again</button></>;
  if(!room||room.id!==id)return <p role="status">Checking invite…</p>;
  if(!enabled[room.network])return <p role="alert">This server does not offer {networkNames[room.network]}. Ask the host for a new invite.</p>;
  return <>
    <p>Join your friend on the grid. First correct finish with at least 95% accuracy wins.</p>
    {room.network==='devnet'?<>
      <p className="network-note">Solana Devnet · Test SOL has no cash value.</p>
      <Breakdown stake={room.stake}/>
    </>:<p className="network-note">{networkNames[room.network]} · {room.network==='demo'?'Demo credits only':'Free race'}</p>}
    {network!==room.network?
      <button className="primary" disabled={disabled} onClick={e=>{if(e.detail<=1)onSwitch(room.network)}}>
        Switch to {room.network==='devnet'?'Devnet':networkNames[room.network]} to continue
      </button>:<>
        {!wallet&&network!=='demo'&&<button className="invite-login" disabled={disabled} onClick={connect}>Connect wallet</button>}
        <button className="primary" disabled={disabled} onClick={e=>{if(e.detail<=1)onJoin(room)}}>Join race</button>
      </>}
  </>;
}
