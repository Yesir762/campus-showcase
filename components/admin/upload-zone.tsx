'use client';
import {useRef,useState,type ReactNode} from 'react';
import {UploadCloud} from 'lucide-react';
import {readDirectory,type Entry,type UploadFile} from './upload-directory';
export type {UploadFile} from './upload-directory';
export function UploadZone({label,accept,hint,busy=false,directory=false,onFiles,children}:{label:string;accept:string;hint:string;busy?:boolean;directory?:boolean;onFiles:(files:UploadFile[])=>void;children?:ReactNode}){
 const input=useRef<HTMLInputElement>(null),lock=useRef(false);const [drag,setDrag]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState('');
 const disabled=busy||reading;
 return <div className={`ad-image-drop${drag?' is-dragging':''}`} aria-label={label} aria-busy={disabled}
 onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect=disabled?'none':'copy';if(!disabled)setDrag(true);}}
 onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDrag(false);}}
 onDrop={async e=>{e.preventDefault();setDrag(false);if(disabled||lock.current)return;lock.current=true;setReading(true);setError('');
 // Capture entries synchronously: browsers clear the drag data store after this event.
 const files=Array.from(e.dataTransfer.files),entries=Array.from(e.dataTransfer.items).filter(i=>i.kind==='file').map(i=>i.webkitGetAsEntry?.() as Entry|null);
 try{if(directory){if(entries.length!==1||!entries[0]?.isDirectory)throw Error('请拖入一个完整文件夹；浏览器不支持时，请点击“选择文件夹”。');const result=await readDirectory(entries[0]);if(!result.length)throw Error('文件夹为空');onFiles(result);}else{if(entries.some(x=>x?.isDirectory))throw Error('请使用下方的文件夹上传区');if(files.length!==1)throw Error('请一次选择一个文件');onFiles(files.map(file=>({file,path:file.name})));}}
 catch(e){setError((e as Error).message);}finally{lock.current=false;setReading(false);}}}>
 {children}<UploadCloud size={22} aria-hidden="true"/><button type="button" className="ad-primary" disabled={disabled} onClick={()=>input.current?.click()}>{reading?'正在读取目录…':busy?'正在上传…':label}</button>
 <span>{directory?'或将完整文件夹拖到这里':'或将文件拖到这里'}</span><small>{hint}</small>
 <input hidden ref={input} type="file" accept={directory?undefined:accept} disabled={disabled} aria-label={label} {...(directory?{webkitdirectory:'',directory:'',multiple:true}:{})} onChange={e=>{const files=Array.from(e.target.files??[]).map(file=>({file,path:file.webkitRelativePath||file.name}));e.target.value='';setError('');if(files.length)onFiles(files);}}/>
 {error&&<p className="ad-error" role="alert">{error}</p>}
 </div>;
}
