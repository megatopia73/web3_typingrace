import React,{useEffect,useRef,useState} from 'react';
import {signDeposit} from './devnet-wallet.mjs';
import {sol} from './stakes.mjs';

const states={
  awaiting:'Awaiting approval',draft:'Awaiting approval',pending:'Confirming on Devnet',
  finalized:'Confirmed',expired:'Transaction expired',failed:'Transfer failed'
};
const receipt=signature=>'https://explorer.solana.com/tx/'+encodeURIComponent(signature)+'?cluster=devnet';

export function Receipts({payment}){
  const {depositSignature,receipt:signature,resolution,settlement,own}=payment;
  const label=resolution==='refund'?'Refund':'Payout';
  return <div className="receipts">
    {depositSignature&&<a href={receipt(depositSignature)} target="_blank" rel="noreferrer">Deposit receipt ↗</a>}
    {resolution&&(own==='finalized'||resolution==='payout')&&
      <span>{label} {settlement==='finalized'?'completed':'pending'}</span>}
    {signature&&<a href={receipt(signature)} target="_blank" rel="noreferrer">{label} receipt ↗</a>}
  </div>;
}

export function Funding({race,wallet,api,sync,serverTime}){
  const {id,role,payment}=race;
  const {own,stake,deadline}=payment;
  const opponent=payment.deposits[role==='host'?'guest':'host']||'awaiting';
  const seconds=Math.max(0,Math.ceil((deadline-serverTime)/1000));
  const timer=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  const confirmed=own==='finalized';
  const locked=confirmed||own==='pending'||seconds===0;
  const [stage,setStage]=useState('');
  const [notice,setNotice]=useState('');
  const [accepted,setAccepted]=useState('');
  const [retryWire,setRetryWire]=useState(false);
  const [processing,setProcessing]=useState(false);
  const preparing=useRef(null),signed=useRef(null),busy=useRef(false),mounted=useRef(false);
  const standard=useRef(false),clock=useRef(0);
  clock.current=deadline-serverTime+Date.now();

  function prepare(){
    const started=performance.now();
    const request=api('devnet/'+id+'/prepare',{standard:standard.current}).then(draft=>{
      if(draft.trace)console.info('[devnet] draft ready ms',Math.round(performance.now()-started));
      return {...draft,received:performance.now()};
    });
    preparing.current=request;
    return request;
  }

  useEffect(()=>{
    mounted.current=true;
    // Prepare only unsigned bytes. Phantom is called exclusively from a click.
    if(['awaiting','draft'].includes(own)&&seconds>0){
      setStage('Preparing transaction…');
      prepare().then(draft=>{
        if(mounted.current&&!busy.current)setStage(draft.simulated?'Simulation passed. Ready to sign.':'Ready to sign.');
      }).catch(error=>{
        preparing.current=null;
        if(mounted.current&&!busy.current)setStage(error.status?error.message:'Could not prepare the deposit. Check your connection and retry.');
      });
    }
    return ()=>{mounted.current=false};
  },[id,wallet]);

  useEffect(()=>{
    if(own==='pending'||confirmed){
      signed.current=null;
      preparing.current=null;
      setRetryWire(false);
      setAccepted('');
      setNotice('');
      setStage('');
    }
    if(own==='expired'||own==='failed'){
      setAccepted('');
      setStage('');
      setNotice(states[own]+'. Click Sign for a new approval.');
    }
  },[own]);

  async function deposit(){
    if(busy.current||locked||accepted)return;
    busy.current=true;
    setProcessing(true);
    setNotice('');
    const start=performance.now();
    let trace=false;
    try{
      if(!signed.current){
        setStage('Preparing transaction…');
        let draft=await (preparing.current||prepare());
        if(!draft.durable&&draft.ageMs+performance.now()-draft.received>=5000)draft=await prepare();
        preparing.current=null;
        if(!mounted.current||Date.now()>=clock.current)return;
        trace=draft.trace;
        setStage('Waiting for your wallet…');
        const wire=await signDeposit(wallet,draft.unsigned,step=>{
          if(trace)console.info('[devnet] '+step+' ms since click',Math.round(performance.now()-start));
          if(step==='connect')setStage('Connecting to your wallet…');
          if(step==='requested')setStage('Waiting for wallet approval…');
        });
        if(!mounted.current||Date.now()>=clock.current)return;
        signed.current=wire;
      }
      setStage('Submitting transaction…');
      const result=await api('devnet/'+id+'/submit',{wire:signed.current});
      if(trace)console.info('[devnet] server accepted ms since click',Math.round(performance.now()-start));
      signed.current=null;
      setRetryWire(false);
      setAccepted(result.signature);
      setStage('');
      await sync();
    }catch(error){
      preparing.current=null;
      if(error.status&&error.status<500)signed.current=null;
      setRetryWire(!!signed.current);
      setStage('');
      if(error.code==='WALLET_PREPENDED_FEE'){
        standard.current=true;
        setNotice('Your wallet changed the fee order. Click Sign for a fresh standard transfer. Approve promptly.');
      }else if(signed.current){
        setNotice('Checking submission. Retry sends the same signed transfer.');
      }else{
        const interrupted=error.name==='TimeoutError'||error instanceof TypeError;
        setNotice(interrupted?'Could not reach the race server. Check your connection and retry.':error.message);
      }
      await sync();
    }finally{
      busy.current=false;
      setProcessing(false);
      setStage('');
    }
  }

  const waiting=own==='pending'||!!accepted;
  let status=notice||stage;
  if(waiting)status='Confirming on Devnet. You can refresh this page.';
  if(confirmed)status=opponent==='finalized'?'Both deposits confirmed. Race starting…':'Deposit confirmed. Waiting for your opponent.';
  if(!seconds)status='Funding window closed. Checking final receipts…';
  return <div className="funding">
    <div className="funding-clock"><span>Time to fund</span><strong>{timer}</strong></div>
    <div className="funding-players">
      {[[ 'You', accepted?'pending':own ],['Opponent',opponent]].map(([label,state])=>
        <div key={label}><span>{label}</span><strong className={state}>{states[state]}</strong></div>)}
    </div>
    <p role="status">{status}</p>
    {!confirmed&&!waiting&&<button className="primary" disabled={processing||locked} onClick={deposit}>
      {retryWire?'Resubmit signed':'Sign'} {sol(stake)} devnet SOL deposit
    </button>}
    <Receipts payment={{...payment,depositSignature:payment.depositSignature||accepted}}/>
    <small>Both deposits must finalize before the timer runs out. Cancelled rooms refund confirmed deposits. Each wallet pays its network fee.</small>
  </div>;
}
