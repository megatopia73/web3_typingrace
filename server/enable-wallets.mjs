// One-time operator provisioning. The existing site sponsor owns each reusable
// nonce account; players keep their deposit funds in Phantom.
import fs from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {createChain,decodeKey} from './devnet-chain.mjs';
import {createStore} from './store.mjs';
for(const file of ['.env.rpc','.env','.env.devnet'])if(fs.existsSync(file))process.loadEnvFile(file);
async function run(){
 const chain=createChain(process.env.MEGARACE_DEVNET_SEED);
 if(!chain)throw Error('Run npm run devnet:setup first.');
 let wallets=process.argv.slice(2);
 if(!wallets.length){
   const store=await createStore();
   try{wallets=(await store.transaction(tx=>tx.sql('SELECT wallet,MAX(created) AS recent FROM drivers WHERE wallet IS NOT NULL GROUP BY wallet ORDER BY recent DESC LIMIT 2'))).map(r=>r.wallet)}
   finally{await store.close()}
 }
 if(!wallets.length)throw Error('Sign in with a Phantom test wallet first.');
 const input=createInterface({input:process.stdin,output:process.stdout});
 try{
   for(const wallet of new Set(wallets)){
     decodeKey(wallet);
     const setup=await chain.nonceSetup(wallet);
     if(setup.ready){console.log('Ready:',wallet);continue}
     console.log('Solana Devnet driver:',wallet,'\nFee payer:',chain.sponsor,'\nNonce account:',setup.address);
     console.log('One-time funding:',setup.rent/1e9,'test SOL. Network fee:',setup.fee/1e9,'test SOL. Simulation passed.');
     if((await input.question('Create this test nonce account? [y/N] ')).trim().toLowerCase()!=='y')continue;
     // Get a fresh setup blockhash after operator review, retaining the approved terms.
     const fresh=await chain.nonceSetup(wallet);
     if(fresh.ready){console.log('Ready:',wallet);continue}
     if(fresh.address!==setup.address||fresh.rent!==setup.rent||fresh.fee!==setup.fee)throw Error('Setup terms changed; rerun to review.');
     const sig=await chain.sendSetup(fresh.wire);console.log('Setup submitted:',sig);
     let ready=false;
     for(let i=0;i<30;i++){
       await new Promise(resolve=>setTimeout(resolve,2000));
       if(await chain.nonceReady(wallet)){ready=true;break}
     }
     if(!ready)throw Error('Setup confirmation is pending. Check the printed devnet receipt before retrying.');
     console.log('Ready:',wallet);
   }
 }finally{input.close()}
}
run().catch(e=>{console.error('Setup stopped:',e.message);process.exitCode=1});
