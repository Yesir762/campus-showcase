import {mkdtemp,rm,stat,open} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const base=process.env.SITE_URL?.replace(/\/$/,''),token=process.env.CONVERTER_TOKEN;
if(!base||!token)throw Error('Configure SITE_URL and CONVERTER_TOKEN');
if(!base.startsWith('https://')&&!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base))throw Error('SITE_URL requires HTTPS outside local development');
const cli=fileURLToPath(new URL('./node_modules/@playcanvas/splat-transform/bin/cli.mjs',import.meta.url));
const shutdown=new AbortController();
const stop=()=>shutdown.abort(Error('本机转换服务已停止'));
process.once('SIGINT',stop);process.once('SIGTERM',stop);
const pause=ms=>new Promise(resolve=>{if(shutdown.signal.aborted)return resolve();const done=()=>{clearTimeout(timer);shutdown.signal.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,ms);shutdown.signal.addEventListener('abort',done,{once:true});});
async function api(path,{method='POST',data,lease,body,signal}={}){
 const response=await fetch(`${base}/api/converter/${path}`,{method,redirect:'error',signal:AbortSignal.any([shutdown.signal,signal??AbortSignal.timeout(60000)]),headers:{Authorization:`Bearer ${token}`,'X-Converter-Node':process.env.NODE_NAME??'converter-1',...(lease?{'X-Job-Lease':lease}:{}),...(data?{'Content-Type':'application/json'}:{})},body:body??(data?JSON.stringify(data):undefined)});
 if(!response.ok){const value=await response.json().catch(()=>({error:`HTTP ${response.status}`}));throw Object.assign(Error(value.error),{status:response.status});}return response;
}
function command(args,signal){return new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,[cli,'--gpu','cpu','--max-workers','2',...args],{signal,stdio:['ignore','pipe','pipe']});let out='',err='',failure;
 child.stdout.on('data',data=>{out=(out+data).slice(-65536);});child.stderr.on('data',data=>{err=(err+data).slice(-4096);});child.on('error',error=>{failure=error;});child.on('close',code=>failure?reject(failure):code===0?resolve(out):reject(Error(`转换工具退出 ${code}: ${err}`)));
});}
async function info(file,signal){const out=await command([file,'--info','json','null'],signal);const start=out.indexOf('{'),end=out.lastIndexOf('}');const value=JSON.parse(out.slice(start,end+1));if(!value.gaussian||!Number.isSafeInteger(value.numGaussians)||value.numGaussians<1)throw Error('源文件不是有效的高斯模型');return value;}
async function execute(job,asset){
 const directory=await mkdtemp(join(tmpdir(),'campus-convert-')),controller=new AbortController();let phase='validating',heartbeatRunning=false;
 const onStop=()=>controller.abort(shutdown.signal.reason);shutdown.signal.addEventListener('abort',onStop,{once:true});
 console.log(JSON.stringify({job:job.id,state:phase}));
 const timer=setTimeout(()=>controller.abort(Error('转换超过时间限制')),Number(process.env.CONVERSION_TIMEOUT_MS??3600000));
 const interval=setInterval(async()=>{if(heartbeatRunning)return;heartbeatRunning=true;try{await api(`heartbeat/${job.id}`,{data:{state:phase},lease:job.lease,signal:controller.signal});}catch(e){controller.abort(e);}finally{heartbeatRunning=false;}},20000);
 try{
  const input=join(directory,`source.${asset.format}`),output=join(directory,'model.sog');
  const source=await api(`source/${job.id}`,{method:'GET',lease:job.lease,signal:controller.signal});let downloaded=0;
  const checked=async function*(stream){for await(const data of stream){downloaded+=data.byteLength;if(downloaded>asset.bytes)throw Error('源文件超过声明大小');yield data;}};
  await pipeline(checked(Readable.fromWeb(source.body)),createWriteStream(input),{signal:controller.signal});if(downloaded!==asset.bytes)throw Error('源文件下载不完整');
  const sourceInfo=await info(input,controller.signal);phase='converting';console.log(JSON.stringify({job:job.id,state:phase}));await api(`heartbeat/${job.id}`,{data:{state:phase},lease:job.lease});
  let result=input;if(asset.format!=='sog'){await command(['--overwrite',input,output],controller.signal);result=output;}
  const resultInfo=await info(result,controller.signal);if(resultInfo.numGaussians!==sourceInfo.numGaussians)throw Error('转换前后高斯点数不一致');
  const hash=createHash('sha256');for await(const data of createReadStream(result))hash.update(data);
  phase='uploading';console.log(JSON.stringify({job:job.id,state:phase}));const bytes=(await stat(result)).size;
  const upload=await (await api(`output/${job.id}`,{lease:job.lease,data:{name:`${asset.name.replace(/\.[^.]+$/,'')}.sog`,bytes}})).json();
  const file=await open(result,'r');try{for(const u of upload.uploads){for(let index=0;index<Math.ceil(bytes/upload.partSize);index++){
   const buffer=Buffer.alloc(Math.min(upload.partSize,bytes-index*upload.partSize));let read=0;while(read<buffer.length){const next=await file.read(buffer,read,buffer.length-read,index*upload.partSize+read);if(!next.bytesRead)throw Error('产物读取不完整');read+=next.bytesRead;}
   await api(`part/${job.id}/${u.id}/${index+1}`,{method:'PUT',lease:job.lease,body:buffer,signal:controller.signal});
  }}}finally{await file.close();}
  await api(`complete/${job.id}`,{lease:job.lease,data:{sha256:hash.digest('hex'),points:resultInfo.numGaussians,converter:'@playcanvas/splat-transform@3.8.0'}});
  console.log(JSON.stringify({job:job.id,state:'succeeded',points:resultInfo.numGaussians,bytes}));
 }catch(error){console.error(JSON.stringify({job:job.id,error:error.message}));if(!shutdown.signal.aborted)await api(`fail/${job.id}`,{lease:job.lease,data:{error:error.message}}).catch(()=>{});}
 finally{shutdown.signal.removeEventListener('abort',onStop);clearTimeout(timer);clearInterval(interval);controller.abort();await rm(directory,{recursive:true,force:true});}
}
let connected=false;
while(!shutdown.signal.aborted){try{
 const {job,asset}=await (await api('claim',{data:{node:process.env.NODE_NAME??'converter-1'}})).json();
 if(!connected){console.log(JSON.stringify({state:'online',message:'节点已连接，等待转换任务'}));connected=true;}
 if(job){if(!shutdown.signal.aborted)await execute(job,asset);}else await pause(10000);
}catch(error){if(shutdown.signal.aborted)break;connected=false;if(error.status===403)console.error('站点返回 403，可能是网络访问限制；保持重试，请检查当前网络。');console.error(JSON.stringify({error:error.message,cause:error.cause?.code}));if(error.status===401){console.error('转换认证失败，请检查节点与目标网站配置的 CONVERTER_TOKEN 是否一致。');process.exitCode=1;break;}await pause(10000);}}
