import fs from 'node:fs';
const schema = [
  'CREATE TABLE IF NOT EXISTS race_networks (room_id VARCHAR(36) PRIMARY KEY, network VARCHAR(8) NOT NULL)',
  'CREATE TABLE IF NOT EXISTS app_sessions (id VARCHAR(80) PRIMARY KEY, network VARCHAR(8) NOT NULL, wallet VARCHAR(64), expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS devnet_payments (room_id VARCHAR(36) PRIMARY KEY, active INTEGER NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS queue_lock (id INTEGER PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS drivers (id VARCHAR(80) PRIMARY KEY, wallet VARCHAR(64), created BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS rooms (id VARCHAR(36) PRIMARY KEY, mode VARCHAR(12) NOT NULL, phase VARCHAR(12) NOT NULL, host VARCHAR(80) NOT NULL, guest VARCHAR(80), touched BIGINT NOT NULL, state TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS results (room_id VARCHAR(36) NOT NULL, driver VARCHAR(80) NOT NULL, mode VARCHAR(12) NOT NULL, outcome VARCHAR(16) NOT NULL, wpm INTEGER NOT NULL, accuracy DOUBLE NOT NULL, elapsed BIGINT NOT NULL, finished BIGINT NOT NULL, PRIMARY KEY(room_id, driver))',
  'CREATE TABLE IF NOT EXISTS challenges (driver VARCHAR(80) PRIMARY KEY, nonce VARCHAR(36) NOT NULL, address VARCHAR(64) NOT NULL, expires BIGINT NOT NULL)'
];
export async function createStore(env=process.env){
  let store;
  if(env.DB_NAME){
    if(env.NODE_ENV==='production'&&(!env.DB_USER||!env.DB_PASSWORD))throw Error('Production requires a database user and password.');
    if(!Number.isInteger(Number(env.DB_PORT||3306))||Number(env.DB_PORT||3306)<1||Number(env.DB_PORT||3306)>65535)throw Error('Invalid database port.');
    const {createPool}=await import('mysql2/promise');
    const pool=createPool({socketPath:env.DB_SOCKET||undefined,host:env.DB_HOST||'127.0.0.1',port:Number(env.DB_PORT||3306),user:env.DB_USER,password:env.DB_PASSWORD,database:env.DB_NAME,connectionLimit:5});
    store={transaction:async fn=>{
      const c=await pool.getConnection();
      try{await c.beginTransaction();const result=await fn({sql:async(q,args=[])=>(await c.execute(q,args))[0],lock:' FOR UPDATE'});await c.commit();return result}
      catch(e){await c.rollback();throw e}finally{c.release()}
    },close:()=>pool.end()};
  }else{
    if(env.NODE_ENV==='production')throw Error('Set DB_NAME, DB_USER and DB_PASSWORD for production MySQL.');
    const {DatabaseSync}=await import('node:sqlite');
    if(!env.TEST_DB)fs.mkdirSync('.local',{recursive:true});
    const db=new DatabaseSync(env.TEST_DB||'.local/megarace.sqlite');
    const sql=(q,args=[])=>{const stmt=db.prepare(q);return /^SELECT/i.test(q)?stmt.all(...args):stmt.run(...args)};
    let tail=Promise.resolve();
    store={transaction(fn){const task=tail.then(async()=>{db.exec('BEGIN IMMEDIATE');try{const value=await fn({sql,lock:''});db.exec('COMMIT');return value}catch(e){db.exec('ROLLBACK');throw e}});tail=task.catch(()=>{});return task},close:()=>db.close()};
  }
  const transaction=store.transaction;
  store.transaction=async fn=>{
    const start=performance.now();
    try{return await transaction(fn)}
    finally{
      const ms=Math.round(performance.now()-start);
      if(['1','true'].includes(env.MEGARACE_TRACE)&&ms>10)console.info(JSON.stringify({event:'database',ms}));
    }
  };
  try{await store.transaction(async({sql})=>{
    for(const q of schema)await sql(q);
    const insert=env.DB_NAME?'INSERT IGNORE':'INSERT OR IGNORE';
    await sql(insert+' INTO queue_lock VALUES (1)');
    // Store the cluster once per room. A room's receipts and results inherit
    // it by primary key, including rows created by older application builds.
    await sql(insert+` INTO race_networks (room_id,network)
      SELECT r.id,CASE WHEN p.room_id IS NOT NULL OR r.mode LIKE 'dev-%' THEN 'devnet' ELSE 'free' END
      FROM rooms r LEFT JOIN devnet_payments p ON p.room_id=r.id
      LEFT JOIN race_networks n ON n.room_id=r.id WHERE n.room_id IS NULL`);
    for(const [table,name,columns] of [
      ['race_networks','network_rooms','network,room_id'],
      ['rooms','host_phase','host,phase,touched'],
      ['rooms','guest_phase','guest,phase,touched'],
      ['rooms','mode_queue','mode,phase,touched'],
      ['results','driver_history','driver,finished'],
      ['app_sessions','session_expiry','expires']
    ]){
      if(env.DB_NAME){
        const rows=await sql('SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=?',[table,name]);
        if(rows.length)continue;
      }
      try{await sql('CREATE INDEX '+(env.DB_NAME?'':'IF NOT EXISTS ')+name+' ON '+table+' ('+columns+')')}
      catch(e){if(e.code!=='ER_DUP_KEYNAME')throw e}
    }
  })}catch(error){await store.close();throw error}
  return store;
}
