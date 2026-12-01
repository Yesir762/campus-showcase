import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deflateRawSync} from 'node:zlib';
import {validateSogArchive,sogManifest} from '../lib/admin/sog-archive.ts';
import {fileFormat} from '../lib/admin/security.ts';

const manifest={count:100,means:{files:['means.webp']},scales:{files:['scales.webp']},quats:{files:['quats.webp']},sh0:{files:['sh0.webp']}};

function archive(omit?:string, deflate=false){
  const records:Buffer[]=[], entries:Buffer[]=[];
  let offset=0;
  const files={'meta.json':Buffer.from(JSON.stringify(manifest)),...Object.fromEntries(sogManifest(manifest).files.map(name=>[name,Buffer.from('texture')]))};
  for(const [name,body] of Object.entries(files)){
    if(name===omit)continue;
    const file=Buffer.from(name), packed=deflate?deflateRawSync(body):body;
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(deflate?8:0,8);
    local.writeUInt32LE(packed.length,18);
    local.writeUInt32LE(body.length,22);
    local.writeUInt16LE(file.length,26);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(deflate?8:0,10);
    central.writeUInt32LE(packed.length,20);
    central.writeUInt32LE(body.length,24);
    central.writeUInt16LE(file.length,28);
    central.writeUInt32LE(offset,42);
    entries.push(local,file,packed);
    records.push(central,file);
    offset+=local.length+file.length+packed.length;
  }
  const central=Buffer.concat(records), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(records.length/2,8);
  end.writeUInt16LE(records.length/2,10);
  end.writeUInt32LE(central.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...entries,central,end]);
}

const validate=(zip:Buffer)=>validateSogArchive(zip.length,async(offset,length)=>zip.subarray(offset,offset+length));
test('validates stored and deflated SOG metadata using bounded range reads',async()=>{
  assert.equal(await validate(archive()),100);
  assert.equal(await validate(archive(undefined,true)),100);
});
test('rejects truncated archives, fake ZIP headers and missing SOG dependencies',async()=>{
  await assert.rejects(validate(archive().subarray(0,-1)),/归档无效/);
  await assert.rejects(validate(Buffer.from('PK ordinary file')),/归档无效/);
  await assert.rejects(validate(archive('quats.webp')),/缺少依赖文件：quats.webp/);
  assert.throws(()=>sogManifest({...manifest,means:{files:['../outside.webp']}}),/路径无效/);
});
test('only directly supported model formats can enter the upload pipeline',()=>{
  assert.equal(fileFormat('example.ply'),'ply');
  assert.equal(fileFormat('example.sog'),'sog');
  for(const ext of ['splat','ksplat','spz'])assert.throws(()=>fileFormat('example.'+ext),/不支持/);
});
