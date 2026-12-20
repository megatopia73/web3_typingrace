import {stakeFor} from './stakes.mjs';

export function confirmSwitch(result,target,{wallet}){
  if((result.wallet||'')!==wallet)
    throw Error('Wallet changed. Check the signed-in account and try again.');
  if(result.network!==target||result.enabled?.[target]!==true)
    throw Error('Network switch was not confirmed. Check your network and try again.');
}

// Room creation is a separate action from selecting a network. Never translate
// a pending test selection into a free multiplayer request.
export function raceRequest({mode,network,invite,preview,amount,credits}){
  if(invite){
    if(invite.network!==network)throw Error('Select the network shown on this invite.');
    return ['races/'+encodeURIComponent(invite.id)+'/join',{network}];
  }
  const body={network,mode};
  if(mode!=='solo'){
    if(preview)throw Error('Switch to Devnet to continue.');
    if(network==='devnet'){
      body.mode='dev-'+mode;
      stakeFor(body.mode,amount);
      body.amount=amount;
    }
    if(network==='demo')body.credits=Number(credits);
  }
  return ['races',body];
}
