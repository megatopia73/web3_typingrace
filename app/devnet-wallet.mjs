import {getWallets} from '@wallet-standard/app';
import {selectedWallet} from './wallet.mjs';

// Wallet Standard sign-only flow. The server broadcasts the verified bytes to devnet.
export async function signDeposit(address,unsigned,onStage=()=>{},providers=getWallets().get()){
  const wallet=selectedWallet(address,providers);
  if(!wallet?.features?.['solana:signTransaction']?.signTransaction)
    throw Error('Select a wallet that supports Solana Devnet transaction signing.');
  const feature=wallet.features['solana:signTransaction'];
  try{
    let account=wallet.accounts?.find(a=>a.address===address);
    if(!account){
      onStage('connect');
      const {accounts}=await wallet.features['standard:connect'].connect();
      account=accounts.find(a=>a.address===address);
    }
    if(!account||!account.chains.includes('solana:devnet'))
      throw new RangeError('Select the signed-in account and enable Solana Devnet in your wallet.');
    if((account.features&&!account.features.includes('solana:signTransaction'))||
       (feature.supportedTransactionVersions&&!feature.supportedTransactionVersions.includes('legacy')))
      throw new RangeError('This account cannot sign this transaction. Select a compatible Devnet account.');
    const tx=Uint8Array.from(atob(unsigned),c=>c.charCodeAt(0));
    onStage('requested');
    const [signed]=await feature.signTransaction({account,chain:'solana:devnet',transaction:tx});
    if(!signed?.signedTransaction?.length)throw Error();
    onStage('returned');
    return btoa(String.fromCharCode(...signed.signedTransaction));
  }catch(e){
    if(e?.code===4001||/reject|cancel|declin/i.test(e?.message))
      throw Error('Approval rejected. Click Sign when you’re ready.');
    if(e instanceof RangeError)throw e;
    throw Error('No signature received. Unlock the wallet and retry.');
  }
}
