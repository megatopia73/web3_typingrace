// Explicit staging check. No blockchain client, sponsor or worker is loaded.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createConnection} from 'mysql2/promise';
import {createStore} from './store.mjs';
import {raceService} from './races.mjs';

async function check(){
  if(fs.existsSync('.env.mysql-test'))process.loadEnvFile('.env.mysql-test');
  const env=process.env;
  const name=env.MEGARACE_MYSQL_TEST_DB;
  if(!name||!/^\w*megarace_test$/.test(name)||name===env.DB_NAME||env.NODE_ENV==='production'){
    console.error('Use an empty, separate database ending in megarace_test. Configure .env.mysql-test locally.');
    process.exitCode=1;
    return;
  }
  const config={
    DB_NAME:name,DB_HOST:env.MEGARACE_MYSQL_TEST_HOST||'127.0.0.1',
    DB_PORT:env.MEGARACE_MYSQL_TEST_PORT||3306,
    DB_USER:env.MEGARACE_MYSQL_TEST_USER,DB_PASSWORD:env.MEGARACE_MYSQL_TEST_PASSWORD
  };
  if(!config.DB_USER||!config.DB_PASSWORD)throw Error('Missing credentials.');
  const db=await createConnection({host:config.DB_HOST,port:Number(config.DB_PORT),database:name,
    user:config.DB_USER,password:config.DB_PASSWORD,connectTimeout:6000});
  try{
    const [tables]=await db.query('SHOW TABLES');
    if(tables.length){
      console.error('Test database is not empty. Nothing changed.');
      process.exitCode=1;
      return;
    }
  }finally{await db.end()}
  const first=await createStore(config);
  try{
    await first.transaction(tx=>tx.sql('INSERT INTO rooms VALUES (?,?,?,?,?,?,?)',
      [randomUUID(),'dev-friend','closed','test-host',null,1,'{}']));
  }finally{await first.close()}
  const store=await createStore(config);
  try{
    const [legacy]=await store.transaction(tx=>tx.sql('SELECT network FROM race_networks'));
    assert.equal(legacy.network,'devnet');
    let clock=Date.now();
    const races=raceService(store,()=>clock);
    const enter=driver=>races.enter(driver,'random',null,undefined,{network:'mainnet'});
    const [a,b]=await Promise.all([enter('one'),enter('two')]);
    assert.equal(a.id,b.id);
    const state=await races.act('one',a.id,'poll');
    clock+=30000;
    await races.act('one',a.id,'input',{keys:[...state.passage]});
    assert.equal((await races.history('one','mainnet'))[0].outcome,'win');
    assert.equal((await races.history('one','free')).length,0);
    const firstTest=await races.enter('three','dev-random','test-wallet-1','0.1');
    const secondTest=await races.enter('four','dev-random','test-wallet-2','0.1');
    assert.equal(firstTest.id,secondTest.id);
    assert.equal(secondTest.phase,'funding');
    await races.act('three',firstTest.id,'leave');
    console.log('MySQL migration, locking, history and Devnet tier queries passed. Test rows retained.');
  }finally{await store.close()}
}
check().catch(error=>{
  console.error('MySQL staging check failed.',String(error.code||'Check configuration and staging permissions.'));
  process.exitCode=1;
});
