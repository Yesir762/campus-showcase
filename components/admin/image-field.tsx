'use client';
import {useEffect,useRef,useState} from 'react';
import {UploadZone} from './upload-zone';
import {request,sendUploadPart,type Upload} from './model';
import {TextField} from './fields';

export function ImageField({value,onChange,label='热点图片'}:{label?:string;value:string;onChange:(url:string)=>void}){
 const active=useRef(true),locked=useRef(false),retry=useRef<File[]>([]);
 const latestChange=useRef(onChange);latestChange.current=onChange;
 const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 async function upload(files:File[]){
  if(locked.current||!files.length)return;
setError('');setStatus('');
  if(files.length!==1){setError('请一次选择或拖入一张图片。');return;}
  const file=files[0];
  if(!/\.(png|jpe?g|webp)$/i.test(file.name)){setError('请选择 JPG、PNG 或 WebP 图片。');return;}
  if(!file.size||file.size>20*1024*1024){setError('图片不能为空，且不能超过 20 MB。');return;}
  retry.current=files;locked.current=true;setBusy(true);setStatus('正在准备上传…');
  try{
   // Decode before creating an asset; the server also validates file signatures.
   const preview=URL.createObjectURL(file);
   try{await new Promise<void>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve();img.onerror=()=>reject(Error('无法读取图片，请选择完整有效的图片文件。'));img.src=preview;});}finally{URL.revokeObjectURL(preview);}
   if(!active.current)return;
   const result=await request<{id:string;partSize:number;uploads:Upload[]}>('assets','POST',{name:file.name,files:[{path:file.name,bytes:file.size}]});
   const row=result.uploads[0];if(!row)throw Error('无法创建上传，请重试。');
   for(let offset=0,part=1;offset<file.size;offset+=result.partSize,part++){
    if(!active.current)return;
    const chunk=file.slice(offset,offset+result.partSize);
    await sendUploadPart(row.id,part,chunk);
    if(active.current)setStatus(`正在上传 · ${Math.round((offset+chunk.size)/file.size*100)}%`);
   }
   if(!active.current)return;
   setStatus('正在校验图片…');
   const completed=await request<{status:string}>(`assets/${result.id}/complete`,'POST',{});
   if(completed.status!=='ready')throw Error('图片未通过校验，请重试。');
   if(active.current){latestChange.current(`/api/assets/${result.id}/${encodeURIComponent(file.name)}`);setStatus('上传完成，请保存草稿或发布。');}
  }catch(e){if(active.current){setError((e as Error).message);setStatus('');}}
  finally{locked.current=false;if(active.current)setBusy(false);}
 }
 return <section className="ad-image-field" aria-label={label}>
  <span className="ad-image-label">{label}</span>
  <UploadZone label="选择本地图片" accept=".jpg,.jpeg,.png,.webp" hint="JPG、PNG、WebP · 最大 20 MB" busy={busy} onFiles={files=>upload(files.map(f=>f.file))}>
   {value&&<img className="ad-image-preview" src={value} alt={`${label}预览`}/>}
  </UploadZone>
  <p className="ad-image-status" role="status">{status}</p>
  {error&&<><p className="ad-error" role="alert">{error}</p>{retry.current.length>0&&<button disabled={busy} onClick={()=>upload(retry.current)}>重试上传</button>}</>}
  <details><summary>手动填写图片地址</summary><TextField label="图片地址" value={value} onChange={onChange}/></details>
 </section>;
}
