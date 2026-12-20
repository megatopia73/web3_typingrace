import {ed25519} from '@noble/curves/ed25519.js';
import {address,getAddressEncoder,getBase58Decoder} from '@solana/kit';
import {getTransferSolInstruction} from '@solana-program/system';
import {getAddMemoInstruction} from '@solana-program/memo';
import {getSetComputeUnitLimitInstruction,getSetComputeUnitPriceInstruction} from '@solana-program/compute-budget';
import {appendTransactionMessageInstructions,blockhash,compileTransaction,createNoopSigner,
  createTransactionMessage,getTransactionEncoder,pipe,setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash} from '@solana/kit';

export const MAX_AMOUNT=100_000, MAX_FEE=10_000;
export const roles=['sender','site'];
export const label={sender:'Sender',site:'MegaRace Site Test'};
const excludedSponsor='EKJpBy9zYiVnGBKk3PL7MoTW3mUnpASQXHdmWeUFqye8';
export class UserError extends Error {
  constructor(message,status=409){super(message);this.status=status}
}
export function requireThat(condition,message,status){
  if(!condition)throw new UserError(message,status);
}
const publicBytes=key=>getAddressEncoder().encode(address(key));
export function validatePair(pair){
  requireThat(pair&&typeof pair==='object'&&!Array.isArray(pair)&&Object.keys(pair).length===2,
    'Enter exactly two public Solana addresses.',400);
  for(const role of roles){
    const key=pair[role];
    requireThat(key!==excludedSponsor,'The Devnet sponsor cannot be used.',400);
    let valid=false;
    try{
      if(typeof key==='string'&&key.length<=44){
        const point=ed25519.Point.fromBytes(publicBytes(key));
        valid=!point.isSmallOrder()&&point.isTorsionFree();
      }
    }catch{}
    requireThat(valid,'Check the public Solana address for '+label[role]+'.',400);
  }
  requireThat(pair.sender!==pair.site,'Choose two different accounts.',400);
  return Object.freeze({sender:pair.sender,site:pair.site});
}
export function amountOK(value){
  requireThat(Number.isSafeInteger(value)&&value>=1&&value<=MAX_AMOUNT,
    'Choose 1 to 100,000 whole lamports.',400);
}
export function verifyProof(key,message,signature){
  try{
    const sig=Buffer.from(signature,'base64');
    return sig.length===64&&sig.toString('base64')===signature&&
      ed25519.verify(sig,Buffer.from(message),publicBytes(key),{zip215:false});
  }catch{return false}
}

// A single deterministic legacy message. No server signing material. Explicit
// budget instructions make the zero priority fee part of the user's signature.
export function compileIntent(d){
  amountOK(d.amount);
  const source=address(d.from),destination=address(d.to);
  const message=pipe(
    createTransactionMessage({version:'legacy'}),
    tx=>setTransactionMessageFeePayer(source,tx),
    tx=>setTransactionMessageLifetimeUsingBlockhash({
      blockhash:blockhash(d.blockhash),lastValidBlockHeight:BigInt(d.lastHeight)
    },tx),
    tx=>appendTransactionMessageInstructions([
      getSetComputeUnitLimitInstruction({units:50_000}),
      getSetComputeUnitPriceInstruction({microLamports:0n}),
      getTransferSolInstruction({source:createNoopSigner(source),destination,amount:BigInt(d.amount)}),
      getAddMemoInstruction({memo:'MegaRace local '+d.leg+' '+d.id})
    ],tx)
  );
  const tx=compileTransaction(message);
  return {message:Buffer.from(tx.messageBytes),wire:Buffer.from(getTransactionEncoder().encode(tx))};
}

// Equality with the recompiled message covers all accounts, permissions,
// program IDs, instructions, amount, memo, budget and lifetime. No rewriting.
export function checkWire(d,base64){
  requireThat(typeof base64==='string'&&base64.length<=1644,'Invalid Solana transaction.',400);
  const {message,wire}=compileIntent(d);
  const bytes=Buffer.from(base64,'base64');
  requireThat(bytes.toString('base64')===base64&&bytes.length===wire.length&&bytes[0]===1&&
    bytes.subarray(65).equals(message),'Transaction changed in Phantom. Nothing was submitted. Review the fee and account settings.',400);
  const sig=bytes.subarray(1,65);
  requireThat(verifyProof(d.from,message,sig.toString('base64')),'Sender signature did not verify.',400);
  return getBase58Decoder().decode(sig);
}
