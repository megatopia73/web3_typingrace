// A low-resolution raster keeps the skyline, asphalt and bodywork on one pixel grid.
export function drawCircuit(canvas){
const ctx=canvas.getContext('2d');
canvas.width=780;canvas.height=230;
let seed=47;
function rand(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
function rect(x,y,w,h,c){ctx.fillStyle=c;ctx.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h))}
function poly(points,c){ctx.fillStyle=c;ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.fill()}
function line(x,y,a,b,c,w=1){ctx.strokeStyle=c;ctx.lineWidth=w;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke()}
const sky=ctx.createLinearGradient(0,0,0,152);sky.addColorStop(0,'#211833');sky.addColorStop(.5,'#59335f');sky.addColorStop(1,'#cf678b');rect(0,0,780,170,sky);
for(let i=0;i<120;i++)rect(rand()*780,rand()*90,rand()*2+1,1,'#bb94ce');
for(let y=-39;y<39;y++){if(y>0&&y%6<2)continue;const w=Math.sqrt(39*39-y*y);rect(626-w,58+y,w*2,1,y<-7?'#e8acd0':'#d788ad')}
for(let layer=0;layer<2;layer++){let x=0;while(x<780){let w=9+rand()*24,h=9+rand()*(layer?73:92),base=layer?145:122,top=base-h;rect(x,top,w,h,layer?'#26253c':'#493451');if(rand()>.6){rect(x+3,top-4,w-8,5,'#3b2d48');line(x+w/2,top,x+w/2,top-12,'#453246')}for(let a=3;a<w-2;a+=5)for(let b=4;b<h;b+=6)if(rand()>.47)rect(x+a,top+b,2,2,layer?(rand()>.6?'#d58caa':'#68567a'):'#805476');x+=w+2}}
rect(0,140,780,90,'#262536');rect(0,142,780,2,'#a2749c');rect(0,147,780,3,'#403749');
for(let i=0;i<84;i++){let y=152+rand()*79,x=rand()*780;line(x,y,x+rand()*36+3,y-1,rand()>.7?'#514357':'#343040')}
poly([[0,223],[780,151],[780,153],[0,230]],'#806482');poly([[222,230],[780,163],[780,165],[259,230]],'#68566b');
for(let i=0;i<9;i++){let x=330+i*55;rect(x,133,2,10,'#141723');rect(x-4,132,9,2,'#db9bb3')}
// Three-quarter front view with a deep sill, far fender and raked windshield.
ctx.save();ctx.translate(421,102);ctx.scale(.98,.98);
poly([[14,86],[87,65],[277,61],[330,75],[300,88],[85,108],[22,104]],'#17151f');
function wheel(x,y,rx,ry){for(const [s,c] of [[1,'#13121c'],[.76,'#484258'],[.59,'#171923'],[.28,'#8a8796']]){ctx.beginPath();ctx.ellipse(x,y,rx*s,ry*s,-.12,0,Math.PI*2);ctx.fillStyle=c;ctx.fill()}for(let i=0;i<7;i++){let a=i*Math.PI*2/7;line(x,y,x+Math.cos(a)*rx*.59,y+Math.sin(a)*ry*.59,'#82778b',1.8)}}
wheel(158,84,16,20);wheel(290,60,12,16);
poly([[10,76],[25,65],[74,51],[122,41],[154,17],[175,12],[224,10],[245,13],[271,29],[300,32],[308,42],[304,56],[301,60],[298,48],[289,45],[282,51],[278,65],[175,88],[172,71],[165,64],[155,64],[146,73],[142,88],[115,96],[37,101],[12,94]],'#86bb42');
poly([[11,76],[74,54],[126,43],[193,39],[210,45],[154,57],[118,77],[59,84]],'#c7ef70');
poly([[38,70],[90,52],[143,45],[116,55],[80,70]],'#e4ff9f');
poly([[124,42],[155,20],[177,15],[222,13],[193,35],[181,40]],'#191c2a');
poly([[135,39],[160,21],[176,18],[205,16],[183,34]],'#514866');
poly([[138,37],[164,20],[183,18],[161,31]],'#867397');
poly([[195,36],[225,15],[239,17],[261,29],[235,32]],'#191b26');
poly([[204,32],[225,18],[234,18],[240,26]],'#696078');
poly([[247,19],[266,29],[256,29]],'#8a8093');
poly([[185,43],[270,32],[292,33],[274,43],[197,59],[172,68],[167,60]],'#a2d253');
poly([[177,70],[267,46],[276,43],[266,59],[178,81]],'#416032');
poly([[186,69],[252,50],[253,53],[180,76]],'#182c27');
poly([[175,85],[276,62],[276,66],[175,90]],'#18221f');
poly([[11,77],[54,83],[120,75],[139,65],[132,83],[116,93],[38,98],[13,91]],'#729345');
poly([[16,79],[45,82],[54,85],[20,84]],'#fcf9bf');
poly([[84,81],[123,73],[132,68],[126,76],[92,85]],'#f6ffc8');
poly([[19,87],[44,89],[52,94],[22,92]],'#252934');
poly([[57,90],[88,87],[83,93],[56,96]],'#1a242b');
poly([[96,86],[125,79],[119,87],[94,92]],'#22232b');
poly([[12,93],[37,99],[115,94],[141,85],[139,91],[113,98],[36,104],[10,97]],'#282832');
poly([[12,96],[38,102],[112,97],[109,99],[36,105],[12,99]],'#bec98b');
poly([[185,41],[184,35],[193,33],[201,35],[199,39]],'#bfea67');
line(231,38,219,45,'#596d3d');line(219,45,212,63,'#596d3d');rect(231,36,7,2,'#434e38');
poly([[273,30],[290,26],[301,26],[300,29],[283,33]],'#24242d');ctx.restore();

}
