import {appFor} from './app.mjs';
import {loadEnvironment,networkConfig} from './networks.mjs';
import {createStore} from './store.mjs';

export {appFor};

async function start(){
  loadEnvironment();
  const config=networkConfig(process.env);
  if(config.enabled.devnet&&!/^[0-9a-f]{64}$/i.test(process.env.MEGARACE_DEVNET_SEED))throw Error('Invalid Devnet configuration.');
  const store=await createStore();
  const app=appFor(store);
  const port=Number(process.env.PORT||4179);
  const server=app.listen(port,config.production?'0.0.0.0':'127.0.0.1',()=>{
    server.off('error',onStartupError);
    console.log('MegaRace listening on port '+(server.address()?.port??port));
    if(app.locals.devnet){
      let busy=false;
      const work=async()=>{
        if(busy)return;
        busy=true;
        try{await app.locals.devnet.tick()}
        catch{console.warn('Devnet worker deferred')}
        finally{busy=false}
      };
      work();
      setInterval(work,4000).unref();
    }
    setInterval(()=>store.transaction(async tx=>{
      await tx.sql('DELETE FROM app_sessions WHERE expires<=?',[Date.now()]);
      await tx.sql('DELETE FROM challenges WHERE expires<=?',[Date.now()]);
    }).catch(()=>console.warn('Session cleanup deferred')),3600000).unref();
  });
  function onStartupError(error){
    process.exitCode=1;
    if(error.code==='EADDRINUSE'){
      console.error('Port '+port+' is already in use. This second server did not start.');
      if(!config.production)console.error('If MegaRace is already running, open http://localhost:'+port+' in your browser.');
    }else{
      console.error('MegaRace could not listen on port '+port+'. Check the server configuration.');
    }
    Promise.resolve().then(()=>store.close()).catch(()=>console.error('Could not close the database connection.'));
  }
  server.once('error',onStartupError);
}

// Hostinger imports this entry point. Embedded servers import app.mjs directly.
start().catch(error=>{
  // Driver errors may include connection details or SQL parameters.
  const detail=error.code||error.sql?'Check the database and server configuration.':error.message;
  console.error('MegaRace startup failed.',detail);
  process.exitCode=1;
});
