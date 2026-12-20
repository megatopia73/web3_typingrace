import fs from 'node:fs';
import {clusters,rpcEndpoint} from './networks.mjs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export async function verifyHelius(input,request=fetch){
 let url;
 try{url=new URL(input.trim())}catch{throw Error('Copy the full Devnet HTTPS RPC URL from the Helius dashboard.')}
 if(url.origin!=='https://devnet.helius-rpc.com'||url.username||url.password||!url.searchParams.get('api-key'))
   throw Error('Expected the Helius Devnet HTTPS RPC URL including its api-key parameter.');
 rpcEndpoint('devnet',url);
 const rpc=async method=>{
   let response;
   try{response=await request(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:method==='getLatestBlockhash'?[{commitment:'finalized'}]:[]}),signal:AbortSignal.timeout(10000)})}
   catch{throw Error('Could not connect to Helius. Check the connection and try again.')}
   if(!response.ok)throw Error('Helius returned HTTP '+response.status+'. Check your Devnet endpoint and quota.');
   const data=await response.json().catch(()=>null);
   if(!data||data.error)throw Error('Helius could not complete '+method+'.');
   return data.result;
 };
 if(await rpc('getGenesisHash')!==clusters.devnet.genesis)throw Error('The endpoint did not verify as Solana Devnet.');
 if(!(await rpc('getLatestBlockhash'))?.value?.blockhash)throw Error('Helius did not return a finalized blockhash.');
 return url.href;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const temp='.env.rpc.'+randomUUID();
 try{
   const url=await verifyHelius(fs.readFileSync(0,'utf8'));
   fs.writeFileSync(temp,'MEGARACE_DEVNET_RPC_URL='+url+'\n',{flag:'wx',mode:0o600});
   if(fs.existsSync('.env.rpc'))throw Error('A Devnet RPC configuration already exists. Review it locally before changing it.');
   fs.linkSync(temp,'.env.rpc');console.log('Helius Devnet verified and saved.');
 }catch(e){console.error(e.message);process.exitCode=1}finally{fs.rmSync(temp,{force:true})}
}
