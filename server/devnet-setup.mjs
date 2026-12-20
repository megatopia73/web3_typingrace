import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createChain} from './devnet-chain.mjs';
if(fs.existsSync('.env.devnet'))process.loadEnvFile('.env.devnet');
if(!process.env.MEGARACE_DEVNET_SEED){
 const seed=randomBytes(32).toString('hex');
 fs.writeFileSync('.env.devnet','MEGARACE_DEVNET_SEED='+seed+'\n',{flag:'wx',mode:0o600});
 process.env.MEGARACE_DEVNET_SEED=seed;
}
const chain=createChain(process.env.MEGARACE_DEVNET_SEED);
if(!chain)throw Error('Invalid MEGARACE_DEVNET_SEED.');
console.log('Devnet fee sponsor and site fee address:',chain.sponsor);
console.log('Fund this address with free faucet devnet SOL for settlement fees. Keep the same server secret and database across restarts.');
