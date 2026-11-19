#!/usr/bin/env node
// =============================================================================
//  绕过扫描 —— 找出页面里直接指向源站域名（或任何第三方域名）的资源
//
//  这些请求会绕过国内入口，在大陆直接失败（源站对大陆 IP 返回 403）。
//
//  用法：
//      node bypass-scan.mjs https://campus.example.edu.cn
//      ORIGIN=campus-scenery-3d.yesir2333.chatgpt.site node bypass-scan.mjs https://...
// =============================================================================

const BASE = (process.argv[2] || '').replace(/\/+$/, '');
if (!BASE) {
  console.error('用法: node bypass-scan.mjs https://你的域名');
  process.exit(2);
}
const ORIGIN = (process.env.ORIGIN || 'campus-scenery-3d.yesir2333.chatgpt.site').toLowerCase();
const PUBLIC = new URL(BASE).hostname.toLowerCase();

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ABS = /\bhttps?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?[^\s"'`<>)\\?#]*/gi;
const PROTO_REL = /["'(]\s*\/\/([a-z0-9.-]+\.[a-z]{2,})[^\s"'`<>)\\?#]*/gi;

const hits = new Map(); // host -> Set(context)
const add = (host, where) => {
  const h = host.toLowerCase();
  if (!hits.has(h)) hits.set(h, new Set());
  hits.get(h).add(where);
};

async function grab(path) {
  const res = await fetch(BASE + path, { headers: { 'User-Agent': UA, Accept: '*/*' } });
  const body = await res.text();
  return { status: res.status, body };
}

function scan(text, where) {
  for (const m of text.matchAll(ABS)) {
    try {
      const u = new URL(m[0]);
      add(u.hostname, where);
    } catch {}
  }
  for (const m of text.matchAll(PROTO_REL)) add(m[1], where);
}

const pages = ['/'];
process.stdout.write(`扫描 ${BASE}\n`);

const home = await grab('/');
scan(home.body, '/');
process.stdout.write(`  首页 ${home.status}，${home.body.length} 字节\n`);
if (home.status !== 200) {
  console.log(`\n✗ 首页返回 ${home.status}，不是真实页面，扫描结果不可信。`);
  console.log('  先让站点能正常返回 200（源站拦截 / DNS / 证书），再跑本脚本。');
  process.exit(2);
}

const scenes = [...new Set([...home.body.matchAll(/\/scenes\/[A-Za-z0-9_-]+/g)].map((m) => m[0]))];
for (const s of scenes.slice(0, 12)) {
  const r = await grab(s);
  scan(r.body, s);
  process.stdout.write(`  ${s} ${r.status}，${r.body.length} 字节\n`);
}

// 资源清单（Streamed SOG 的 meta.json / lod-meta.json）里若出现绝对 URL，同样会绕过代理
const assets = [...new Set([...home.body.matchAll(/\/api\/assets\/[A-Za-z0-9_-]+\/[^"'`\\\s>]+/g)].map((m) => m[0]))];
for (const a of assets.filter((x) => /\.json(\?|$)/.test(x)).slice(0, 5)) {
  const r = await grab(a);
  if (r.status === 200) {
    scan(r.body, a);
    process.stdout.write(`  ${a} ${r.status}\n`);
  }
}

const bypass = [...hits.keys()].filter((h) => h === ORIGIN || h.endsWith('.chatgpt.site'));
const third = [...hits.keys()].filter((h) => h !== PUBLIC && !bypass.includes(h));

console.log('\n=== 结果 ===');
if (bypass.length === 0) {
  console.log('✓ 未发现指向源站域名的绝对地址，页面资源均走相对路径');
} else {
  console.log('✗ 发现绕过代理的绝对地址（必须改成相对路径或改写到公开域名）：');
  for (const h of bypass) {
    for (const where of hits.get(h)) console.log(`    ${h}  <- 出现在 ${where}`);
  }
}

const interesting = third.filter((h) => !/^(fonts\.gstatic\.com)$/.test(h));
if (interesting.length) {
  console.log('\n! 第三方域名（大陆可能慢或不可达，逐一确认）：');
  for (const h of interesting.slice(0, 20)) {
    console.log(`    ${h}  (${[...hits.get(h)].slice(0, 3).join(', ')})`);
  }
} else {
  console.log('\n✓ 无外部第三方资源依赖');
}

process.exit(bypass.length === 0 ? 0 : 1);
