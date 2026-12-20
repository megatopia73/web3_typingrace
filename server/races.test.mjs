import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from './store.mjs';
import {raceService} from './races.mjs';
import {score} from '../app/rules.mjs';
async function fixture(t){
 const db=await createStore({TEST_DB:':memory:'});t.after(()=>db.close());
 let time=100000;return {r:raceService(db,()=>time),advance:n=>time+=n};
}
test('only two distinct entrants claim a random room, retries resume, cancellation frees queue',async t=>{
 const {r}=await fixture(t);
 const [a,b,c]=await Promise.all(['A','B','C'].map(k=>r.enter(k,'random')));
 assert.equal(a.id,b.id);assert.notEqual(a.id,c.id);
 assert.equal((await r.enter('B','random')).id,a.id);
 await r.act('C',c.id,'leave');assert.notEqual((await r.enter('D','random')).id,c.id);
 await assert.rejects(r.act('C',a.id,'poll'));
});
test('private rooms, countdown, validated progress, low accuracy and retry-safe history',async t=>{
 const {r,advance}=await fixture(t);
 const a=await r.enter('A','friend'),b=await r.act('B',a.id,'join');
 await assert.rejects(r.act('C',a.id,'join'));
 const keys=[...b.passage];await assert.rejects(r.act('A',a.id,'input',{keys}));
 advance(5000);
 const poor=[...Array(30)].flatMap(()=>['#','Backspace']).concat(keys);
 const first=await r.act('A',a.id,'input',{keys:poor});assert.equal(first.winner,null);
 advance(1000);await r.act('B',a.id,'input',{keys:keys.slice(0,10)});
 assert.deepEqual((await r.enter('B','friend')).resumeKeys,keys.slice(0,10));
 await assert.rejects(r.act('B',a.id,'input',{keys:['#',...keys]}));
 const won=await r.act('B',a.id,'input',{keys});assert.equal(won.winner,'guest');
 await r.act('B',a.id,'input',{keys});
 assert.equal((await r.history('B')).length,1);assert.equal((await r.history('A'))[0].outcome,'loss');
});
test('same finish time uses accuracy then draw',async t=>{
 const {r,advance}=await fixture(t);
 for(const misses of [0,1]){
 const a=await r.enter('A','random'),b=await r.enter('B','random');advance(8000);
 const keys=[...b.passage];await r.act('A',a.id,'input',{keys:misses?['#','Backspace',...keys]:keys});
 assert.equal((await r.act('B',a.id,'input',{keys})).winner,misses?'guest':'draw');
 }
});
test('stale random entrant expires and solo finishes persist',async t=>{
 const {r,advance}=await fixture(t);const a=await r.enter('A','random');advance(25000);
 assert.notEqual((await r.enter('B','random')).id,a.id);assert.equal((await r.act('A',a.id,'poll')).phase,'closed');
 const solo=await r.enter('A','solo');advance(20000);
 await r.act('A',solo.id,'input',{keys:[...solo.passage]});assert.equal((await r.history('A'))[0].outcome,'practice');
 assert.equal(score('a',['#','Backspace','a']).accuracy,50)
});
