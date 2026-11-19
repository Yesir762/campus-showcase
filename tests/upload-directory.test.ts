import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readDirectory,type Entry} from '../components/admin/upload-directory.ts';
function file(name:string):Entry{return {name,isFile:true,isDirectory:false,file:ok=>ok(new File(['data'],name)),createReader:()=>{throw Error('not a directory');}};}
function directory(name:string,batches:Entry[][]):Entry{return {name,isFile:false,isDirectory:true,file:()=>{throw Error('not a file');},createReader:()=>{let i=0;return {readEntries:ok=>ok(batches[i++]??[])};}};}
test('dragged directories retain nested paths and consume every browser batch',async()=>{
 const entries=await readDirectory(directory('campus',[[file('lod-meta.json')],[directory('tiles',[[file('0.sog')],[file('1.sog')]])]]));
 assert.deepEqual(entries.map(x=>x.path),['campus/lod-meta.json','campus/tiles/0.sog','campus/tiles/1.sog']);
 assert.equal(await entries[2].file.text(),'data');
});
test('directory read failure rejects instead of uploading a partial manifest',async()=>{
 const bad=directory('bad',[]);bad.createReader=()=>({readEntries:(_ok,fail)=>fail(Error('permission denied'))});
 await assert.rejects(readDirectory(directory('root',[[file('meta.json'),bad]])),/permission denied/);
});
test('empty directories produce no upload entries',async()=>{assert.deepEqual(await readDirectory(directory('empty',[])),[]);});
