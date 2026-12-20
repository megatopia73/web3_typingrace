import React,{useState,useEffect} from 'react';

export function MainnetStatus({api,onDemo,disabled}){
  const [check,setCheck]=useState(null);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let active=true;
    api('health/rpc').then(({mainnet})=>{
      if(active)setCheck(mainnet?.verified&&mainnet.health==='ok'?mainnet:false);
    }).catch(()=>{if(active)setCheck(false)});
    return ()=>{active=false};
  },[revision]);
  return <div className="local-status mainnet-note">
    <div role="status">
      <strong>{check===null?'Checking Solana Mainnet…':check?'Mainnet verified':'Mainnet RPC unavailable'}</strong>
      {check&&<span>Finalized slot {check.slot.toLocaleString()} · Checked {new Date(check.checkedAt).toLocaleTimeString()}</span>}
      <span>Mainnet wallet · Read-only</span>
      <span>This server only offers free races. Devnet test SOL is unavailable.</span>
    </div>
    <div>
      <button disabled={check===null} onClick={()=>{setCheck(null);setRevision(n=>n+1)}}>Check again</button>
      <button disabled={disabled} onClick={onDemo}>Try demo credits</button>
    </div>
  </div>;
}

export function DemoPanel({race,api,serverTime}){
  const [sending,setSending]=useState(false);
  const [error,setError]=useState('');
  const {demo:d,role,id,phase}=race;
  const left=Math.max(0,Math.ceil((d.deadline-serverTime)/1000));
  const own=d.confirmed[role],other=role==='host'?'guest':'host';
  async function confirm(){
    if(sending||own)return;
    setSending(true);setError('');
    try{
      // Regular room polling also picks up the other player's confirmation.
      await api('races/'+id+'/confirm-demo',{network:'demo'});
    }catch(e){setError(e.message)}
    finally{setSending(false)}
  }
  if(d.resolution)return <div className="network-note" role="status">
    <strong>Demo {d.resolution} · No SOL moved</strong>
    <div>You received {d.returned[role]} credits · Opponent received {d.returned[other]} credits</div>
  </div>;
  return <div className="funding">
    <div className="network-note">
      Demo only · {d.credits} credits per driver · Total {2*d.credits} · Winner {d.prize}
    </div>
    {phase==='funding'&&<>
      <div className="funding-clock">Confirm within
        <strong>{Math.floor(left/60)}:{String(left%60).padStart(2,'0')}</strong>
      </div>
      <div className="funding-players">
        {[[role,'You'],[other,'Opponent']].map(([seat,name])=>
          <div key={seat}><span>{name}</span>
            <strong className={d.confirmed[seat]?'finalized':'pending'}>{d.confirmed[seat]?'Confirmed':'Waiting'}</strong>
          </div>)}
      </div>
      <p>Credits exist only in this room. Cancelling returns confirmed demo credits.</p>
      <button className="primary" disabled={sending||own||!left} onClick={confirm}>
        {own?'Waiting for opponent…':sending?'Confirming…':'Confirm '+d.credits+' demo credits'}
      </button>
      {error&&<p role="alert" className="error">{error}</p>}
    </>}
  </div>;
}
