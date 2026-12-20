import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {walletClient,WalletNotice} from './phantom.mjs';
import {formatBalance,explorer} from '../wallet.mjs';

class ApiError extends Error {}
const names={sender:'Sender',site:'MegaRace Site Test'};
const sol=n=>formatBalance(n)+' SOL';
const lamports=n=>n.toLocaleString('en-US')+' lamports';
function Copy({value,title='Copy'}){
  const [label,setLabel]=useState('');
  return <button className="copy" onClick={async()=>{
    try{await navigator.clipboard.writeText(value);setLabel('Copied')}
    catch{setLabel('Select text to copy')}
    setTimeout(()=>setLabel(''),2000);
  }}>{label||title}</button>;
}
function Guide({reload,disabled}){
  const cmd='npm run mainnet:wallet-setup';
  return <section className="box guide">
    <div className="eyebrow">Getting started</div>
    <h2>Pair your Phantom accounts</h2>
    <ol>
      <li><strong>Choose two accounts you own</strong><p>In Phantom, select a low-balance Sender and a different MegaRace Site Test account. Both need SOL for network fees and rent.</p></li>
      <li><strong>Save their public addresses</strong><p>Open another Terminal tab in the MegaRace folder. Run this command and paste only the two Solana receive addresses.</p>
        <div className="copyline"><code>{cmd}</code><Copy value={cmd}/></div></li>
      <li><strong>Come back here</strong><p>Load the saved pair and prove ownership of each account with a separate sign-in message.</p></li>
    </ol>
    <button className="primary" disabled={disabled} onClick={reload}>Load saved accounts</button>
  </section>;
}
function Receipt({attempt:a}){
  return <div className="receipt">
    <div><strong>{a.leg==='return'?'Return':'Outbound'}</strong>
      <span className={a.status==='finalized'?'lime':''}>{a.status}</span>
      {a.fee!=null&&<small>Fee {lamports(a.fee)} · Slot {a.slot}</small>}</div>
    {a.signature&&<a target="_blank" rel="noreferrer" href={explorer('mainnet','tx',a.signature)}>Explorer ↗</a>}
  </div>;
}
function Review({p,send,disabled}){
  const [ack,setAck]=useState(false),[time,setTime]=useState(Date.now());
  useEffect(()=>{const t=setInterval(()=>setTime(Date.now()),500);return ()=>clearInterval(t)},[]);
  const remaining=Math.max(0,Math.ceil((p.expires-time)/1000));
  return <div className="review">
    <h3>Simulation passed · Mainnet</h3>
    <p>Fee payer and sender</p><code>{p.from}</code>
    <p>Recipient</p><code>{p.to}</code>
    <dl>
      <dt>Principal</dt><dd>{sol(p.amount)}</dd>
      <dt>Estimated fee</dt><dd>{lamports(p.fee)}</dd>
      <dt>Maximum fee</dt><dd>{lamports(p.cap)}</dd>
      <dt>Sender after debit</dt><dd>{sol(p.balances.from)} → {sol(p.balances.from-p.amount-p.fee)}</dd>
      <dt>Recipient after credit</dt><dd>{sol(p.balances.to)} → {sol(p.balances.to+p.amount)}</dd>
    </dl>
    {remaining>0?<><label className="check"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>
      I checked both addresses. This transfers real SOL. Even a failed on-chain transaction can cost a fee.</label>
      <button className="live" disabled={!ack||disabled} onClick={send}>
        {p.leg==='return'?'Return test amount':'Send real SOL to my site test wallet'}</button>
      <p>Open Phantom within {remaining}s or simulate again.</p></>:<p>Preview expired. Run another simulation.</p>}
  </div>;
}

function App(){
  const [data,setData]=useState(),[net,setNet]=useState(),[account,setAccount]=useState('');
  const [amount,setAmount]=useState('100000'),[draft,setDraft]=useState(),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const csrf=useRef(),locked=useRef(false),wallet=useRef(),revision=useRef(0);
  const test=data?.test,active=test&&test.phase!=='done',history=test?.history||[];
  const last=history.at(-1),waiting=['pending','signing'].includes(last?.status);
  const payer=test?.phase==='return'?'site':'sender';
  const verified=data?.verified.sender&&data?.verified.site;
  async function api(action,body){
    const headers={'x-megarace':'owner'};
    if(body)Object.assign(headers,{'content-type':'application/json','x-csrf':csrf.current});
    const r=await fetch('/owner/'+action,{method:body?'POST':'GET',headers,
      body:body?JSON.stringify(body):undefined,cache:'no-store',redirect:'error'});
    const value=await r.json();
    if(!r.ok)throw new ApiError(value.error);
    return value;
  }
  async function network(){
    try{setNet(await api('network'))}catch{setNet({verified:false})}
  }
  async function load(){
    const result=await api('session');
    csrf.current=result.csrf;
    setData(result);
    await network();
  }
  async function run(label,fn){
    if(locked.current)return;
    locked.current=true;setBusy(label);setError('');
    try{await fn()}
    catch(e){
      setDraft(null);
      setError(e instanceof ApiError||e instanceof WalletNotice?e.message:
        e?.code===4001||/reject|declin|cancel/i.test(e?.message)?'Phantom approval declined. Check status before retrying.':
        'Request interrupted. Check the wallet and refresh status before taking another action.');
      if(csrf.current)try{setData(await api('state'))}catch{}
    }finally{locked.current=false;setBusy('')}
  }
  useEffect(()=>{
    wallet.current=walletClient(address=>{
      revision.current++;
      setAccount(address);setDraft(null);
      if(csrf.current)api('invalidate',{}).catch(()=>{});
    });
    run('Loading local settings…',load);
    return ()=>wallet.current.dispose();
  },[]);
  useEffect(()=>{
    if(!waiting)return;
    let running=false,alive=true;
    const tick=async()=>{
      if(locked.current||running)return;
      running=true;
      try{
        const state=await api('state');
        if(alive&&!locked.current){
          setData(state);
          if(state.test?.history.at(-1)?.status!==last.status)network();
        }
      }catch{if(alive)setError('Cannot read status. Reconnect and refresh before retrying.')}
      finally{running=false}
    };
    const timer=setInterval(tick,3000);
    return ()=>{alive=false;clearInterval(timer)};
  },[waiting,last?.id,last?.status]);
  const refresh=()=>run('Checking Mainnet…',async()=>{setDraft(null);await load()});
  const prove=role=>run('Check the ownership message in Phantom…',async()=>{
    const args={test:test.id,role};
    const {message}=await api('challenge',args);
    const signature=await wallet.current.proof(data.wallets[role],message);
    setData(await api('prove',{...args,signature}));
  });
  const preview=()=>run('Simulating on Mainnet…',async()=>{
    setDraft(null);
    const before=revision.current;
    const plan=await api('preview',{test:test.id});
    if(before===revision.current)setDraft(plan);
  });
  const send=()=>run('Waiting for Phantom approval…',async()=>{
    setDraft(null);
    const base={test:test.id,id:draft.id};
    const wire=await wallet.current.approve(draft.from,()=>api('arm',{...base,account}));
    setBusy('Submitting to Mainnet…');
    setData(await api('submit',{...base,wire}));
  });
  const off=!!busy;
  return <>
    <header className="top"><div className="transferwrap mast">
      <a className="brand" href="/"><span className="brandmark">ϟ</span>Mega<span>Race</span></a>
      <span className="chip">● Solana Mainnet · Real SOL</span>
    </div></header>
    <main className="transferwrap">
      <div className="eyebrow"><span className="checks"/> Local wallet test</div>
      <h1>Transfer <em>check</em></h1>
      <p className="subtitle">Send a small amount between your own wallets and return it manually. Each direction has a separate fee.</p>
      <div className="bar"><span className={net?.verified?'lime':'warn'}>
        {net===undefined?'Checking network…':net.verified?'● Mainnet verified':'Mainnet RPC unavailable'}</span>
        <button onClick={refresh} disabled={off}>Refresh status</button></div>
      {error&&<div role="alert" className="notice">{error}</div>}
      {busy&&<div role="status" className="work">{busy}</div>}
      {data&&<div className="columns">
        {!data.wallets?<Guide reload={refresh} disabled={off}/>:<section className="box">
          <div className="eyebrow">01 / Ownership</div><h2>Your two wallets</h2>
          {Object.entries(names).map(([role,name])=>{
            const address=data.wallets[role],selected=account===address;
            return <div className={'address '+(selected?'selected':'')} key={role}>
              <strong>{name}</strong> {selected&&<span className="lime">Selected</span>}
              <div className="copyline"><code>{address}</code><Copy value={address}/></div>
              <p>{net?.balances?sol(net.balances[role]):'Balance unavailable'} · <a href={explorer('mainnet','address',address)} target="_blank" rel="noreferrer">Explorer ↗</a></p>
              {active&&(data.verified[role]?<small className="lime">✓ Ownership verified</small>:
                <button disabled={off||!selected||waiting} onClick={()=>prove(role)}>Verify {name}</button>)}
            </div>;
          })}
          {account&&<p>Connected account <code>{account}</code></p>}
          <button disabled={off||waiting} onClick={()=>run('Connecting to Phantom…',()=>wallet.current.connect())}>
            {account?'Reconnect selected account':'Connect Phantom'}</button>
          <p>Use Phantom’s account menu to switch. Verify both accounts for this test, then select the fee payer.</p>
        </section>}
        <section className="box summary">
          <div className="eyebrow">{data.wallets?'02 / Transfer':'Test overview'}</div>
          <h2>{test?.phase==='done'?'Round trip complete':test?.phase==='return'?'Return principal':'Outbound transfer'}</h2>
          {!active&&data.wallets?<><label htmlFor="amount">Principal in lamports</label>
            <input id="amount" type="number" min="1" max={data.limit} step="1" value={amount} onChange={e=>setAmount(e.target.value)}/></>:null}
          <div className="value">{sol(active?test.amount:Number.isSafeInteger(Number(amount))&&Number(amount)>0&&Number(amount)<=data.limit?Number(amount):0)}</div>
          <p>Maximum 100,000 lamports · Fee cap {lamports(data.cap)} per transfer</p>
          {!data.wallets&&<div className="route"><b>Sender</b><span>↓ Approve outbound in Phantom</span><b>MegaRace Site Test</b><span>↑ Approve return separately</span></div>}
          {!active&&data.wallets&&<button className="primary" disabled={off||!net?.verified} onClick={()=>run('Starting a dry run…',async()=>{
            setData(await api('open',{amount:Number(amount),previous:data.previous}));setDraft(null);
          })}>{test?'Start another dry run':'Start dry run'}</button>}
          {active&&!waiting&&<>
            {test.phase==='return'&&<p className="lime">Outbound finalized. The principal was sent to MegaRace Site Test. Only a manual return remains.</p>}
            {last?.status==='failed'&&<p className="warn">Transfer failed on-chain. Only the network fee was spent.</p>}
            {last?.status==='expired'&&<p>Previous attempt expired. You may simulate again.</p>}
            <p>{!verified?'Verify both accounts with message signatures.':'Select '+names[payer]+' to simulate this transfer.'}</p>
            <button className="primary" onClick={preview} disabled={off||!net?.verified||!verified||account!==data.wallets[payer]}>Simulate transfer</button>
            {draft&&draft.test===test.id&&draft.leg===test.phase&&<Review key={draft.id} p={draft} send={send} disabled={off||account!==draft.from}/>}
          </>}
          {waiting&&<p className="work">{last.status==='pending'?'Checking finalization. Never resend while status is uncertain.':'Waiting for a signature or confirmed expiry. After rejection, allow around 90 seconds for the network check.'}</p>}
          {data.notice&&<p role="status">{data.notice}</p>}
          {history.length>0&&<div className="history"><h3>Test receipts</h3>{history.map(a=><Receipt key={a.id} attempt={a}/>)}</div>}
          <p className="footnote">Simulation moves no SOL. Actual transfers require Phantom approval. Keep this separate from Devnet and demo credits. Never enter a recovery phrase.</p>
        </section>
      </div>}
    </main>
  </>;
}
createRoot(document.getElementById('root')).render(<App/>);
