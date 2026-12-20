import {build} from 'esbuild';
import fs from 'node:fs';
await build({entryPoints:['app/main.jsx'],outfile:'public/game.js',bundle:true,minify:true,jsx:'automatic',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
const css=fs.readFileSync('app/theme.css','utf8'),js=fs.readFileSync('public/game.js','utf8');
const doc=(style,script)=>'<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0a1010"><title>MegaRace | Typing circuit</title>'+style+'</head><body><div id="root"></div>'+script+'</body></html>';
fs.writeFileSync('public/theme.css',css);
fs.writeFileSync('public/index.html',doc('<link rel="stylesheet" href="/theme.css">','<script src="/game.js"></script>'));
fs.writeFileSync('MegaRace.html',doc('<style>'+css+'</style>','<script>'+js.replace(/<\/script/gi,'<\\/script')+'</script>'));
