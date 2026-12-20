import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const entry=new URL('./start.mjs',import.meta.url);
for(const [mode,args] of [
  ['imported by a host',['--input-type=module','--eval',`await import(${JSON.stringify(entry.href)})`]],
  ['run directly',[fileURLToPath(entry)]]
]){
  test('server listens and answers health checks when '+mode,async t=>{
    // Isolate loadEnvironment() from local configuration and real databases.
    const cwd=await mkdtemp(join(tmpdir(),'megarace-start-'));
    const child=spawn(process.execPath,args,{
      cwd,timeout:10000,
      env:{NODE_ENV:'test',PORT:'0',TEST_DB:':memory:',
        MEGARACE_DEVNET_ENABLED:'false',MEGARACE_MAINNET_ENABLED:'false'}
    });
    const closed=once(child,'close');
    t.after(async()=>{
      child.kill();
      await closed;
      await rm(cwd,{recursive:true,force:true});
    });
    const lines=createInterface({input:child.stdout});
    for await(const line of lines){
      const match=/^MegaRace listening on port (\d+)$/.exec(line);
      if(!match)continue;
      const response=await fetch('http://127.0.0.1:'+match[1]+'/api/health');
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{status:'ok'});
      return;
    }
    assert.fail('Entry point did not start a listener');
  });
}
