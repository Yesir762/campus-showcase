'use client';
import {useEffect,useState} from 'react';
import {request,assetUrl,stageLabels,type Asset} from './model';
import {ResourceUpload} from './resource-upload';
export function AssetsPanel({onUse,onMessage}:{onUse:(a:Asset)=>void;onMessage:(m:string)=>void}){
 const [assets,setAssets]=useState<Asset[]>([]),[health,setHealth]=useState<{storage:{bytes:number;count:number}}|null>(null);
 const refresh=async()=>{const [a,h]=await Promise.all([request<Asset[]>('assets'),request<NonNullable<typeof health>>('health')]);setAssets(a);setHealth(h);};
 useEffect(()=>{refresh().catch(e=>onMessage(e.message));const timer=setInterval(()=>refresh().catch(()=>{}),5000);return()=>{clearInterval(timer);};},[]);
 const act=async(path:string,method='POST',data?:unknown)=>{try{await request(path,method,data);await refresh();}catch(e){onMessage((e as Error).message);}};
 return <div className="ad-assets"><div className="ad-panel-title"><div><p className="ad-eyebrow">RESOURCE LIBRARY</p><h2>模型与资源</h2></div><span>{health?`${health.storage.count} 项 · ${(health.storage.bytes/1e9).toFixed(2)} GB`:''}</span></div><div className="ad-upload"><h3>上传模型或图片</h3><p>支持高斯 PLY、SOG、SOG 目录和图片。通过校验后可用于场景。</p><ResourceUpload onUploaded={()=>{refresh().catch(e=>onMessage(e.message));}}/></div>
 <div className="ad-resource-list">{assets.map(a=>{const meta=JSON.parse(a.metadata);return <article key={a.id}><div className="ad-file-icon">{a.format.toUpperCase()}</div><div className="ad-resource-copy"><h3>{a.name}</h3><p>{stageLabels[a.status]??a.status} · {(a.bytes/1e6).toFixed(2)} MB{meta.points?` · ${meta.points.toLocaleString()} 点`:''}</p><small>{meta.converter??a.id}</small></div><div className="ad-inline">{a.status==='uploaded'&&a.format==='sog'&&<button onClick={()=>act(`assets/${a.id}/revalidate`,'POST',{})}>重新校验 SOG</button>}{a.status==='ready'&&<><button onClick={()=>onUse(a)}>用于当前场景</button><a href={assetUrl(a)} download={a.name}>下载</a></>}<button className="ad-danger" onClick={()=>{if(confirm('删除该资源？被草稿或历史版本引用的资源无法删除。'))act(`assets/${a.id}`,'DELETE');}}>删除</button></div></article>;})}{!assets.length&&<p className="ad-empty">上传第一个模型，建立你的三维资源库。</p>}</div>
 </div>;
}
