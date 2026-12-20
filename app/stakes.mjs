export const tiers=['0.1','0.2','0.3','0.5','1.0','5','10','50','100'];
export const sol=amount=>(amount/1e9).toFixed(9).replace(/\.?0+$/,'');
export function stakeFor(mode,value){
 const text=String(value??(mode==='dev-random'?'0.1':'0.01')).trim();
 if(!/^\d{1,7}(\.\d{1,9})?$/.test(text))throw Error('Enter a devnet SOL amount with up to 9 decimal places.');
 const [whole,frac='']=text.split('.');
 const amount=Number(whole)*1e9+Number(frac.padEnd(9,'0'));
 if(amount<1000000||!Number.isSafeInteger(amount*8))throw Error('Choose at least 0.001 devnet SOL and a representable amount.');
 if(mode==='dev-random'&&!tiers.some(t=>Number(t)*1e9===amount))throw Error('Choose one of the random race tiers.');
 return amount;
}
export function split(stake){const prize=Math.floor(stake*8/5);return {stake,prize,fee:2*stake-prize}}
