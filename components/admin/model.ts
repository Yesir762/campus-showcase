import {bindingSchema,versionSchema,type SceneBindings,type SceneDefinition,type SceneVersion} from '@/lib/scene-schema';
export type SceneRecord={id:string;draft:string;revision:number;published:string|null;position:number;hidden:number;archived:number};
export type Asset={id:string;name:string;format:string;status:string;bytes:number;metadata:string;createdAt:number};
export type Job={id:string;assetId:string;resultId:string|null;state:string;error:string|null;updatedAt:number};
export type Upload={id:string;assetId:string;key:string;bytes:number;parts:string};
export class AdminRequestError extends Error {
 constructor(public readonly status:number,operation:string,detail:string){super(`${operation} [${status}]：${detail}`);}
}

async function adminFetch(path:string,method:string,options:RequestInit={}){
 const url=`/api/admin/${path}`,operation=`${method} ${url}`;
 let response:Response;
 try{response=await fetch(url,{...options,method,headers:{'X-Admin-Request':'1',...options.headers}});}
 catch(error){throw Error(`${operation}：无法连接服务器`,{cause:error});}
 if(!response.ok){
  const result=await response.json().catch(()=>null) as {error?:string}|null;
  throw new AdminRequestError(response.status,operation,result?.error??(response.statusText||'服务器未返回错误详情'));
 }
 return response;
}
export async function request<T=unknown>(path:string,method='GET',data?:unknown):Promise<T>{
 const response=await adminFetch(path,method,data===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 return response.json().catch(()=>{throw new AdminRequestError(response.status,`${method} /api/admin/${path}`,'服务器未返回有效的 JSON');}) as Promise<T>;
}
export async function sendUploadPart(id:string,part:number,chunk:Blob){
 await adminFetch(`uploads/${id}/${part}`,'PUT',{body:chunk});
}
export async function uploadResumeKey(fingerprint:string){
 // Keep the same SHA-256 key on both browser transport paths for existing uploads.
 const hash=globalThis.crypto?.subtle
  ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint))),byte=>byte.toString(16).padStart(2,'0')).join('')
  : (await request<{hash:string}>('upload-fingerprint','POST',{fingerprint})).hash;
 return `campus-upload-${hash}`;
}
export function newId(prefix='item'){
 // Local editor identifiers are independent of the server's session and asset IDs.
 const bytes=crypto.getRandomValues(new Uint8Array(8));
 return `${prefix}-${Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('')}`;
}
export function defaultBinding(id:string):SceneBindings{return bindingSchema.parse({sceneVersion:id,transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]},camera:{minDistance:.2,maxDistance:100,initialViewId:'overview'},views:[{id:'overview',name:'默认视角',camera:[8,9,12],target:[0,0,0]}]});}
export function currentBinding(scene:SceneDefinition){return scene.activeVersion&&scene.bindings[scene.activeVersion]?scene.bindings[scene.activeVersion] as SceneBindings:null;}
export function currentVersion(scene:SceneDefinition):SceneVersion|null{return scene.activeVersion&&scene.versions[scene.activeVersion]?scene.versions[scene.activeVersion] as SceneVersion:null;}
export function assetUrl(asset:Asset){const meta=JSON.parse(asset.metadata);const path:string=meta.entry??meta.files?.[0]?.path??'model.sog';return `/api/assets/${asset.id}/${path.split('/').map(encodeURIComponent).join('/')}`;}
export function addVersion(scene:SceneDefinition,url:string,format:'ply'|'sog'|'streamed-sog',label:string,bytes?:number){const id=newId('v');scene.versions[id]=versionSchema.parse({label,status:'test',format,desktopUrl:url,mobileUrl:format==='sog'?url:null,poster:scene.poster,modelNotice:bytes?`模型约 ${(bytes/1e6).toFixed(1)} MB`:'点击后载入模型',updatedAt:new Date().toISOString().slice(0,10),mobileBytes:format==='sog'?bytes:undefined});scene.bindings[id]=defaultBinding(id);scene.activeVersion=id;scene.availability='ready';}
export function blankScene(id:string,title:string):SceneDefinition{return {id,title,summary:'',kind:'outdoor',mode:'orbit',availability:'pending',poster:'/campus-scan-placeholder.jpg',posterAlt:'场景封面',activeVersion:null,versions:{},bindings:{},content:[]};}
export const stageLabels:Record<string,string>={uploading:'上传中',uploaded:'待转换 / 校验',queued:'排队中',validating:'校验源文件',converting:'转换 SOG',succeeded:'已完成',failed:'失败',cancelled:'已取消',ready:'可使用'};
