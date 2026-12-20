import React,{useEffect,useState} from 'react';
import {explorer,formatBalance,networkNames,onWalletListChange,providerLabel,walletOptions} from './wallet.mjs';

export function NetworkSelector({network,enabled,disabled,onChange}){
  return <label className={'network-select '+network}>
    <select aria-label="Race network" value={network} disabled={disabled} onChange={e=>onChange(e.target.value)}>
      {Object.keys(networkNames).filter(name=>enabled[name]||name===network).map(name=>
        <option key={name} value={name}>{networkNames[name]}</option>)}
    </select>
  </label>;
}

const short=key=>key.slice(0,6)+'…'+key.slice(-5);
const date=time=>new Date(time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});

function Balance({cluster,selected,state,onSelect}){
  const data=state?.data;
  return <button className={'balance '+cluster} aria-pressed={selected} onClick={onSelect}>
    <span>{networkNames[cluster]}</span>
    {data?<><strong>{formatBalance(data.lamports)} {cluster==='devnet'?'test SOL':'SOL'}</strong>
      <time>Updated {new Date(data.updatedAt).toLocaleTimeString()}</time></>:
      state?.error?<span className="offline">RPC unavailable</span>:
      <span className="skeleton" aria-label="Loading balance"/>}
  </button>;
}

export function WalletDashboard({wallet,network,enabled,balances,refresh,authenticate,disconnect,pending}){
  const [copied,setCopied]=useState('');
  const [selected,setSelected]=useState(network==='free'?(enabled.mainnet?'mainnet':'devnet'):network);
  const [options,setOptions]=useState(()=>walletOptions(network));
  useEffect(()=>{
    const update=()=>setOptions(walletOptions(network));
    update();
    return onWalletListChange(update);
  },[network]);
  if(!wallet)return <>
    <p>Choose your Solana wallet and sign a one-time login message. No deposit or pre-registration required.</p>
    {network==='mainnet'&&<p className="mainnet-note">Mainnet wallet · Read-only. {enabled.devnet?'Mainnet races are free. Test SOL races run on Devnet.':'This server only offers free races.'}</p>}
    {options.length?<div className="wallet-options">{options.map((option,i)=>
      <button key={option.name+i} className="primary" disabled={pending} onClick={()=>authenticate(option)}>
        {pending?'Waiting for wallet…':'Sign in with '+option.name}
      </button>)}</div>:<>
      <p role="status">No compatible Solana wallet detected. Enable a wallet with message signing, such as Phantom or Solflare, in this browser.</p>
      <button onClick={()=>setOptions(walletOptions(network))}>Check again</button>
    </>}
  </>;
  const clusters=['mainnet','devnet'].filter(name=>enabled[name]);
  const current=balances[selected];
  async function copy(){
    try{await navigator.clipboard.writeText(wallet);setCopied('Copied')}
    catch{setCopied('Select the address to copy')}
  }
  return <div className="wallet-body">
    <div className="wallet-row"><span className="connected">Connected · {providerLabel(wallet)}</span><span>{networkNames[network]}</span></div>
    <div className="wallet-address"><code>{wallet}</code><button onClick={copy}>{copied||'Copy'}</button></div>
    {clusters.length>0&&<>
      <div className="balances">
        {clusters.map(cluster=><Balance key={cluster} cluster={cluster} selected={selected}
          state={balances[cluster]} onSelect={()=>setSelected(cluster)}/>)}
      </div>
      <div className="wallet-row"><h3>Recent activity</h3><button onClick={refresh} disabled={clusters.some(c=>balances[c]?.loading)}>Refresh</button></div>
      <a target="_blank" rel="noreferrer" href={explorer(selected,'address',wallet)}>{networkNames[selected]} · {short(wallet)} ↗</a>
      <div className="wallet-history" aria-live="polite">
        {current?.error?<p role="alert">Couldn’t load {networkNames[selected]}. <button onClick={refresh}>Retry</button></p>:
          !current?.data?<p>Checking finalized transactions…</p>:
          !current.data.history.length?<p>No finalized transactions on this network.</p>:
          current.data.history.map(item=><a key={item.signature} target="_blank" rel="noreferrer"
            href={explorer(selected,'tx',item.signature)}>
            <code>{short(item.signature)} ↗</code>
            <span>{item.failed?'Failed':'Finalized'}</span>
            <time>{item.time?date(item.time):'Slot '+item.slot}</time>
          </a>)}
      </div>
    </>}
    <button className="disconnect" disabled={pending} onClick={disconnect}>Disconnect wallet</button>
  </div>;
}
