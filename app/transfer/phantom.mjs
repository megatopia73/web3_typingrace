import {getWallets} from '@wallet-standard/app';

const registry=getWallets();
const chain='solana:mainnet';
const encode=b=>btoa(String.fromCharCode(...b));
const equal=(a,b)=>a?.length===b.length&&b.every((x,i)=>x===a[i]);
export class WalletNotice extends Error {}
function check(ok,why){if(!ok)throw new WalletNotice(why)}
export function walletClient(onChange,source=registry){
  let wallet,revision=0,unsubscribe;
  const selected=()=>wallet?.accounts?.[0];
  function changed(){
    revision++;
    onChange(selected()?.address||'');
  }
  function current(expected,version){
    const account=selected();
    check(account&&account.address===expected&&version===revision,'Account changed. Select the correct Phantom wallet and preview again.');
    check(account.chains?.includes(chain)&&account.features?.includes('solana:signMessage')&&
      account.features.includes('solana:signTransaction'),'Select Solana Mainnet and a Phantom account that supports signing.');
    return account;
  }
  async function connect(){
    const candidate=source.get().find(w=>w.name==='Phantom'&&w.features['standard:connect']?.connect&&
      w.features['solana:signMessage']?.signMessage&&w.features['solana:signTransaction']?.signTransaction&&
      w.features['standard:events']?.on);
    check(candidate,'Open this page in Chrome with the Phantom extension enabled, then connect.');
    await candidate.features['standard:connect'].connect();
    unsubscribe?.();
    wallet=candidate;
    unsubscribe=wallet.features['standard:events'].on('change',event=>{
      if(event.accounts||event.chains||event.features)changed();
    });
    changed();
    current(selected()?.address,revision);
  }
  async function proof(expected,message){
    const version=revision,account=current(expected,version);
    const bytes=new TextEncoder().encode(message);
    const [signed]=await wallet.features['solana:signMessage'].signMessage({account,message:bytes.slice()});
    current(expected,version);
    check(signed?.signature?.length===64&&equal(signed.signedMessage,bytes),'Phantom changed the verification message. Try again.');
    return encode(signed.signature);
  }
  async function approve(expected,requestUnsigned){
    const version=revision;
    current(expected,version);
    const sign=wallet.features['solana:signTransaction'];
    check(!sign.supportedTransactionVersions||sign.supportedTransactionVersions.includes('legacy'),
      'This account cannot sign the requested legacy transaction.');
    const {unsigned}=await requestUnsigned();
    const account=current(expected,version);
    const bytes=Uint8Array.from(atob(unsigned),c=>c.charCodeAt(0));
    const [out]=await sign.signTransaction({account,chain,transaction:bytes.slice()});
    current(expected,version);
    const result=out?.signedTransaction;
    check(result?.[0]===1&&equal(result?.slice(65),bytes.slice(65)),
      'Phantom changed the transaction. Nothing was sent. Check your wallet fee settings.');
    return encode(result);
  }
  return {connect,proof,approve,dispose:()=>unsubscribe?.()};
}
