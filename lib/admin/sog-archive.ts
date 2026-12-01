import { HttpError, safePath } from './security.ts';

type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;
const directoryLimit = 4 * 1024 * 1024;
const manifestLimit = 256 * 1024;
const utf8 = new TextDecoder('utf-8', {fatal:true});
const invalid = (reason: string) => new HttpError(422, `SOG 归档无效：${reason}`);
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function sogManifest(value: unknown) {
  if (!value || typeof value !== 'object') throw invalid('meta.json 无效');
  const meta = value as Record<string, unknown>;
  const count = Number(meta.count);
  if (typeof meta.count !== 'number' || !Number.isSafeInteger(count) || count <= 0) throw invalid('点数无效');
  const files = ['means', 'scales', 'quats', 'sh0', 'shN'].flatMap(key => {
    if (key === 'shN' && meta[key] == null) return [];
    const paths = (meta[key] as {files?: unknown} | undefined)?.files;
    if (!Array.isArray(paths) || !paths.length || paths.some(path => typeof path !== 'string' || !path.endsWith('.webp'))) {
      throw invalid(`meta.json 缺少 ${key} 的 WebP 依赖`);
    }
    return paths.map(path => safePath(path));
  });
  return {count, files};
}

async function decodeManifest(bytes: Uint8Array, method: number, size: number) {
  if (method === 0) {
    if (bytes.length !== size) throw invalid('meta.json 长度不一致');
    return bytes;
  }
  const data = new Uint8Array(size);
  const reader = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (length + value.length > size) throw invalid('meta.json 超过声明大小');
      data.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (length !== size) throw invalid('meta.json 长度不一致');
  return data;
}

export async function validateSogArchive(size: number, read: ReadRange) {
  try {
    async function range(offset: number, length: number) {
      if (offset < 0 || length <= 0 || offset + length > size) throw invalid('文件范围越界');
      const bytes = await read(offset, length);
      if (bytes.length !== length) throw invalid('文件不完整');
      return bytes;
    }
    const end = view(await range(size - 22, 22));
    if (end.getUint32(0,true) !== 0x06054b50 || end.getUint32(4,true) !== 0 || end.getUint16(20,true) !== 0) {
      throw invalid('缺少归档目录，或使用了查看器不支持的 ZIP 扩展');
    }
    const count = end.getUint16(10,true), length = end.getUint32(12,true), offset = end.getUint32(16,true);
    if (!count || count > 5000 || count !== end.getUint16(8,true) || length > directoryLimit || offset + length !== size - 22) {
      throw invalid('目录长度或记录数量无效');
    }
    const directory = await range(offset, length), records = view(directory);
    const files = new Map<string,{local:number; stored:number; unpacked:number; method:number; nameSize:number}>();
    let cursor = 0;
    for (let i = 0; i < count; i++) {
      if (cursor + 46 > length || records.getUint32(cursor,true) !== 0x02014b50) throw invalid('目录条目损坏');
      const nameSize = records.getUint16(cursor+28,true);
      const next = cursor + 46 + nameSize + records.getUint16(cursor+30,true) + records.getUint16(cursor+32,true);
      if (!nameSize || next > length) throw invalid('目录文件名无效');
      const name = safePath(utf8.decode(directory.subarray(cursor+46,cursor+46+nameSize)));
      const method = records.getUint16(cursor+10,true), stored = records.getUint32(cursor+20,true);
      const unpacked = records.getUint32(cursor+24,true), local = records.getUint32(cursor+42,true);
      if (files.has(name) || (records.getUint16(cursor+8,true)&1) || records.getUint16(cursor+34,true)
          || (method !== 0 && method !== 8) || !stored || !unpacked || (method === 0 && stored !== unpacked)
          || local + 30 + nameSize + stored > offset) throw invalid(`条目损坏或不受支持：${name}`);
      files.set(name,{local,stored,unpacked,method,nameSize});
      cursor = next;
    }
    if (cursor !== length) throw invalid('目录记录长度不一致');
    async function entryOffset(name: string) {
      const entry = files.get(name);
      if (!entry) throw invalid(`缺少依赖文件：${name}`);
      const header = await range(entry.local, 30 + entry.nameSize), local = view(header);
      const start = entry.local + header.length + local.getUint16(28,true);
      if (local.getUint32(0,true) !== 0x04034b50 || (local.getUint16(6,true)&1)
          || local.getUint16(8,true) !== entry.method || local.getUint16(26,true) !== entry.nameSize
          || utf8.decode(header.subarray(30)) !== name || start + entry.stored > offset) throw invalid(`文件记录损坏：${name}`);
      return {entry,start};
    }
    const {entry,start} = await entryOffset('meta.json');
    if (entry.unpacked > manifestLimit || entry.stored > manifestLimit) throw invalid('meta.json 超过 256 KB');
    const decoded = await decodeManifest(await range(start,entry.stored),entry.method,entry.unpacked);
    const manifest = sogManifest(JSON.parse(utf8.decode(decoded)));
    const dependencies = new Set(manifest.files);
    if (dependencies.size > 32) throw invalid('纹理依赖数量异常');
    for (const name of dependencies) await entryOffset(name);
    return manifest.count;
  } catch(error) {
    if (error instanceof HttpError) throw error;
    throw invalid('无法读取归档或解析 meta.json');
  }
}
