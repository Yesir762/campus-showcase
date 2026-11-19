'use client';
import {useEffect,useRef,useState} from 'react';
import {ResourceUpload} from './resource-upload';
import {TextField} from './fields';
import {request,assetUrl,stageLabels,type Asset,type Job} from './model';
export function modelFormat(asset:Asset):'ply'|'sog'|'streamed-sog'{return asset.format==='directory'&&JSON.parse(asset.metadata).entry?.endsWith('lod-meta.json')?'streamed-sog':asset.format==='ply'?'ply':'sog';}
export function ModelField({label,value,onChange,onUse}:{label:string;value?:string;onChange?:(url:string)=>void;onUse:(a:Asset)=>void}){
 const [assets,setAssets]=useState<Asset[]>([]),[jobs,setJobs]=useState<Job[]>([]),[selected,setSelected]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[pending,setPending]=useState<Asset|null>(null),[busy,setBusy]=useState(false);
 const alive=useRef(true);
 async function refresh(){const [a,j]=await Promise.all([request<Asset[]>('assets'),request<Job[]>('jobs')]);if(alive.current){setAssets(a);setJobs(j);}}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{if(!pending)return;const timer=setInterval(()=>refresh().catch(e=>{if(alive.current)setError(e.message);}),5000);return()=>clearInterval(timer);},[pending?.id]);
 async function act(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){if(alive.current)setError((e as Error).message);}finally{if(alive.current)setBusy(false);}}
 const ready=assets.filter(a=>a.status==='ready'&&['sog','ply','directory'].includes(a.format)),job=jobs.find(j=>j.assetId===pending?.id);
 return <section className="ad-model-field"><h4>{label}</h4>{value&&<p className="ad-current-resource">当前：{value}</p>}
 <details onToggle={e=>{if(e.currentTarget.open)refresh().catch(e=>setError(e.message));}}><summary>上传文件 / 选择已有资源</summary>
 <ResourceUpload images={false} onUploaded={a=>{setPending(a);setMessage('源文件已保存。完成校验或转换后，选择资源并应用。');refresh().catch(e=>setError(e.message));if(a.status==='ready')setSelected(a.id);}}/>
 {pending&&pending.status==='uploaded'&&!job&&<button disabled={busy} onClick={()=>act(async()=>{await request('jobs','POST',{assetId:pending.id});await refresh();})}>{pending.format==='sog'?'校验 SOG':'转为 SOG'}</button>}
 {job&&<div className="ad-conversion-status"><p role="status">{stageLabels[job.state]??job.state}{job.state==='queued'?' · 等待转换节点':''}</p>{job.error&&<p className="ad-error">{job.error}</p>}{['failed','cancelled'].includes(job.state)?<button disabled={busy} onClick={()=>act(async()=>{await request(`jobs/${job.id}/retry`,'POST',{});await refresh();})}>重试转换</button>:job.state!=='succeeded'?<button disabled={busy} onClick={()=>act(async()=>{await request(`jobs/${job.id}/cancel`,'POST',{});await refresh();})}>取消转换</button>:<button onClick={()=>{setSelected(job.resultId??pending!.id);}}>选择转换结果</button>}</div>}
 <label className="ad-field"><span>已校验的模型资源</span><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">请选择资源</option>{ready.map(a=><option key={a.id} value={a.id}>{a.name} · {(a.bytes/1e6).toFixed(1)} MB</option>)}</select></label>
 <div className="ad-inline"><button disabled={busy} onClick={()=>act(refresh)}>刷新资源</button><button disabled={busy||!ready.some(a=>a.id===selected)} onClick={()=>act(async()=>{const latest=await request<Asset[]>('assets');const a=latest.find(a=>a.id===selected&&a.status==='ready');if(!a)throw Error('资源尚未完成校验或已被删除，请刷新');if(alive.current){onUse(a);setMessage('已关联到草稿，请预览并保存。');}})}>使用所选资源</button></div>
 <p className="ad-image-status" role="status">{message}</p>{error&&<p className="ad-error" role="alert">{error}</p>}</details>
 {onChange&&<details><summary>手动填写模型链接</summary><TextField label={label+'地址'} value={value??''} onChange={onChange}/></details>}
 </section>;
}
