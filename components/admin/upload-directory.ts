export type UploadFile={file:File;path:string};
export type Entry={name:string;isFile:boolean;isDirectory:boolean;file:(ok:(f:File)=>void,fail:(e:Error)=>void)=>void;createReader:()=>{readEntries:(ok:(entries:Entry[])=>void,fail:(e:Error)=>void)=>void}};
export async function readDirectory(entry:Entry,prefix=''):Promise<UploadFile[]>{
 const path=prefix+entry.name;
 if(entry.isFile)return [{file:await new Promise<File>((ok,fail)=>entry.file(ok,fail)),path}];
 const reader=entry.createReader(),result:UploadFile[]=[];
 for(;;){const batch=await new Promise<Entry[]>((ok,fail)=>reader.readEntries(ok,fail));if(!batch.length)break;for(const child of batch)result.push(...await readDirectory(child,path+'/'));}
 return result;
}
