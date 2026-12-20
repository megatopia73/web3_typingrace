import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {renderToStaticMarkup as render} from 'react-dom/server';
import {tiers,stakeFor} from '../app/stakes.mjs';
import {confirmSwitch,raceRequest} from '../app/race-flow.mjs';
import {checkNetwork} from '../app/wallet.mjs';

// Render the actual stateless JSX controls without writing into public/.
const {outputFiles}=buildSync({
  entryPoints:['app/race-options.jsx'],bundle:true,write:false,format:'esm',jsx:'automatic'
});
const {MainnetChoices,TestControls}=await import(
  'data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64')
);
const expected={wallet:'test-player'};
const switched={...expected,network:'devnet',enabled:{devnet:true}};

test('Mainnet offers free play by default and test amounts whenever Devnet is available',()=>{
  const initial=render(MainnetChoices({available:true,testing:false}));
  assert.match(initial,/Mainnet wallet · Read-only/);
  assert.match(initial,/aria-pressed="true">Free race/);
  assert.match(initial,/aria-pressed="false">Test SOL race · Devnet/);
  assert.match(initial,/no cash value/);
  const unavailable=render(MainnetChoices({available:false}));
  assert.match(unavailable,/only offers free races/);
  assert.doesNotMatch(unavailable,/Test SOL race|<button/);
});
test('guest network switches work and stale or unconfirmed switches cannot enable race creation',()=>{
  assert.doesNotThrow(()=>confirmSwitch({...switched,wallet:null},'devnet',{wallet:''}));
  assert.throws(()=>confirmSwitch(switched,'devnet',{wallet:''}));
  for(const change of [{network:'mainnet'},{enabled:{devnet:false}},{wallet:'other'},{wallet:null}])
    assert.throws(()=>confirmSwitch({...switched,...change},'devnet',expected));
});
test('both selectors carry the exact text across a rejected and retried switch, followed by a separate click',()=>{
  for(const [mode,amount] of [['random','1.0'],['friend','0.123456789']]){
    const switches=[],entries=[];
    const props={mode,amount,chosen:true,onSwitch:m=>switches.push(m),onEnter:m=>entries.push(m)};
    const before=TestControls({...props,preview:true});
    const click=(element,detail=1)=>element.props.children.at(-1).props.onClick({detail});
    assert.match(render(before),/Switch to Devnet to continue/);
    click(before);
    assert.deepEqual(switches,[mode]);
    assert.throws(()=>confirmSwitch({...switched,network:'mainnet'},'devnet',expected));
    assert.throws(()=>raceRequest({mode,amount,network:'mainnet',preview:true}));
    click(before);
    confirmSwitch(switched,'devnet',expected);
    const after=TestControls({...props,preview:false});
    assert.ok(render(after).includes('Selected · '+amount+' test SOL per driver'));
    assert.match(render(after),mode==='friend'?/Create Devnet invite/:/Find Devnet race/);
    click(after,2);
    assert.deepEqual(entries,[]);
    click(after);
    assert.deepEqual(entries,[mode]);
    assert.deepEqual(raceRequest({mode,amount,network:'devnet'}),['races',{network:'devnet',mode:'dev-'+mode,amount}]);
  }
});
test('all tiers and exact lamport previews are shared by both networks',()=>{
  for(const preview of [true,false]){
    const html=render(TestControls({mode:'random',amount:'0.1',preview}));
    assert.deepEqual([...html.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]),tiers);
    assert.deepEqual([...html.matchAll(/<dt>([^<]+)<\/dt>/g)].map(m=>m[1]),['Each driver','Total','Winner']);
    for(const [label,amount] of [['Each driver','0.1'],['Total','0.2'],['Winner','0.16']])
      assert.ok(html.includes('<dt>'+label+'</dt><dd>'+amount+' test SOL</dd>'));
    assert.equal(stakeFor('dev-friend','0.001'),1000000);
    const odd=render(TestControls({mode:'friend',amount:'0.001000001',preview}));
    assert.match(odd,/0.001600001 test SOL/);
    assert.match(odd,/0.002000002 test SOL/);
    assert.doesNotMatch(odd,/Site share|0\.000400001 test SOL/i);
    for(const amount of ['0.000999999','0.0010000001','','NaN','1e-2','-1']){
      const invalid=render(TestControls({mode:'friend',amount,preview}));
      assert.match(invalid,/aria-invalid="true"/);
      assert.match(invalid,/<button disabled/);
      assert.doesNotMatch(invalid,/stake-preview/);
    }
  }
});
test('solo and free requests carry no amount, and the invite accepts only the server network',()=>{
  for(const network of ['mainnet','devnet'])
    assert.deepEqual(raceRequest({mode:'solo',amount:'1',network,preview:true}),['races',{network,mode:'solo'}]);
  assert.deepEqual(raceRequest({mode:'friend',network:'mainnet',amount:'5'}),['races',{network:'mainnet',mode:'friend'}]);
  const invite={id:'abc',network:'devnet',stake:1000000};
  assert.throws(()=>raceRequest({network:'mainnet',invite,amount:'5'}));
  assert.deepEqual(raceRequest({network:'devnet',invite,amount:'5'}),['races/abc/join',{network:'devnet'}]);
});
test('wrong account and incompatible network give a next step without requesting a signature',()=>{
  const account={address:expected.wallet,publicKey:new Uint8Array(32),chains:['solana:mainnet']};
  const provider={accounts:[account]};
  assert.throws(()=>checkNetwork('other','devnet',provider),/signed-in account/);
  assert.throws(()=>checkNetwork(expected.wallet,'devnet',provider),/Choose Solana Devnet/);
  account.chains.push('solana:devnet');
  assert.doesNotThrow(()=>checkNetwork(expected.wallet,'devnet',provider));
});
