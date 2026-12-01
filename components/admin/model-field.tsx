'use client';
import {useEffect,useRef,useState} from 'react';
import {ResourceUpload} from './resource-upload';
import {TextField} from './fields';
import {request,assetUrl,type Asset} from './model';
export function modelFormat(asset:Asset):'ply'|'sog'|'streamed-sog'{return asset.format==='directory'&&JSON.parse(asset.metadata).entry?.endsWith('lod-meta.json')?'streamed-sog':asset.format==='ply'?'ply':'sog';}
export function ModelField({label,value,onChange,onUse}:{label:string;value?:string;onChange?:(url:string)=>void;onUse:(a:Asset)=>void}){
 const [assets,setAssets]=useState<Asset[]>([]),[selected,setSelected]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const alive=useRef(true);
 async function refresh(){const assets=await request<Asset[]>('assets');if(alive.current)setAssets(assets);}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function act(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){if(alive.current)setError((e as Error).message);}finally{if(alive.current)setBusy(false);}}
 const ready=assets.filter(a=>a.status==='ready'&&['sog','ply','directory'].includes(a.format));
 return <section className="ad-model-field"><h4>{label}</h4>{value&&<p className="ad-current-resource">当前：{value}</p>}
 <details onToggle={e=>{if(e.currentTarget.open)refresh().catch(e=>setError(e.message));}}><summary>上传文件 / 选择已有资源</summary>
 <ResourceUpload images={false} onUploaded={a=>{setMessage('上传校验完成，可使用已选中的资源。');refresh().catch(e=>setError(e.message));if(a.status==='ready')setSelected(a.id);}}/>
 <label className="ad-field"><span>已校验的模型资源</span><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">请选择资源</option>{ready.map(a=><option key={a.id} value={a.id}>{a.name} · {(a.bytes/1e6).toFixed(1)} MB</option>)}</select></label>
 <div className="ad-inline"><button disabled={busy} onClick={()=>act(refresh)}>刷新资源</button><button disabled={busy||!ready.some(a=>a.id===selected)} onClick={()=>act(async()=>{const latest=await request<Asset[]>('assets');const a=latest.find(a=>a.id===selected&&a.status==='ready');if(!a)throw Error('资源尚未完成校验或已被删除，请刷新');if(alive.current){onUse(a);setMessage('已关联到草稿，请预览并保存。');}})}>使用所选资源</button></div>
 <p className="ad-image-status" role="status">{message}</p>{error&&<p className="ad-error" role="alert">{error}</p>}</details>
 {onChange&&<details><summary>手动填写模型链接</summary><TextField label={label+'地址'} value={value??''} onChange={onChange}/></details>}
 </section>;
}
