// Isolated protocol test: no production credentials or requests.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const properties=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
const header=Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 512\n'+properties.map(p=>'property float '+p+'\n').join('')+'end_header\n');
const vertices=Buffer.alloc(512*14*4);
for(let i=0;i<512;i++){const a=i*2.399963,z=1-2*(i+.5)/512,r=Math.sqrt(1-z*z);[r*Math.cos(a),z,r*Math.sin(a),1,.2,-.5,3,-3,-3,-3,1,0,0,0].forEach((value,j)=>vertices.writeFloatLE(value,(i*14+j)*4));}
const source=Buffer.concat([header,vertices]);
let initialBlocked=false,claimed=false,completed=false,uploaded=Buffer.alloc(0),phases=[];
let resolveDone;const done=new Promise(resolve=>resolveDone=resolve);
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const b of req)chunks.push(b);const body=Buffer.concat(chunks);
 assert.equal(req.headers.authorization,'Bearer local-verification-only');
 res.setHeader('Content-Type','application/json');let output={ok:true};
 if(req.url==='/api/converter/claim'){
  if(!initialBlocked){initialBlocked=true;res.statusCode=403;res.end(JSON.stringify({error:'Temporary edge restriction'}));return;}
  output=claimed?{job:null}:{job:{id:'local-test',lease:'test-lease'},asset:{format:'ply',name:'local-test.ply',bytes:source.length}};claimed=true;
 }else if(req.url==='/api/converter/source/local-test'){res.end(source);return;}
 else if(req.url==='/api/converter/heartbeat/local-test'){phases.push(JSON.parse(body).state);}
 else if(req.url==='/api/converter/output/local-test'){output={uploads:[{id:'output'}],partSize:5*1024*1024};}
 else if(req.url==='/api/converter/part/local-test/output/1'){uploaded=body;}
 else if(req.url==='/api/converter/complete/local-test'){
  const data=JSON.parse(body);assert.equal(data.points,512);assert.equal(data.sha256,createHash('sha256').update(uploaded).digest('hex'));assert(uploaded.length>0);completed=true;resolveDone();
 }else {res.statusCode=500;output={error:`Unexpected request: ${req.url}`};}
 res.end(JSON.stringify(output));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const child=spawn(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url))],{env:{...process.env,SITE_URL:`http://127.0.0.1:${server.address().port}`,CONVERTER_TOKEN:'local-verification-only'},stdio:['ignore','pipe','pipe']});
let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
const closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
let timeout;
try{
 await Promise.race([done,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Worker test timeout: '+output)),30000);})]);
 assert(completed);assert(phases.includes('converting'));
 child.kill('SIGINT');const exit=await closed;assert.equal(exit.code,0);
 console.log('PASS: 403 recovery, real PLY → SOG, upload protocol, point count, SHA-256, clean SIGINT shutdown.');
}finally{clearTimeout(timeout);if(child.exitCode===null)child.kill('SIGTERM');await new Promise(resolve=>server.close(resolve));}
