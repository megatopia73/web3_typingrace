import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {amountOK,requireThat,validatePair} from './policy.mjs';

export function localFiles(dir){
  const mapping=path.join(dir,'mainnet-test-wallets.json');
  const database=path.join(dir,'mainnet-transfer.sqlite');
  function safeFile(file){
    if(!fs.existsSync(file))return false;
    const stat=fs.lstatSync(file);
    requireThat(stat.isFile()&&stat.nlink===1&&(stat.mode&0o077)===0,
      'Use a private regular file with owner-only permissions in .local.');
    return true;
  }
  function directory(){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    requireThat(fs.lstatSync(dir).isDirectory(),'The transfer directory must be a real local directory.');
  }
  function pair(){
    if(!fs.existsSync(dir))return null;
    directory();
    if(!safeFile(mapping))return null;
    return validatePair(JSON.parse(fs.readFileSync(mapping,'utf8')));
  }
  function save(input){
    const value=validatePair(input);
    directory();
    requireThat(!fs.existsSync(mapping),'Existing wallet mapping preserved. Use mainnet:wallet-info.');
    if(safeFile(database)){
      const ledger=openLedger(database);
      try{ledger.assertPair(value)}finally{ledger.close()}
    }
    const tmp=mapping+'.'+randomUUID();
    fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
    try{fs.linkSync(tmp,mapping)}finally{fs.unlinkSync(tmp)}
  }
  function open(){
    directory();
    if(!safeFile(database))fs.closeSync(fs.openSync(database,'wx',0o600));
    return openLedger(database);
  }
  return {mapping,database,pair,save,open};
}

export function openLedger(file){
  const db=new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS tests (
      id TEXT PRIMARY KEY, sender TEXT NOT NULL, site TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000),
      phase TEXT NOT NULL CHECK(phase IN ('outbound','return','done')),
      created INTEGER NOT NULL, senderProof INTEGER, siteProof INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_test ON tests((1)) WHERE phase!='done';
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY, test TEXT NOT NULL REFERENCES tests(id), leg TEXT NOT NULL,
      plan TEXT NOT NULL, owner TEXT NOT NULL, expires INTEGER NOT NULL,
      status TEXT NOT NULL, signature TEXT UNIQUE, seen INTEGER NOT NULL DEFAULT 0,
      fee INTEGER, slot INTEGER, created INTEGER NOT NULL, settled INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_attempt ON attempts((1)) WHERE status IN ('signing','pending');
    CREATE UNIQUE INDEX IF NOT EXISTS one_success ON attempts(test,leg) WHERE status='finalized';
  `);
  const get=(q,...args)=>db.prepare(q).get(...args);
  const run=(q,...args)=>db.prepare(q).run(...args);
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  const latest=()=>get('SELECT * FROM tests ORDER BY rowid DESC LIMIT 1');
  const active=()=>get("SELECT * FROM attempts WHERE status IN ('signing','pending')");
  const attempt=id=>get('SELECT * FROM attempts WHERE id=?',id);
  const lastId=test=>get('SELECT id FROM attempts WHERE test=? ORDER BY rowid DESC LIMIT 1',test)?.id??null;
  const history=test=>db.prepare('SELECT id,leg,status,signature,fee,slot,created,settled FROM attempts WHERE test=? ORDER BY rowid').all(test);
  function assertPair(pair){
    const row=latest();
    if(row&&row.phase!=='done')requireThat(row.sender===pair?.sender&&row.site===pair?.site,
      'Unresolved transfer. Restore the original public address mapping. Do not send a second payment.');
  }
  function open(pair,amount,previous,now){
    amountOK(amount);
    return atomic(()=>{
      const row=latest();
      requireThat((row?.id??null)===previous&&(!row||row.phase==='done')&&!active(),'A test already exists. Refresh status.');
      run("INSERT INTO tests(id,sender,site,amount,phase,created) VALUES(?,?,?,?,'outbound',?)",
        randomUUID(),pair.sender,pair.site,amount,now);
      return latest();
    });
  }
  function recordProof(test,role,now){
    run(role==='sender'?'UPDATE tests SET senderProof=? WHERE id=?':'UPDATE tests SET siteProof=? WHERE id=?',now,test);
  }
  function reserve(test,plan,owner,expires,previous,now){
    atomic(()=>{
      const row=latest();
      requireThat(row?.id===test&&row.phase===plan.leg&&row.amount===plan.amount&&!active()&&lastId(test)===previous,
        'Another tab changed this test. Check its status.');
      const out=plan.leg==='outbound';
      requireThat(plan.from===(out?row.sender:row.site)&&plan.to===(out?row.site:row.sender),'Account mismatch.');
      run("INSERT INTO attempts(id,test,leg,plan,owner,expires,status,created) VALUES(?,?,?,?,?,?,'signing',?)",
        plan.id,test,plan.leg,JSON.stringify(plan),owner,expires,now);
    });
  }
  function invalidate(owner){
    run("UPDATE attempts SET expires=0 WHERE owner=? AND status='signing'",owner);
  }
  function claim(id,signature,now){
    // Commit before the first network write. Only this transition can send.
    return run("UPDATE attempts SET status='pending',signature=? WHERE id=? AND status='signing' AND expires>?",signature,id,now).changes===1;
  }
  function resolve(snapshot,result,now){
    atomic(()=>{
      const current=active();
      if(!current||current.id!==snapshot.id||current.status!==snapshot.status||current.signature!==snapshot.signature)return;
      if(result.seen)run('UPDATE attempts SET seen=1 WHERE id=?',current.id);
      if(!result.status||result.status==='expired'&&current.seen)return;
      const {status,fee=null,slot=null,signature=current.signature}=result;
      requireThat(['failed','finalized','expired'].includes(status),'Unknown receipt state.');
      run('UPDATE attempts SET status=?,signature=?,fee=?,slot=?,settled=? WHERE id=?',status,signature,fee,slot,now,current.id);
      if(status==='finalized'){
        const updated=run('UPDATE tests SET phase=? WHERE id=? AND phase=?',
          current.leg==='outbound'?'return':'done',current.test,current.leg);
        requireThat(updated.changes===1,'Transfer state changed.');
      }
    });
  }
  return {latest,active,lastId,history,attempt,assertPair,open,recordProof,reserve,claim,invalidate,resolve,close:()=>db.close()};
}
