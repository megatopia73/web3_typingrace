import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import worker from './dist/server/index.js';
const sqlite=new DatabaseSync(':memory:');
for(const file of fs.readdirSync('drizzle').sort())sqlite.exec(fs.readFileSync('drizzle/'+file,'utf8'));
const DB={prepare(sql){const stmt=sqlite.prepare(sql);return {bind(...args){return {first:()=>stmt.get(...args),run:()=>stmt.run(...args)}}}}};
http.createServer(async(req,res)=>{try{let body='';for await(const chunk of req)body+=chunk;const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:body||undefined});const response=await worker.fetch(request,{DB});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}catch{res.writeHead(500);res.end()}}).listen(4179,'127.0.0.1',()=>console.log('MegaRace: http://127.0.0.1:4179'));
