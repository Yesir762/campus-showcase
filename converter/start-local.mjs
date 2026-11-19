import {loadEnvFile} from 'node:process';
import {existsSync, mkdirSync, chmodSync, statSync, renameSync, appendFileSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createServer,createConnection} from 'node:net';
import {spawn} from 'node:child_process';
import {parseEnv} from 'node:util';

const localSite=process.argv.includes('--local-site');
const lockPort=localSite?17864:17863;
if(process.argv.includes('--stop')){
 await new Promise(resolve=>{
  const socket=createConnection({port:lockPort,host:'127.0.0.1'},()=>socket.end('stop\n'));
  socket.setTimeout(3000,()=>socket.destroy());
  socket.on('error',()=>console.log('没有检测到本机转换服务。'));
  socket.on('close',resolve);
 });
 process.exit(0);
}
const root=fileURLToPath(new URL('.',import.meta.url));
process.chdir(root);
process.umask(0o077);
const config=localSite?join(root,'..','.dev.vars'):join(root,'.env');
if(!existsSync(config)){console.error(localSite?'缺少项目根目录的 .dev.vars，请配置本地 CONVERTER_TOKEN。':'缺少 converter/.env，请配置 SITE_URL 和 CONVERTER_TOKEN。');process.exit(1);}
const workerEnv={...process.env};
if(localSite){
 const port=Number(process.env.CAMPUS_LOCAL_PORT??5173);
 if(!Number.isInteger(port)||port<1||port>65535){console.error('CAMPUS_LOCAL_PORT 必须是有效的端口号。');process.exit(1);}
 const {CONVERTER_TOKEN,CONVERSION_TIMEOUT_MS}=parseEnv(readFileSync(config,'utf8'));
 Object.assign(workerEnv,{SITE_URL:`http://127.0.0.1:${port}`,CONVERTER_TOKEN,NODE_NAME:'campus-lan-local'});
 delete workerEnv.SITE_SERVICE_TOKEN;
 delete workerEnv.CONVERSION_TIMEOUT_MS;
 if(CONVERSION_TIMEOUT_MS)workerEnv.CONVERSION_TIMEOUT_MS=CONVERSION_TIMEOUT_MS;
}else{
 chmodSync(config,0o600);
 loadEnvFile(config);
 Object.assign(workerEnv,process.env);
}
if(!workerEnv.SITE_URL||!workerEnv.CONVERTER_TOKEN){console.error('配置不完整：需要站点地址和 CONVERTER_TOKEN。');process.exit(1);}
if(!existsSync(join(root,'node_modules/@playcanvas/splat-transform/bin/cli.mjs'))){console.error('缺少转换依赖，请在 converter 目录执行 npm ci。');process.exit(1);}
// An OS-held loopback socket prevents duplicate launchers, including after crashes.
let stopService;
const lock=createServer(socket=>{socket.setTimeout(2000,()=>socket.destroy());socket.once('data',data=>{if(String(data)==='stop\n')stopService?.();socket.end();});});
lock.on('error',error=>{console.error(error.code==='EADDRINUSE'?`转换服务已启动，或本机端口 ${lockPort} 已被占用；请检查现有终端。`:`启动失败：${error.code}`);process.exitCode=1;});
lock.listen(lockPort,'127.0.0.1',()=>{
 const logs=join(root,'.runtime');mkdirSync(logs,{recursive:true,mode:0o700});
 const log=join(logs,localSite?'converter-lan.log':'converter.log');
 if(existsSync(log)&&statSync(log).size>5*1024*1024)renameSync(log,`${log}.1`);
 const write=(stream,data)=>{const line=`[${new Date().toISOString()}] ${String(data).replaceAll(workerEnv.CONVERTER_TOKEN,'[REDACTED]')}`;stream.write(line);appendFileSync(log,line,{mode:0o600});};
 write(process.stdout,`连接 ${workerEnv.SITE_URL}；节点 ${workerEnv.NODE_NAME??'converter-1'}\n日志：${log}\n按 Ctrl+C 停止。\n`);
 const child=spawn(process.execPath,['worker.mjs'],{cwd:root,env:workerEnv,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',data=>write(process.stdout,data));child.stderr.on('data',data=>write(process.stderr,data));
 let stopping=false;
 const stop=()=>{if(stopping)return;stopping=true;write(process.stdout,'正在停止，等待当前处理清理…\n');child.kill('SIGTERM');};
 stopService=stop;
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 child.on('error',error=>write(process.stderr,`无法启动转换进程：${error.code}\n`));
 child.on('close',(code,signal)=>{write(process.stdout,`转换服务已停止（${signal??code}）。\n`);lock.close();process.exitCode=code??(stopping?0:1);});
});
