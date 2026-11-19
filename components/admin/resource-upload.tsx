'use client';
import {useEffect,useRef,useState} from 'react';
import {request,sendUploadPart,uploadResumeKey,AdminRequestError,type Asset,type Upload} from './model';
import {UploadZone,type UploadFile} from './upload-zone';
export function ResourceUpload({onUploaded,images=true}:{onUploaded:(a:Asset)=>void;images?:boolean}){
 const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
 const lock=useRef(false),cancel=useRef(false),active=useRef(true),retry=useRef<UploadFile[]>([]),callback=useRef(onUploaded);callback.current=onUploaded;
 useEffect(()=>{active.current=true;return()=>{active.current=false;cancel.current=true;};},[]);
 async function upload(files:UploadFile[]){
  if(lock.current||!files.length)return;lock.current=true;cancel.current=false;retry.current=files;setBusy(true);setError('');setStatus('准备上传…');
  try{
   const directory=files.some(f=>f.path.includes('/'));
   if(!directory&&files.length!==1)throw Error('请一次上传一个模型或完整文件夹');
   if(files.length>5000)throw Error('目录最多包含 5000 个文件');
   if(!directory&&/\.zip$/i.test(files[0].path))throw Error('不能直接上传 ZIP。请先解压，单独上传高斯 PLY，或将完整的 SOG / Streamed SOG 目录拖到文件夹上传区。');
   if(!directory&&!new RegExp(images?'\\.(ply|sog|splat|ksplat|spz|png|jpe?g|webp)$':'\\.(ply|sog|splat|ksplat|spz)$','i').test(files[0].path))throw Error('不支持该文件格式');
   if(directory&&!files.some(f=>/(^|\/)(lod-meta|meta)\.json$/.test(f.path)))throw Error('文件夹必须包含 meta.json 或 lod-meta.json');
   if(files.some(f=>!f.file.size))throw Error('不能上传空文件');
   const manifest=files.map(f=>({path:f.path,bytes:f.file.size}));
   const fingerprint=JSON.stringify(files.map(f=>[f.path,f.file.size,f.file.lastModified]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
   const key=await uploadResumeKey(fingerprint);
   if(cancel.current)throw Error('已暂停，可点击重试或重新选择相同文件续传');
   let id=localStorage.getItem(key)??'',rows:Upload[]=[],partSize=8*1024*1024;
   if(id)rows=await request<Upload[]>(`uploads/${id}`);
   if(!rows.length){const result=await request<{id:string;partSize:number;uploads:Upload[]}>('assets','POST',{name:directory?files[0].path.split('/')[0]:files[0].file.name,files:manifest});id=result.id;rows=result.uploads;partSize=result.partSize;localStorage.setItem(key,id);}
   const total=files.reduce((n,f)=>n+f.file.size,0);let done=0;
   for(const {file,path} of files){const row=rows.find(r=>r.key===`assets/${id}/${path}`);if(!row)throw Error('续传路径不匹配，请重新选择原文件');const parts=JSON.parse(row.parts) as {partNumber:number}[];
    for(let n=0;n<Math.ceil(file.size/partSize);n++){
     if(cancel.current)throw Error('已暂停，可点击重试或重新选择相同文件续传');const chunk=file.slice(n*partSize,(n+1)*partSize);
     if(!parts.some(p=>p.partNumber===n+1)){for(let attempt=0;;attempt++){try{await sendUploadPart(row.id,n+1,chunk);break;}catch(e){if(attempt>=2||cancel.current||(e instanceof AdminRequestError&&e.status<500&&![408,429].includes(e.status)))throw e;}}}
     done+=chunk.size;if(active.current)setStatus(`${path} · ${Math.round(done/total*100)}% · ${(total/1e6).toFixed(1)} MB`);
    }
   }
   if(cancel.current)throw Error('已暂停，可重试完成校验');
   if(active.current)setStatus('校验文件与目录依赖…');await request(`assets/${id}/complete`,'POST',{});localStorage.removeItem(key);
   const assets=await request<Asset[]>('assets'),asset=assets.find(a=>a.id===id);if(!asset)throw Error('读取上传结果失败');
   if(active.current){setStatus(`${asset.name} · 上传完成${asset.status==='ready'?'，可选择使用':'，请转换或校验后使用'}`);retry.current=[];callback.current(asset);}
  }catch(e){if(active.current){setError((e as Error).message);setStatus('上传未完成，原有资源保持不变。');}}
  finally{lock.current=false;if(active.current)setBusy(false);}
 }
 return <div className="ad-resource-upload"><UploadZone label="选择本地文件" accept={'.ply,.sog,.splat,.ksplat,.spz'+(images?',.png,.jpg,.jpeg,.webp':'')} hint={'高斯 PLY、SOG、SPLAT、KSPLAT、SPZ'+(images?'、JPG、PNG、WebP':'')+' · 默认上限 2 GB（以服务端配置为准）'} busy={busy} onFiles={upload}/><UploadZone label="选择文件夹" accept="" directory hint="SOG / Streamed SOG · 保留相对路径 · 最多 5000 个文件" busy={busy} onFiles={upload}/><p className="ad-image-status" role="status">{status||'分片上传 · 失败可续传 · 保留源文件'}</p>{busy&&<button onClick={()=>{cancel.current=true;}}>暂停上传</button>}{error&&<><p className="ad-error" role="alert">{error}</p><button onClick={()=>upload(retry.current)}>重试上传</button></>}</div>;
}
