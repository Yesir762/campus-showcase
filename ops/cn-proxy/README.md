# 国内访问入口（反向代理）部署与运维说明

> 目标站点：`https://campus-scenery-3d.yesir2333.chatgpt.site`
> 本文所有结论基于 2026-11-06 的实测，原始数据见文末附录。
> **当前状态：未做任何变更。** 没有修改 DNS、没有购买服务器、没有触碰源站。

### 交付物清单

```
ops/cn-proxy/
├── README.md                    本文
├── env.example                  需要填写的部署变量（不含任何密钥）
├── nginx/campus-cn.conf         nginx 反向代理配置（主方案）
├── caddy/Caddyfile              Caddy 版（二选一，含自动证书）
└── scripts/
    ├── preflight.sh             上线前预检（在代理服务器上跑，决定可行性）
    ├── verify.sh                端到端验收（含登录/上传/退出，密码本地输入）
    ├── bypass-scan.mjs          扫描绕过代理的绝对地址
    └── purge-cache.sh           缓存清理
```

`preflight.sh` / `verify.sh` 已在本机（武汉 CERNET）试跑通过：能正确识别"源站 403 拦截"并给出明确结论，脚本本身无语法或运行时错误。**nginx 配置未执行 `nginx -t`**（本机无 nginx），部署第一步就是 `nginx -t` 校验。

---

## 0. 结论先说

| 问题 | 结论 |
| --- | --- |
| 大陆打不开的真实原因 | **不是慢，是被 Cloudflare 在边缘 403 拦截**。从武汉 CERNET 访问，`/`、`/admin`、`/api/*`、`/_next/*`、`/robots.txt` **全部返回 403**（"Sorry, you have been blocked — You are unable to access chatgpt.site"） |
| 反向代理能不能绕过 | **能**。同一时刻从 7 个非大陆节点（瑞士、匈牙利、印度、意大利、摩尔多瓦、土耳其、美国）访问**全部 200**；伊朗 403。说明这是**按国家/ASN 的 WAF 规则**，不是路由问题 |
| 代理会不会把站点弄坏 | 有 **2 个必须先处理的服务端耦合点**：`Origin` 强校验、登录限流用了 `cf-connecting-ip`。前者已在配置里解决，后者是**无法在代理层解决的真实限制**（见 §7.1） |
| 单靠代理能不能保证速度 | **不能，也不该这样承诺**。代理只能解决"能不能打开"，解决不了"跨境链路质量"。模型首次加载量级是几十 MB |
| 备案 | 用**香港/新加坡**服务器不需要 ICP 备案；用**大陆服务器或大陆 CDN 必须备案**（教育类站点通常还要学校/教育主管单位材料）|

---

## 1. 实测诊断

### 1.1 大陆侧（真实校园网环境）

| 指标 | 实测值 |
| --- | --- |
| 出口 IP / 归属 | `218.197.142.113`，湖北武汉，**CERNET AS4538** |
| DNS | `104.18.22.186` / `104.18.23.186`（Cloudflare anycast） |
| TLS 握手 | 0.450 s |
| 首字节 TTFB | 0.770 s |
| HTTP 状态 | **403（Cloudflare 阻断页）** |
| 受影响路径 | `/` `/admin` `/api/health` `/_next/*` `/robots.txt` `/favicon.ico` **无一例外** |
| 拦截特征 | `server: cloudflare`，`cf-ray: ...-HKG`，注入 `__cf_bm` Cookie，页面含 `cf-error-details` + "you have been blocked" |

关键判断：**TLS 0.45 s、TTFB 0.77 s 说明网络到 Cloudflare 香港节点是通的、速度也正常**。拦截发生在 WAF 层，不是网络不可达。这反过来说明：如果能去掉这条拦截规则，直连会比"再套一层代理"更快。

### 1.2 全球对照（check-host.net 多节点，同一时刻）

| 节点 | 结果 | 节点 | 结果 |
| --- | --- | --- | --- |
| 瑞士 苏黎世 | 200 | 土耳其 伊斯坦布尔 | 200 |
| 匈牙利 | 200 | 美国 洛杉矶 | 200 |
| 印度 孟买 | 200 | **伊朗 德黑兰** | **403** |
| 意大利 米兰 | 200 | **中国大陆 武汉** | **403** |
| 摩尔多瓦 | 200 | | |

结论：WAF 规则按**国家/ASN**生效（CN、IR 被拦），与 UA、Cookie、路径无关（带完整浏览器头 + 全套 `sec-ch-ua` / `sec-fetch-*` 仍是 403）。

### 1.3 源站技术栈（读代码确认，非猜测）

| 项 | 实现 | 对代理的影响 |
| --- | --- | --- |
| 运行环境 | Cloudflare Workers + Vite/Vinext，静态资源同域 | 全站同域，无独立静态域名，代理可整体覆盖 |
| 数据 | D1（`DB`）+ R2（`BUCKET`） | 无需代理层参与 |
| 公开页面 | `/`、`/scenes/[id]`，`force-dynamic` | 不可缓存 |
| 后台 | `/admin` 纯客户端渲染；`/api/admin/*` | 需处理 Origin 与 Cookie |
| 会话 | `campus_admin`，`HttpOnly; SameSite=Strict; Secure; Max-Age=28800`，**无 Domain 属性** | 代理域名下天然生效，禁止改写 Cookie 域 |
| 写接口校验 | `assertOrigin()`：`Origin === new URL(req.url).origin` && `X-Admin-Request: 1` | **代理最大障碍**，见 §6.2 |
| 登录限流 | 10 次 / 15 分钟，键 = `account:<用户名>` **+ `ip:<cf-connecting-ip>`** | **代理后所有管理员共用一个 IP 桶**，见 §7.1 |
| 资源可见性 | `/api/assets/*` 逐请求判定：已发布→`public, max-age=300`；否则需登录→`private, no-store` | 代理层**不能**盲目缓存 |
| Range | 原生支持 206 + `Content-Range` + `Content-Length` + `ETag` + `If-None-Match`→304 | 代理只需透传，无需自行切片 |
| 上传 | R2 multipart，`PART_SIZE = 8 MiB`，单资源默认上限 2 GiB，单批最多 5000 个文件；JSON 接口体上限 4 MB | 代理 `client_max_body_size` ≥ 12 MB |
| 响应缓存头 | 所有 `/api/*` JSON 一律 `Cache-Control: no-store` | 与"后台不缓存"要求天然一致 |
| 资源引用 | 全部相对路径（`/api/assets/…`、`/_next/…`、`/brand/…`），**代码中无任何绝对域名** | 无天然绕过；风险只在后台录入的绝对 URL，见 §6.5 |
| 模型体积 | `yujiatou-test-v2` 共 **351 MB**，40 个 streamed LOD 目录，单分块 0.2–0.9 MB | 决定带宽需求，见 §4.3 |

---

## 2. 方案选择

| 方案 | 可行性 | 说明 |
| --- | --- | --- |
| **A. 非大陆反代 + 自有域名**（本文方案） | ✅ 可行 | 代理 IP 不在 CN，源站放行；不改应用、不改数据库、不动后台 |
| B. 让托管方放开大陆访问 | ✅ 最优，但不可控 | 若 `chatgpt.site` 平台允许自定义域名或 WAF 例外，这是**最干净**的路。实测网络本身没问题（TTFB 0.77 s），少一跳就少一份不确定性 |
| C. 大陆服务器 / 大陆 CDN 回源 | ❌ 不可行 | 源站对大陆 IP 403；且大陆机房/CDN 需备案 |
| D. 整体迁移到自有云 + 对象存储 | 可行但重 | 需重建 D1/R2 等价物、后台账号体系。**本次不做**，仅作为 A 效果不达标时的备选（§10） |

**采用 A，同时把 B 作为并行争取项。**

---

## 3. 需要你提供的资源

我这边不需要任何密码、私钥或 `ADMIN_SETUP_TOKEN`。请按下表准备，凭据通过环境变量 / 服务器本地文件传递。

| # | 项目 | 说明 | 阻塞程度 |
| --- | --- | --- | --- |
| 1 | **一个域名或二级域名** | 如 `campus.xxx.edu.cn` 或 `3d.xxx.cn`，需能改 DNS 记录 | 必须 |
| 2 | **一台境外服务器** | 建议香港，1 核 2 GB / 20 GB 系统盘 / **≥50 Mbps 带宽**；能 SSH | 必须 |
| 3 | **DNS 管理权限**（或代为添加记录的授权） | 只需添加一条 A 记录 | 必须 |
| 4 | 服务器 SSH 访问方式 | 建议给我一个**临时 sudo 账号或跳板**，或由你按本文命令自行执行、我远程指导 | 二者其一 |
| 5 | 备案情况 | 是否已有 ICP 备案、能否用大陆 CDN（决定 §4.2） | 影响方案上限 |
| 6 | 管理员账号 | **不要发给我**。验收时你在服务器/本机执行 `verify.sh`，密码由 `read -s` 本地输入 | 验收时 |
| 7 | Cloudflare 账号权限（可选） | 仅用于确认 WAF 规则是否可由你调整（方案 B） | 可选 |

> 凭据约定：SSH 用密钥或临时账号；证书走 Let's Encrypt 自动签发；后台口令始终留在 Cloudflare 环境变量里，代理层完全不需要它。

---

## 4. 服务器规格、地区与备案

### 4.1 地区

| 地区 | 大陆延迟（参考） | 说明 |
| --- | --- | --- |
| **香港**（首选） | 30–80 ms | 距离最近，CERNET/电信回程较好；优先选带 **CN2 GIA / CMI / BGP 优化** 的线路 |
| 新加坡 / 日本 | 60–120 ms | 次选，稳定性好 |
| 美西 | 150–250 ms | 只作为兜底，3D 首屏体验差 |

> 不建议用共享 IP 的廉价机场/超售 VPS：Cloudflare 对这类 IP 段的风控更严，可能出现"代理本身又被 403"的情况。`preflight.sh` 第 2 步就是用来提前发现这个的。

### 4.2 备案条件（务必先确认，否则钱白花）

- **大陆服务器**：必须完成 ICP 备案（主体 + 网站），接入商须为持证 IDC；教育类站点通常还需学校或教育主管单位出具材料。
- **大陆 CDN**：域名必须已备案，且 CDN 服务商完成接入备案。
- **香港/新加坡服务器**：**不需要** ICP 备案，可直接对外提供服务。
- 但要注意：**未备案域名不能用大陆 CDN 加速**。所以"先用香港服务器跑通、等备案下来再上大陆 CDN"是可行路径。

### 4.3 带宽测算（按真实资源量）

- 模型总盘 351 MB；单场景首次进入通常需拉 `lod-meta.json` + 若干分块，量级 **20–40 MB**。
- 以 60 人同时首次访问估算：

| 出口带宽 | 单用户等效速率 | 40 MB 首屏耗时 |
| --- | --- | --- |
| 10 Mbps | ≈0.6 MB/s（60 人共享时极低） | 60 s+，不可接受 |
| 50 Mbps | 中等 | 6–15 s |
| 100 Mbps | 较好 | 3–7 s |
| 200 Mbps+ | 好 | 2–4 s |

**建议起步 50–100 Mbps 独享**，并按 §8 的缓存策略降低重复流量。

---

## 5. 访问链路

```
大陆学生浏览器
   │  HTTPS（自有证书，HTTP/2）
   ▼
境外反向代理（香港）
   │  HTTPS + SNI=源站域名，keepalive 复用
   ▼
Cloudflare 边缘（HKG）
   │  Host / Origin 归一化后进入 Worker
   ▼
Workers + D1 + R2（原样不动）
```

代理只做三件事：**改 Host**、**按白名单改 Origin**、**透传 Range 与 Cookie**。不缓存后台、不改写 Cookie 域、不放开跨域。

---

## 6. 配置说明（`nginx/campus-cn.conf`）

### 6.1 全站覆盖矩阵

| 路径 | 处理 | 缓存 | 关键点 |
| --- | --- | --- | --- |
| `/`、`/scenes/*`、`/admin` | 透传 | 不缓存 | `proxy_buffering on`，`proxy_redirect` 纠正绝对跳转 |
| `/api/admin/*` | 透传 + **Origin 白名单** | **强制不缓存** | `proxy_request_buffering off`（8 MiB 分片直传） |
| `/api/assets/*` | 透传 | **默认不缓存** | 透传 `Range` / `If-Range` / `If-None-Match`，保留 `Content-Length` |
| `/api/*`（其余） | 透传 | 不缓存 | 转换服务、部署接口 |
| `/_next/static/*` | 透传 | 365 d | 内容哈希，`Accept-Encoding` 置空避免 br/gzip 串味 |
| `/_next/*`（其余） | 透传 | 不缓存 | RSC 数据、图片优化 |
| `/models/*` | 透传 | 10 min | 随部署更新，改动后执行 `purge-cache.sh` |
| `/brand/*` | 透传 | 30 d | 低频变更 |

### 6.2 必须解决的耦合点：`Origin` 强校验

源站判定是 `Origin === new URL(req.url).origin`。代理向上游发 `Host: 源站域名`（Cloudflare 必需），于是 `req.url.origin` = 源站域名，而浏览器发来的 `Origin` = 你的新域名 → **所有写操作 403「请求来源校验失败」**（登录、上传、保存、发布、回滚全部包含）。

处理方式（**没有关闭校验**）：

```nginx
map $http_origin $campus_admin_origin {
    default                    "";                                  # 其它来源：清空 → 源站拒绝
    "https://<新域名>"          "https://<源站域名>";                # 白名单：归一化
    "https://<源站域名>"        "https://<源站域名>";
}
```

- 白名单之外的 Origin 会被置空，源站照样 403 —— CSRF 防护没有削弱，只是校验点前移到代理。
- 不要用"无条件改写 Origin"，那等于对全世界放开写接口。
- 备选（更干净但需重新部署）：把允许的来源做进环境变量，让 `assertOrigin` 读 `ALLOWED_ORIGINS`。这是**改应用**，本次不做，仅作为后续硬化项。

### 6.3 Cookie

- 源站 Cookie **没有 `Domain` 属性** → 在代理域名下天然成为 host-only Cookie，正常生效。
- **禁止**配置 `proxy_cookie_domain`。
- `Secure` 依赖 `req.url.protocol === 'https:'`。上游必须是 HTTPS（Cloudflare 上 `chatgpt.site` 只有 443），因此必然会带上 `Secure`。代理**不能**用 HTTP 回源。
- 登录态有效期 8 小时；退出会下发 `Max-Age=0` 清 Cookie。

### 6.4 Range / Content-Type / Content-Length

- 源站已经正确实现 206；代理**不要**做任何切片，也不要开压缩。
- 二进制（`.sog` `.ply` `.webp`）不在 `gzip_types` 里，保持原样。
- `proxy_intercept_errors off`，避免 403/404 被 `error_page` 吞成 200。
- **Content-Type 现状**：源站对 `.sog` / `.ply` 返回 `application/octet-stream`（`.json`→`application/json`，`.webp`→`image/webp`）。PlayCanvas 用 `fetch` 取 `ArrayBuffer`，这个类型是**正确的**。不要在代理层改成 `model/sog` 之类的自定义类型——那反而会引入浏览器 MIME 检查问题。代理层不做任何 `types` 覆盖。

### 6.5 绕过检测

代码里**没有**任何绝对域名，页面资源全是相对路径，这是好消息。剩余风险只有一处：**后台录入的资源 URL 允许绝对 HTTPS 地址**（`resourceUrl()` 只拦内网/IP/带认证信息，不拦自家域名）。若有人填了 `https://campus-scenery-3d.yesir2333.chatgpt.site/...`，该请求会绕过代理并失败。

上线后请执行：

```bash
node scripts/bypass-scan.mjs https://<新域名>
```

并在 D1 里查一次（只读）：

```sql
SELECT id, json_extract(draft,'$.modelUrl') FROM scenes;
SELECT id, metadata FROM assets WHERE metadata LIKE '%chatgpt.site%';
```

---

## 7. 已知限制（必须先接受，否则会误判为"代理没配好"）

### 7.1 登录限流会退化为"全局共享计数桶" ⚠️

源站限流键是 `ip:${cf-connecting-ip}`。经过代理后，Cloudflare 看到的连接 IP 是**代理服务器 IP**，而不是学生/管理员的 IP。后果：

- 15 分钟内**累计 10 次登录尝试**（成功也算），**所有管理员**都会被 429 锁 15 分钟；
- 失败重试、多人同时登录、验收时反复登录，都很容易触发；
- 这不是配置错误，是 `cf-connecting-ip` 语义在代理下失效。

**可选修复**（需要重新部署应用，本次未做，供你决定）：

```diff
- const keys=await Promise.all([digest(`account:${username}`),digest(`ip:${req.headers.get('cf-connecting-ip')??'local'}`)]);
+ const ip=env.TRUST_PROXY==='1'
+   ? (req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||req.headers.get('cf-connecting-ip')||'local')
+   : (req.headers.get('cf-connecting-ip')??'local');
+ const keys=await Promise.all([digest(`account:${username}`),digest(`ip:${ip}`)]);
```

配套：Worker 里设 `TRUST_PROXY=1`；**同时**必须保证代理会覆盖（而不是透传）客户端伪造的 `X-Forwarded-For`，配置里已用 `$proxy_add_x_forwarded_for` + 上游覆盖策略，但仍建议代理层对 `/api/admin/` 显式 `proxy_set_header X-Forwarded-For $remote_addr;` 以防伪造。

在未修复前：**验收时不要连续登录超过 5 次**；若被锁，等 15 分钟或换代理出口 IP。

### 7.2 代理解决不了跨境链路质量

- 大陆 → 香港的晚高峰丢包是常态，代理只能改善"路由选择"，不能创造带宽。
- 首次进场景 20–40 MB，学生用 4G 时体感仍然一般。
- 想真正快，只有两条路：**大陆 CDN（需备案）** 或 **对象存储就近分发**（§10）。

### 7.3 Cloudflare 对你的代理 IP 的风控

- 代理是单一出口 IP、高频请求，被 CF 判定为自动化流量的概率高于普通用户。
- 一旦开始返回 403/挑战页，`verify.sh` 第 1 步会直接报"代理没有真正绕过拦截"。备好第二台备用机。

### 7.4 单点与容量

- 一台代理 = 单点。建议至少一台热备，DNS 用两条 A 记录或快速切换。
- 代理机的出口带宽就是全校并发上限。

### 7.5 上传限制明细（逐级取最小值）

| 环节 | 限制 | 来源 |
| --- | --- | --- |
| 单个分片 | **8 MiB**（`PART_SIZE`） | 源站 `lib/admin/uploads.ts` |
| 单次 HTTP 请求体 | 代理 **12 MiB** / Cloudflare Workers **100 MiB（Free、Pro）、200 MiB（Business）、500 MiB（Enterprise）** / 源站分片校验 8 MiB | 取最小 → **8 MiB 有效** |
| 单个资源总量 | 默认 **2 GiB**（环境变量 `MAX_SOURCE_BYTES`） | 源站 |
| 单批文件数 | **5000** | 源站 |
| JSON 接口体 | **4 MiB** | 源站 `body()` |
| R2 multipart | 非末片最小 5 MiB、最大 5 GiB，最多 10000 片 | Cloudflare R2 |
| 超时 | 代理 `client_body_timeout`/`proxy_read_timeout` 均为 **300 s** | 本配置 |

结论：**实际单分片上限 8 MiB，单资源 2 GiB**。代理的 12 MiB 不会成为瓶颈；如果 8 MiB 分片在某些网络下仍超时，应改应用里的 `PART_SIZE`（4 MiB），而不是加大代理。`preflight.sh` 第 5 步会实测 8 MiB 能否到达源站。

### 7.6 其它

- `Set-Cookie: __cf_bm=...; Domain=chatgpt.site` 在代理域名下会被浏览器拒绝（域不匹配），属无害噪声，不影响功能。
- 后台 `robots: noindex` 已由源站提供，代理不需要额外加。

---

## 8. 部署步骤

### 8.1 服务器初始化（Ubuntu 22.04/24.04）

```bash
adduser --disabled-password --gecos "" deploy && usermod -aG sudo deploy
apt update && apt install -y nginx jq curl dnsutils certbot python3-certbot-nginx openssl
# 确认 nginx 版本（需 >= 1.27.3 才支持 upstream resolve）
nginx -v
```

若 `nginx -v` < 1.27.3：编辑配置删掉 `zone campus_origin 64k;` 与 `resolve`，改用启动时解析（CF IP 变更后 `nginx -s reload`）。

```bash
mkdir -p /var/cache/nginx/campus /var/www/certbot
chown -R www-data:www-data /var/cache/nginx
```

### 8.2 预检（决定性一步）

```bash
cd ops/cn-proxy/scripts
chmod +x *.sh
ORIGIN_URL=https://campus-scenery-3d.yesir2333.chatgpt.site ./preflight.sh
```

- 第 2 步必须 **PASS（200）**。若 403，**停止**，换机房/换 IP 段，不要继续。
- 顺手看第 6 步带宽估算。

### 8.3 证书

```bash
# 先把新域名的 A 记录指向本机（此时源站访问不受影响，只是新域名开始解析）
certbot certonly --webroot -w /var/www/certbot -d <新域名> --email <邮箱> --agree-tos -n
```

### 8.4 安装配置

```bash
cp ops/cn-proxy/nginx/campus-cn.conf /etc/nginx/conf.d/campus-cn.conf
# 替换占位符
sed -i 's/__PUBLIC_HOST__/<新域名>/g; s/__ORIGIN_HOST__/campus-scenery-3d.yesir2333.chatgpt.site/g; s/__RESOLVER__/223.5.5.5 119.29.29.29/g' \
    /etc/nginx/conf.d/campus-cn.conf
# 若已经有 default_server 占用 80/443，先禁用默认站点
rm -f /etc/nginx/sites-enabled/default

nginx -t && systemctl reload nginx
```

### 8.5 验证（切换正式解析之前）

```bash
# 用 hosts 绑定方式先验证，不动正式 DNS
echo "<代理IP> <新域名>" | sudo tee -a /etc/hosts     # 在测试机执行
./scripts/verify.sh https://<新域名> --upload-test
node scripts/bypass-scan.mjs https://<新域名>
```

浏览器人工检查（见 §9 清单）。**测试域名阶段不要动正式域名解析。**

### 8.6 生效

确认 §9 全绿后，才把 DNS A 记录指向代理 IP。提前 24 小时把 TTL 降到 300 s。

---

## 9. 验证清单

### 9.1 自动化（`verify.sh` 覆盖，代理上线后逐项应变绿）

- [ ] 首页 200、非 CF 拦截页、含站点标题
- [ ] 场景页 200
- [ ] 资源 `Range: bytes=0-1023` → **206** + `Content-Range` + `Content-Length` + `Accept-Ranges`
- [ ] `/_next/static` 经代理且二次请求 `HIT`
- [ ] `/api/admin/status` 200 且 `no-store`
- [ ] 未登录 `/api/admin/me` → 401
- [ ] 伪造 `Origin` 写请求 → **403**（确认没被代理放开）
- [ ] 登录 200 + 下发 `campus_admin`，`/api/admin/me` 200，退出后 401
- [ ] `--upload-test`：创建资源 → PUT 分片 → 删除，通道可用

### 9.2 人工必测（自动化替代不了）

- [ ] **真实三维模型首屏渲染**：进 `/scenes/<id>`，模型出来、可旋转、无白屏
- [ ] **手机 4G 访问**（关 WiFi），记录首屏耗时
- [ ] 后台上传一个**多分块大模型**（>8 MB，最好直接用 streamed SOG 目录），进度条走完
- [ ] 保存草稿 → 刷新后草稿还在
- [ ] 发布 → 游客侧（无痕窗口）能看到新版本
- [ ] 回滚到上一版本 → 游客侧生效
- [ ] 退出登录 → 后台回到未登录态
- [ ] 隐藏某个场景 → 游客侧列表不再出现

> 验收环境限制：本次诊断在**大陆 CERNET（武汉）**完成，但只能测到源站被拦截这一层；代理部署后的真实速率需要代理机就位后重测。若无大陆测试环境，将标注为"仅境外节点验证"。

---

## 10. 日常运维

### 启动 / 重启

```bash
systemctl enable --now nginx
systemctl reload nginx     # 改配置后
systemctl restart nginx    # 异常时
```

### 日志

```bash
tail -f /var/log/nginx/campus-cn.access.log
# 只看后台与错误
grep '/api/admin/' /var/log/nginx/campus-cn.access.log | tail -50
grep -c ' 5[0-9][0-9] ' /var/log/nginx/campus-cn.access.log
```

建议配置 logrotate（保留 14 天）：

```
/var/log/nginx/campus-cn.*.log {
    daily
    rotate 14
    compress
    missingok
    notifempty
    sharedscripts
    postrotate
        systemctl reload nginx >/dev/null 2>&1 || true
    endscript
}
```

### 常见故障对照

| 现象 | 排查 | 处置 |
| --- | --- | --- |
| 首页 403 + "you have been blocked" | `preflight.sh` 第 2 步 | 代理 IP 被 CF 风控：换 IP/机房 |
| 首页 200，后台登录 403「来源校验失败」 | 检查 `map $http_origin` 是否含新域名（注意 http/https、大小写、有无端口、有无尾斜杠） | 修正白名单后 `nginx -s reload` |
| 后台登录 429 | 见 §7.1 | 等 15 分钟 / 换出口 IP / 应用修复 |
| 模型一直转圈，Network 里 206 变 200 或长度不对 | `curl -H 'Range: bytes=0-1023' -D-` 看头 | 检查是否被 gzip / `proxy_buffering` 改坏 |
| 上传 413 | `client_max_body_size` | ≥12m；同时确认 Worker 套餐请求体上限 |
| 上传超时 | `proxy_read_timeout` / `client_body_timeout` | 设 300s，`proxy_request_buffering off` |
| 发布后游客仍看到旧内容 | 代理缓存或浏览器缓存 | `purge-cache.sh`；源站自身对公开资源是 300 s |
| 证书过期 | `certbot renew --dry-run` | 加 systemd timer |

### 更新

- **源站更新**：完全不用管代理，下次请求自动取新内容。
- **代理配置更新**：改文件 → `nginx -t` → `systemctl reload nginx`（不断连接）。
- **nginx 自身升级**：`apt upgrade nginx` 后 `systemctl reload`。

---

## 11. 回滚

因为**从未修改源站**，回滚成本极低，任何时候都可以整体退回原状态：

| 变更 | 回滚动作 | 生效时间 |
| --- | --- | --- |
| DNS A 记录指向代理 | 删掉这条 A 记录（或改回原值） | TTL（建议提前降到 300 s） |
| 代理服务异常 | `systemctl stop nginx`，或直接关机 | 立即 |
| 配置错误 | `cp /etc/nginx/conf.d/campus-cn.conf.bak ...` → `nginx -t` → `reload` | 秒级 |
| 证书问题 | 代理停机即可，源站域名不受影响 | 立即 |

**关键点：源站 `campus-scenery-3d.yesir2333.chatgpt.site` 与 D1/R2 全程未被触碰。** 即使代理彻底失败，原有访问方式（境外/代理工具）仍然可用。

上线前请备份：

```bash
cp /etc/nginx/conf.d/campus-cn.conf /etc/nginx/conf.d/campus-cn.conf.bak.$(date +%F)
```

---

## 12. 如果实测效果不好

按顺序判断，**不要**直接跳到"整站迁移"：

1. **只是首屏慢**（<100 KB/s）：先确认代理出口带宽与线路，换 CN2 GIA/CMI 线路；开 §6 可选缓存模式（60 s）。
2. **模型分块慢但页面快**：把 `/models/*` 与 `/api/assets/*` 交给对象存储直链（腾讯云 COS / 阿里云 OSS + CDN）——**需要备案**，但可以只对静态资源做，应用与后台不动。
3. **想彻底摆脱 Cloudflare**：迁移到自有云（Workers → Node/容器，D1 → MySQL/PG，R2 → COS/OSS），后台逻辑可复用，但属于整站迁移，**必须单独评审，不在此次范围**。

任何涉及**换域名解析、改源站、产生费用**的动作，我都会先给出可审查的变更单与回滚步骤，等你确认后再执行。

---

## 附录：原始实测记录（2026-11-06）

```
大陆（武汉 CERNET AS4538，218.197.142.113）
  GET /                       -> 403   TLS 0.450s  TTFB 0.770s  cf-ray ...-HKG
  GET /admin                  -> 403
  GET /api/health             -> 403
  GET /_next/nonexistent.js   -> 403
  GET /robots.txt             -> 403
  GET /favicon.ico            -> 403
  响应头：server: cloudflare / set-cookie: __cf_bm=...; Domain=chatgpt.site
  页面：Attention Required! | Cloudflare → "Sorry, you have been blocked
        You are unable to access chatgpt.site"

全球节点（check-host.net，同一时刻）
  ch1 瑞士苏黎世   200       in1 印度孟买    200
  hu1 匈牙利       200       it2 意大利米兰  200
  md1 摩尔多瓦     200       tr2 土耳其      200
  us1 美国洛杉矶   200       ir7 伊朗德黑兰  403

DNS：104.18.22.186 / 104.18.23.186
```

**未解决项**：代理部署后的真实大陆速率、手机端首屏、大模型上传耗时 —— 需服务器就位后补测。
