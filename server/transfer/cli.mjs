import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {roles,label,UserError,requireThat} from './policy.mjs';
import {localFiles} from './ledger.mjs';
import {mainnetClient} from './rpc.mjs';
import {assets,port,transferApp} from './http.mjs';

const paths=localFiles(fileURLToPath(new URL('../../.local/',import.meta.url)));
const envPath=fileURLToPath(new URL('../../.env.mainnet',import.meta.url));
process.umask(0o077);
function provider(){
  const config=existsSync(envPath)?parseEnv(readFileSync(envPath,'utf8')):{};
  const url=process.env.MEGARACE_MAINNET_RPC_URL||config.MEGARACE_MAINNET_RPC_URL;
  requireThat(url,'Run npm run mainnet:helius to configure Helius first.');
  try{return mainnetClient(url)}catch{throw new UserError('Check the Helius Mainnet HTTPS settings locally.')}
}
function showPath(){
  console.log('Public addresses only · '+paths.mapping);
  console.log('Finder mein Command + Shift + G dabao aur upar ka path paste karo.');
  console.log('Phantom ke account menu mein MegaRace Site Test select karke Solana address match karo.');
}
async function setup(){
  requireThat(!paths.pair(),'Wallet mapping already exists. Use npm run mainnet:wallet-info.');
  requireThat(stdin.isTTY&&stdout.isTTY,'Use an interactive terminal on this Mac.');
  console.log('Phantom mein do alag, low-balance accounts select karo. Zaroorat ho toh Phantom mein doosra account khud banao.');
  console.log('Sirf Solana receive address paste karo. Private key ya recovery phrase kabhi enter mat karo.');
  const rl=createInterface({input:stdin,output:stdout});
  try{
    const pair={};
    for(const role of roles)pair[role]=(await rl.question(label[role]+' · Public address > ')).trim();
    paths.save(pair);
    console.log('Public addresses saved. Browser mein dono ownership messages verify karna baaki hai.');
    showPath();
  }finally{rl.close()}
}
async function info(){
  const pair=paths.pair();
  showPath();
  if(!pair){console.log('No site account selected. Run npm run mainnet:wallet-setup.');return}
  const ledger=paths.open();
  let row;
  try{ledger.assertPair(pair);row=ledger.latest()}finally{ledger.close()}
  for(const role of roles){
    console.log(label[role],pair[role]);
    console.log('https://explorer.solana.com/address/'+pair[role]);
    const when=row?.[role]===pair[role]&&row[role+'Proof'];
    console.log(when?'Last ownership proof '+new Date(when).toISOString()+' · current session checked in browser':'Not yet verified');
  }
  console.log('Test phase',row?.phase??'not started');
  const balances=await provider().balances(pair);
  for(const role of roles)console.log(label[role],balances[role],'lamports · finalized');
}
async function serve(){
  const rpc=provider(),files=await assets();
  const ledger=paths.open();
  try{
    ledger.assertPair(paths.pair());
    const {app,reconcile}=transferApp({ledger,rpc,readPair:paths.pair,files});
    const server=app.listen(port,'127.0.0.1',()=>{
      console.log('MegaRace · Solana Mainnet · http://127.0.0.1:'+port+'/');
      console.log('Dry run first. Real SOL requires separate manual Phantom approvals. No races.');
      if(!paths.pair())console.log('Select your accounts in a new terminal with npm run mainnet:wallet-setup.');
      const tick=()=>Promise.resolve().then(reconcile).catch(()=>console.warn('Receipt check deferred.'));
      tick();
      const timer=setInterval(tick,6000);
      timer.unref();
      server.on('close',()=>{clearInterval(timer);ledger.close()});
    });
    server.once('error',err=>{
      ledger.close();
      console.error(err.code==='EADDRINUSE'?'Port 4181 is busy. No other process was stopped.':'Local test could not start.');
      process.exitCode=1;
    });
  }catch(e){ledger.close();throw e}
}
try{
  requireThat(process.env.NODE_ENV!=='production','Local wallet testing is disabled in production.');
  switch(process.argv[2]){
    case 'setup':await setup();break;
    case 'info':await info();break;
    case 'serve':await serve();break;
    default:throw new UserError('Choose setup, info or serve.');
  }
}catch(e){
  console.error(e instanceof UserError?e.message:'Check the private local configuration, permissions and database.');
  process.exitCode=1;
}
