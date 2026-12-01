import {env} from '@/lib/runtime/bindings';
import {bucket,db,one,all,run,type AssetRow} from './store';
import {uid,now,HttpError,safePath,fileFormat,validateSourceHeader} from './security';
import {sogManifest,validateSogArchive} from './sog-archive';
import {dependencyPaths} from './validation';
export const PART_SIZE=8*1024*1024;
type Upload={id:string;assetId:string;uploadId:string;key:string;bytes:number;parts:string;createdAt:number};
export async function createUpload(input:{name:string;files:{path:string;bytes:number}[]},allowStandaloneManifest=false){
 if(!input.name?.trim()||!input.files?.length||input.files.length>5000)throw new HttpError(400,'请提供文件名和文件列表（最多 5000 个）');
 const total=input.files.reduce((n,f)=>n+f.bytes,0),max=Number(env.MAX_SOURCE_BYTES??2147483648);
 if(!Number.isSafeInteger(total)||total<=0||total>max)throw new HttpError(413,`资源超过上传大小限制 ${max} 字节`);
 const declaredFormat=input.files.length===1&&!input.files[0].path.includes('/')?fileFormat(input.files[0].path):'directory';
 if(declaredFormat==='json'&&!allowStandaloneManifest)throw new HttpError(400,'请上传完整的 SOG 目录');
 const paths=new Set<string>();for(const f of input.files){safePath(f.path);fileFormat(f.path);if(!Number.isSafeInteger(f.bytes)||f.bytes<=0||paths.has(f.path))throw new HttpError(400,'文件大小或路径无效');paths.add(f.path);}
 const directory=input.files.length>1||input.files[0].path.includes('/');
 if(directory&&!input.files.some(f=>/(^|\/)(lod-meta|meta)\.json$/.test(f.path)))throw new HttpError(400,'目录必须包含 meta.json 或 lod-meta.json');
 const id=uid(),key=`assets/${id}/`,created=now();
 await run('INSERT INTO assets (id,name,format,status,bytes,key,metadata,createdAt) VALUES (?,?,?,?,?,?,?,?)',id,input.name,declaredFormat,'uploading',total,key,JSON.stringify({files:input.files}),created);
 try{
  for(const file of input.files){const objectKey=key+file.path;const multi=await bucket().createMultipartUpload(objectKey);await run('INSERT INTO uploads (id,assetId,uploadId,key,bytes,parts,createdAt) VALUES (?,?,?,?,?,?,?)',uid(),id,multi.uploadId,objectKey,file.bytes,'[]',created);}
 }catch(e){await run("UPDATE assets SET status='failed' WHERE id=?",id);throw e;}
 return {id,partSize:PART_SIZE,uploads:await all<Upload>('SELECT * FROM uploads WHERE assetId=?',id)};
}
export async function uploadPart(req:Request,id:string,part:number){
 const u=await one<Upload>('SELECT * FROM uploads WHERE id=?',id);if(!u)throw new HttpError(404,'上传不存在');
 const a=await one<AssetRow>('SELECT * FROM assets WHERE id=?',u.assetId);if(a?.status!=='uploading')throw new HttpError(409,'上传已结束');
 const count=Math.ceil(u.bytes/PART_SIZE);if(!Number.isInteger(part)||part<1||part>count)throw new HttpError(400,'分片编号无效');
 if(!req.body)throw new HttpError(400,'缺少分片内容');const reader=req.body.getReader(),chunks:Uint8Array[]=[];let length=0;
 for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>PART_SIZE){await reader.cancel();throw new HttpError(413,'分片过大');}chunks.push(value);}
 const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}if(bytes.byteLength!==(part===count?u.bytes-(count-1)*PART_SIZE:PART_SIZE))throw new HttpError(400,'分片长度不匹配');
 const result=await bucket().resumeMultipartUpload(u.key,u.uploadId).uploadPart(part,bytes);
 // Merge at write time so concurrent parts cannot erase each other's receipts.
 await run(`UPDATE uploads SET parts=(
  SELECT json_group_array(json(value)) FROM (
   SELECT value FROM json_each(uploads.parts) WHERE json_extract(value,'$.partNumber')!=?
   UNION ALL SELECT ?
  )
 ) WHERE id=?`,part,JSON.stringify(result),id);return result;
}
async function checkBundledSog(key:string,size:number){
 return validateSogArchive(size,async(offset,length)=>{
  const part=await bucket().get(key,{range:{offset,length}});
  if(!part)throw new HttpError(422,'SOG 文件不存在');
  return new Uint8Array(await part.arrayBuffer());
 });
}

export async function revalidateSog(id:string){
 const asset=await one<AssetRow>('SELECT * FROM assets WHERE id=?',id);
 if(!asset)throw new HttpError(404,'资源不存在');
 if(asset.status==='ready'&&asset.format==='sog')return {id,status:'ready'};
 if(asset.format!=='sog'||asset.status!=='uploaded')throw new HttpError(409,'仅可校验已上传的 SOG 文件');
 const meta=JSON.parse(asset.metadata),file=meta.files?.[0];
 if(!file||file.bytes!==asset.bytes)throw new HttpError(422,'SOG 文件记录无效');
 meta.points=await checkBundledSog(asset.key+safePath(file.path),asset.bytes);
 const result=await run("UPDATE assets SET status='ready',metadata=? WHERE id=? AND status='uploaded'",JSON.stringify(meta),id);
 if(!result.meta.changes)throw new HttpError(409,'资源状态已变化，请刷新');
 return {id,status:'ready'};
}

export async function finishUpload(id:string){
 const asset=await one<AssetRow>('SELECT * FROM assets WHERE id=?',id);if(!asset)throw new HttpError(404,'资源不存在');if(asset.status!=='uploading')return asset;
 const rows=await all<Upload>('SELECT * FROM uploads WHERE assetId=?',id),meta=JSON.parse(asset.metadata);
 if(!rows.length||rows.length!==meta.files.length)throw new HttpError(409,'上传记录不完整');
 for(const row of rows){
  const parts=JSON.parse(row.parts);if(parts.length!==Math.ceil(row.bytes/PART_SIZE))throw new HttpError(409,'仍有文件分片未上传完成');
  if(!await bucket().head(row.key))await bucket().resumeMultipartUpload(row.key,row.uploadId).complete(parts);
  const head=await bucket().get(row.key,{range:{offset:0,length:Math.min(row.bytes,262144)}});if(!head)throw new HttpError(422,'文件未保存完整');
  const path=row.key.slice(asset.key.length),bytes=new Uint8Array(await head.arrayBuffer());validateSourceHeader(path,bytes,row.bytes);
  if(asset.format==='sog')meta.points=await checkBundledSog(row.key,row.bytes);
  const file=meta.files.find((f:{path:string})=>f.path===path);if(path.endsWith('.json')){const manifest=JSON.parse(new TextDecoder().decode(bytes));
   if(/(^|\/)lod-meta\.json$/.test(path)&&(!Number.isSafeInteger(manifest.count)||manifest.count<=0||!Array.isArray(manifest.filenames)||!manifest.filenames.length||!manifest.tree))throw new HttpError(422,'Streamed SOG 清单结构无效');
   if(/(^|\/)meta\.json$/.test(path))sogManifest(manifest);
   file.dependencies=dependencyPaths(manifest);
  }
 }
 if(asset.format==='directory'){
  for(const file of meta.files)for(const dep of file.dependencies??[]){
   if(/^[a-z]+:/i.test(dep)||dep.startsWith('/'))throw new HttpError(422,'目录依赖必须使用相对路径');
   const stack=file.path.split('/').slice(0,-1);for(const p of dep.split('/')){if(p==='..'){if(!stack.length)throw new HttpError(422,'依赖路径越界');stack.pop();}else if(p!=='.')stack.push(p);}
   if(!meta.files.some((f:{path:string})=>f.path===stack.join('/')))throw new HttpError(422,`目录缺少依赖文件：${stack.join('/')}`);
  }
  meta.entry=meta.files.find((f:{path:string})=>/(^|\/)lod-meta\.json$/.test(f.path))?.path??meta.files.find((f:{path:string})=>/(^|\/)meta\.json$/.test(f.path))?.path;
 }
 const state='ready';
 await run('UPDATE assets SET status=?,metadata=? WHERE id=?',state,JSON.stringify(meta),id);await run('DELETE FROM uploads WHERE assetId=?',id);return {id,status:state};
}
export async function abortUpload(id:string){for(const u of await all<Upload>('SELECT * FROM uploads WHERE assetId=?',id)){try{await bucket().resumeMultipartUpload(u.key,u.uploadId).abort();}catch{/* may already be complete */}}
 await run('DELETE FROM uploads WHERE assetId=?',id);
}
