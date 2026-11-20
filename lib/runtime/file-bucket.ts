import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

type Part = { partNumber: number; etag: string };
type Range = { offset: number; length: number };

function absent(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function keySegments(key: string) {
  const segments = key.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[\\\x00-\x1f]/u.test(segment))) {
    throw new Error("Invalid object key");
  }
  return segments;
}

// Each segment is split into directory components so a valid long filename
// never exceeds the filesystem's per-component limit.
function encodeKey(key: string) {
  return keySegments(key).flatMap((segment) => [
    ...Buffer.from(segment).toString("hex").match(/.{1,200}/g)!,
    "_",
  ]);
}

function parseRange(value: string | null, size: number): Range | undefined {
  const parts = value?.match(/^bytes=(\d*)-(\d*)$/);
  if (!parts || (!parts[1] && !parts[2]) || !size) return;
  const [, first, last] = parts;
  if (!first) {
    const length = Math.min(Number(last), size);
    if (length > 0) return { offset: size - length, length };
    return;
  }
  const offset = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  if (offset <= end) return { offset, length: end - offset + 1 };
}

function matchesEtag(value: string | null, etag: string) {
  return value?.split(",").some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag);
}

export class FileBucket {
  private readonly objects: string;
  private readonly uploads: string;

  constructor(directory: string) {
    this.objects = join(directory, "objects");
    this.uploads = join(directory, "multipart");
  }

  private objectPath(key: string) {
    return join(this.objects, ...encodeKey(key), "object");
  }

  async head(key: string) {
    try {
      const info = await stat(this.objectPath(key), { bigint: true });
      const etag = createHash("sha256").update(`${info.ino}:${info.size}:${info.mtimeNs}`).digest("hex");
      return { key, size: Number(info.size), httpEtag: `"${etag}"`, writeHttpMetadata() {} };
    } catch (error) {
      if (absent(error)) return null;
      throw error;
    }
  }

  async get(key: string, options?: { range?: Headers | Range; onlyIf?: Headers }) {
    const object = await this.head(key);
    if (!object) return null;
    const ifMatch = options?.onlyIf?.get("if-match");
    if ((ifMatch && !matchesEtag(ifMatch, object.httpEtag)) ||
        matchesEtag(options?.onlyIf?.get("if-none-match") ?? null, object.httpEtag)) return object;

    const input = options?.range;
    const range = input instanceof Headers ? parseRange(input.get("range"), object.size) : input;
    const stream = createReadStream(this.objectPath(key), range && {
      start: range.offset, end: range.offset + range.length - 1,
    });
    const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    return { ...object, range, body, arrayBuffer: () => new Response(body).arrayBuffer() };
  }

  async createMultipartUpload(key: string) {
    encodeKey(key);
    const uploadId = randomUUID();
    const directory = join(this.uploads, uploadId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, "key"), key, { flag: "wx", mode: 0o600 });
    return { uploadId };
  }

  resumeMultipartUpload(key: string, uploadId: string) {
    const object = this.objectPath(key);
    if (!/^[a-f0-9-]{36}$/.test(uploadId)) throw new Error("Invalid multipart upload ID");
    const directory = join(this.uploads, uploadId);
    const checkKey = async () => {
      if (await readFile(join(directory, "key"), "utf8") !== key) throw new Error("Multipart key mismatch");
    };
    const partPath = ({ partNumber, etag }: Part) => {
      if (!Number.isSafeInteger(partNumber) || partNumber < 1 || !/^[a-f0-9]{64}$/.test(etag)) {
        throw new Error("Invalid multipart part");
      }
      return join(directory, `${partNumber}-${etag}`);
    };

    return {
      async uploadPart(partNumber: number, data: Uint8Array) {
        await checkKey();
        const part = { partNumber, etag: createHash("sha256").update(data).digest("hex") };
        const temporary = join(directory, randomUUID());
        try {
          await writeFile(temporary, data, { flag: "wx", mode: 0o600, flush: true });
          await link(temporary, partPath(part)).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
        } finally {
          await rm(temporary, { force: true });
        }
        return part;
      },
      async complete(parts: Part[]) {
        await checkKey();
        await mkdir(join(object, ".."), { recursive: true, mode: 0o700 });
        const temporary = join(directory, randomUUID());
        try {
          const output = await open(temporary, "wx", 0o600);
          try {
            for (const part of parts) {
              const data = await readFile(partPath(part));
              await output.writeFile(data);
            }
            await output.sync();
          } finally {
            await output.close();
          }
          await link(temporary, object).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
        } finally {
          await rm(temporary, { force: true });
        }
        await rm(directory, { recursive: true, force: true });
      },
      async abort() {
        await checkKey();
        await rm(directory, { recursive: true, force: true });
      },
    };
  }

  async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
    const base = prefix.replace(/\/$/, "");
    const objects: { key: string }[] = [];
    const visit = async (directory: string, key: string, segment: string) => {
      const entries = await readdir(directory).catch((error) => {
        if (absent(error)) return [];
        throw error;
      });
      for (const entry of entries) {
        if (entry === "object") {
          if (key.startsWith(prefix) && (!cursor || key > cursor)) objects.push({ key });
        } else if (entry === "_") {
          const decoded = Buffer.from(segment, "hex").toString();
          await visit(join(directory, entry), `${key}/${decoded}`, "");
        } else if (/^[a-f0-9]+$/.test(entry)) {
          await visit(join(directory, entry), key, segment + entry);
        }
      }
    };
    await visit(join(this.objects, ...encodeKey(base)), base, "");
    objects.sort((a, b) => a.key < b.key ? -1 : a.key === b.key ? 0 : 1);
    const page = objects.slice(0, 1000);
    return { objects: page, truncated: objects.length > page.length, cursor: page.at(-1)?.key };
  }

  async delete(keys: string[]) {
    for (const key of keys) await rm(this.objectPath(key), { force: true });
  }
}
