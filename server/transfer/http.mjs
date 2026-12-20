import express from 'express';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {service} from './service.mjs';
import {UserError,requireThat} from './policy.mjs';

export const port=4181;
const origin='http://127.0.0.1:'+port;
const route='/owner';
const cookieName='mr_transfer_4181';
const document='<!doctype html><html lang="en"><head><meta charset="utf-8"><title>MegaRace · Mainnet transfer test</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/transfer.css"></head><body><div id="root"></div><script defer src="/transfer.js"></script></body></html>';

export async function assets(){
  const path=name=>fileURLToPath(new URL('../../app/'+name,import.meta.url));
  const bundled=await build({entryPoints:[path('transfer/main.jsx')],bundle:true,minify:true,
    jsx:'automatic',write:false,format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
  return {js:bundled.outputFiles[0].text,css:readFileSync(path('theme.css'),'utf8')+'\n'+readFileSync(path('transfer/style.css'),'utf8')};
}

export function transferApp({rpc,ledger,readPair,now=Date.now,files}){
  requireThat(process.env.NODE_ENV!=='production','This tool is for local testing only.');
  const app=express(),sessions=new Map(),windows=new Map();
  const owner=service({rpc,ledger,readPair,now,origin});
  app.disable('x-powered-by');
  app.enable('case sensitive routing');
  app.enable('strict routing');
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
      'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'",
      'Permissions-Policy':'camera=(), microphone=(), geolocation=()'});
    const h=req.headers;
    const proxy=Object.keys(h).some(key=>/^(forwarded|via|x-forwarded|x-real-ip|x-original|cf-connecting-ip|true-client-ip|proxy-)/i.test(key));
    requireThat(req.socket.remoteAddress==='127.0.0.1'&&h.host==='127.0.0.1:'+port&&!proxy&&
      (!h.origin||h.origin===origin)&&(!h['sec-fetch-site']||['same-origin','none'].includes(h['sec-fetch-site']))&&
      (!h.referer||h.referer.startsWith(origin+'/'))&&!req.url.includes('?'),'Open the test directly at '+origin+' on this Mac.',403);
    const api=req.path.startsWith(route+'/');
    if(!api)return next();
    const write=req.method==='POST';
    requireThat(h['x-megarace']==='owner'&&(!write||h.origin===origin&&req.is('application/json')),
      'Same-origin JSON requests only.',403);
    const group=write?(req.path.endsWith('/submit')?'submit':'write'):'read';
    const window=windows.get(group);
    if(!window||window.end<=now())windows.set(group,{count:0,end:now()+60000});
    if(++windows.get(group).count>({submit:6,write:30,read:70})[group]){
      res.set('Retry-After','60');
      throw new UserError('Too many requests. Wait one minute.',429);
    }
    for(const [id,s] of sessions)if(s.until<=now())sessions.delete(id);
    const id=h.cookie?.match(/(?:^|;\s*)mr_transfer_4181=([a-f0-9]{48})(?:;|$)/)?.[1];
    req.owner=sessions.get(id);
    if(!req.owner&&req.method==='GET'&&req.path===route+'/session'){
      const fresh=owner.token();
      req.owner={csrf:owner.token(),until:now()+3600000};
      sessions.set(fresh,req.owner);
      res.cookie(cookieName,fresh,{path:route,httpOnly:true,sameSite:'strict',maxAge:3600000});
    }
    requireThat(req.owner,'Session expired. Reload the page.',401);
    if(write)requireThat(h['x-csrf']===req.owner.csrf,'Session changed. Reload the page.',403);
    next();
  });
  app.get('/',(req,res)=>res.type('html').send(document));
  app.get('/transfer.js',(req,res)=>res.type('js').send(files.js));
  app.get('/transfer.css',(req,res)=>res.type('css').send(files.css));
  app.get(route+'/session',(req,res)=>res.json({...owner.view(req.owner),csrf:req.owner.csrf}));
  app.get(route+'/state',(req,res)=>res.json(owner.view(req.owner)));
  app.get(route+'/network',(req,res,next)=>owner.network().then(x=>res.json(x)).catch(next));
  app.use(express.json({limit:'4kb',inflate:false}));
  const actions={open:['amount','previous'],challenge:['test','role'],prove:['test','role','signature'],
    preview:['test'],arm:['test','id','account'],submit:['test','id','wire'],invalidate:[]};
  for(const [action,keys] of Object.entries(actions)){
    app.post(route+'/'+action,(req,res,next)=>{
      const b=req.body;
      requireThat(b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&
        keys.every(k=>Object.hasOwn(b,k)&&(k==='amount'||k==='previous'&&b[k]===null||
          typeof b[k]==='string'&&b[k].length<=(k==='wire'?1644:100))),'Unexpected request data.',400);
      Promise.resolve(owner[action](req.owner,b)).then(value=>res.json(value)).catch(next);
    });
  }
  app.use((req,res)=>res.status(404).json({error:'Unknown local test route.'}));
  app.use((err,req,res,next)=>{
    const safe=err instanceof UserError;
    res.status(safe?err.status:err.type?400:500).json({error:safe?err.message:'Could not complete this request. Refresh status.'});
  });
  return {app,reconcile:owner.reconcile};
}
