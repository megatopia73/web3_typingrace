// Small fixed System Program messages. Account indices follow the Solana legacy message format.
import {decodeKey,encode58} from './devnet-chain.mjs';
const system='11111111111111111111111111111111';
const recent='SysvarRecentB1ockHashes11111111111111111111';
const computeBudget='ComputeBudget111111111111111111111111111111';
const rent='SysvarRent111111111111111111111111111111111';
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b};
function instruction(program,accounts,data){return Buffer.concat([Buffer.from([program,accounts.length,...accounts,data.length]),data])}
function message(header,keys,hash,ix){return Buffer.concat([Buffer.from([...header,keys.length]),...keys.map(decodeKey),decodeKey(hash),Buffer.from([ix.length]),...ix])}
export function setupMessage(sponsor,nonce,lamports,hash){
 return message([2,0,3],[sponsor,nonce,system,recent,rent],hash,[
   instruction(2,[0,1],Buffer.concat([u32(0),u64(lamports),u64(80),decodeKey(system)])),
   instruction(2,[1,3,4],Buffer.concat([u32(6),decodeKey(sponsor)]))
 ]);
}
// The room vault also signs new recent-blockhash payments. A wallet response
// alone cannot land after the room closes or after a newer draft replaces it.
export function standardTransfer(wallet,vault,amount,hash){
 return message([2,0,2],[wallet,vault,system,computeBudget],hash,[
   instruction(3,[],Buffer.concat([Buffer.from([2]),u32(20000)])),
   instruction(3,[],Buffer.concat([Buffer.from([3]),u64(0)])),
   instruction(2,[0,1],Buffer.concat([u32(2),u64(amount)]))
 ]);
}
export function durableTransfer(wallet,authority,nonce,vault,amount,hash){
 return message([2,1,3],[wallet,authority,nonce,vault,recent,system,computeBudget],hash,[
   instruction(5,[2,4,1],u32(4)),
   instruction(6,[],Buffer.concat([Buffer.from([2]),u32(20000)])),
   instruction(6,[],Buffer.concat([Buffer.from([3]),u64(0)])),
   instruction(5,[0,3],Buffer.concat([u32(2),u64(amount)]))
 ]);
}
export function invalidateMessage(authority,nonce,hash){
 return message([1,0,2],[authority,nonce,recent,system],hash,[instruction(3,[1,2,0],u32(4))]);
}
export function nonceValue(account,authority){
 if(!account)return null;
 const data=Buffer.from(account.data?.[0]||'','base64');
 if(account.owner!==system||account.executable||data.length!==80||data.readUInt32LE(0)!==1||data.readUInt32LE(4)!==1||encode58(data.subarray(8,40))!==authority)throw Error('Invalid devnet nonce account or authority.');
 return encode58(data.subarray(40,72));
}

function reject(reason,code){
 throw Object.assign(Error('Phantom deposit rejected: '+reason+'.'),{status:400,code});
}

// Only fixed, small System Program messages are supported. All lengths here
// fit in one compact-u16 byte. Reject lookups, extensions and trailing data.
function decodeMessage(message){
 let offset=0;
 function take(length){
   if(offset+length>message.length)reject('incomplete transaction');
   const data=message.subarray(offset,offset+length);
   offset+=length;
   return data;
 }
 const byte=()=>take(1)[0];
 const version=message[0]===128?0:'legacy';
 if(version===0)byte();
 const signers=byte(),readonlySigners=byte(),readonly=byte(),count=byte();
 if(count>7||count<3||signers<1||signers>2||readonlySigners>=signers||readonly>count-signers)
   reject('unexpected account permissions');
 const keys=Array.from({length:count},()=>encode58(take(32)));
 if(new Set(keys).size!==count)reject('duplicate account');
 const hash=take(32);
 const size=byte();
 if(size>6)reject('unexpected instruction count');
 function account(index){
   if(index>=count)reject('invalid instruction account');
   return keys[index];
 }
 const instructions=Array.from({length:size},()=>({
   program:account(byte()),accounts:Array.from(take(byte()),account),data:take(byte())
 }));
 if((version===0&&byte()!==0)||offset!==message.length)reject('unexpected transaction layout');
 return {version,signers,readonlySigners,readonly,keys,hash,instructions};
}

function isTransfer(ix){
 return ix.program===system&&ix.data.length===12&&ix.data.readUInt32LE()===2;
}

function describe(decoded,destination){
 const {version,signers,readonlySigners,readonly,keys,instructions}=decoded;
 const transfer=instructions.find(isTransfer);
 return {
   version,signers,readonlySigners,readonly,writable:keys.length-readonly-readonlySigners,
   count:instructions.length,
   programs:instructions.map(ix=>ix.program===computeBudget||ix.program===system?ix.program:'unexpected'),
   operations:instructions.map(ix=>{
     if(ix.program===computeBudget)return ix.data[0]===2?'limit':ix.data[0]===3?'price':'unknown';
     if(ix.program===system&&ix.data.equals(u32(4)))return 'advance';
     return isTransfer(ix)?'transfer':'unknown';
   }),
   nonceIndex:instructions.findIndex(ix=>ix.program===system&&ix.data.equals(u32(4))),
   lamports:transfer?.data.readBigUInt64LE(4).toString(),
   destinationMatches:transfer?.accounts[1]===destination
 };
}

function validateBudget(ix,seen){
 const kind=ix.data[0];
 const limit=kind===2&&ix.data.length===5&&ix.data.readUInt32LE(1)<=1400000;
 const price=kind===3&&ix.data.length===9&&ix.data.readBigUInt64LE(1)<=1000000n;
 if(ix.accounts.length||!(limit||price)||seen.has(kind))reject('unexpected priority fee settings');
 seen.add(kind);
}

// Compare resolved addresses and permissions, including legacy drafts stored
// before explicit compute prices and two-signature standard deposits.
export function validatePaymentMessage(message,expected,durable,trace){
 const original=decodeMessage(expected);
 const actual=decodeMessage(message);
 const [payer,authority,nonce]=original.keys;
 const destination=original.keys[durable?3:1];
 if(trace){
   trace.before=describe(original,destination);
   trace.after=describe(actual,destination);
 }
 const {signers,readonlySigners,readonly,keys,hash,instructions}=actual;
 if(signers!==original.signers||readonlySigners!==original.readonlySigners)
   reject('signer permissions changed');
 const writableEnd=durable?4:2;
 const required=original.keys.filter(key=>key!==computeBudget);
 if(keys.length-readonly!==writableEnd||!required.every(key=>keys.includes(key))||
    keys.some(key=>!required.includes(key)&&key!==computeBudget)||
    keys[0]!==payer||keys[1]!==authority||
    (durable&&![keys[2],keys[3]].every(key=>key===nonce||key===destination)))
   reject('payment accounts changed');
 if(!hash.equals(original.hash))reject(durable?'wallet changed the durable nonce':'blockhash changed');

 const misplacedFee=durable&&instructions[0]?.program===computeBudget;
 const transfer=original.instructions.find(isTransfer);
 const limits=new Set();
 let advances=0,transfers=0;
 for(const ix of instructions){
   if(ix.program===computeBudget){
     // Even duplicated wallet fees before the nonce must be rejected with
     // the explicit retry code. Never authorize a message with those fees.
     validateBudget(ix,misplacedFee?new Set():limits);
   }else if(durable&&ix.program===system&&ix.data.equals(u32(4))){
     if(ix.accounts.join(',')!==[nonce,recent,authority].join(','))reject('nonce authority or account changed');
     advances++;
   }else if(isTransfer(ix)){
     if(ix.accounts.join(',')!==[payer,destination].join(',')||!ix.data.equals(transfer.data))
       reject('transfer amount or destination changed');
     transfers++;
   }else reject('unexpected instruction');
 }
 if(transfers!==1)reject('expected exactly one transfer');
 if(durable){
   if(advances!==1)reject('nonce advance must be the first instruction');
   if(misplacedFee)
     reject('fee instruction before nonce','WALLET_PREPENDED_FEE');
   if(!instructions[0].data.equals(u32(4)))reject('nonce advance must be the first instruction');
 }
}

export function validateDurableMessage(message,expected){
 validatePaymentMessage(message,expected,true);
}
