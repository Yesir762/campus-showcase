# 局域网本地部署（macOS 本机）

目标：不依赖外网、不动线上站点，在**同一局域网**内用浏览器打开这个三维校园站点，并且能进后台改内容。

## 访问地址

| 入口 | 地址 |
| --- | --- |
| 前台 | `http://<本机局域网IP>:5173/` |
| 后台 | `http://<本机局域网IP>:5173/admin` |
| 本机自测 | `http://127.0.0.1:5173/` |

本次部署时的本机 IP 是 `10.91.104.177`。路由器重新分配地址后 IP 会变，用下面的命令重新获取：

```bash
ipconfig getifaddr en0 || ifconfig | grep "inet " | grep -v 127.0.0.1
```

`bash ops/lan/start.sh` 会自动探测并打印当前可用的前台 / 后台地址。

## 启动与停止

```bash
bash ops/lan/start.sh    # 启动，保持终端窗口打开；Ctrl+C 停止
```

脚本发现 5173 已被占用时不会重复启动，只列出现有进程。

## 管理员口令

用户名是 `Yesir2333`（来自本地库 `admins` 表）。口令只存 PBKDF2 散列，无法查看，只能重置：

```bash
bash ops/lan/reset-admin.sh
```

口令在终端里输入、不回显，不会进入 shell 历史和聊天记录。重置会同时吊销该账号所有旧会话。

## 当前运行形态

- 运行的是**开发模式服务器**（`vinext dev` + Cloudflare Workers 本地运行时），不是生产构建。
- 数据库是本地 D1 模拟库：`.wrangler/state/v3/d1/`；对象存储是本地 R2 模拟：`.wrangler/state/v3/r2/`。
- 因此**本地数据与线上完全隔离**：本地改了草稿、发布、删除资源，都不会影响线上；线上也不会同步到本地。
- 本地库里已有 3 个公开场景（`main-campus`、`navigation-building`、`navigation-museum`）、18 个资源、21 条发布记录。
- 模型文件走仓库里的 `public/models/`（`yujiatou-test-v2` 约 351 MB，含 Streamed SOG 分块），已实测 `Range` 请求返回 `206`。

## 已验证（2026-11-26，通过局域网 IP 访问）

- 首页 `200`，标题 `云漫武理｜武汉理工大学余家头校区`
- 场景页 `/scenes/main-campus` `200`
- `streamed-integrity.json`、`0_0/meta.json` → `application/json`；`0_0/means_l.webp` → `image/webp`
- `block0-lod0.sog`（44.9 MB）完整下载 `200`，`Range: bytes=0-1023` → `206` + `Content-Range`
- `/admin` `200`；`/api/admin/status` → `{"initialized":true}`；未登录访问 `/api/admin/me` → `401`
- 局域网 Origin 下 `POST /api/admin/login` 返回 `401`（口令错误，说明来源校验通过而不是被拦），伪造 Origin 返回 `403`

## 已知限制

- **HTTP 不是 HTTPS**。后台会话 Cookie 只在 `https://` 请求下带 `Secure` 标记（见 `app/api/admin/[...path]/route.ts` 的 `cookie()`），所以局域网 HTTP 下登录可用；但也意味着**不要把这条链路当成安全通道**，同一局域网内抓包能看到流量。
- 系统防火墙当前是关闭状态（`socketfilterfw --getglobalstate` → `disabled`），所以没做放行配置。若之后打开防火墙，需要允许 Node 接收入站连接，或用 `sudo socketfilterfw --add` 放行。
- 只监听 IPv4。用 `主机名.local` 访问会被 Vite 的 host 校验拒绝（`403`），请用 IP。
- 开发模式带 HMR 和源码映射，首屏比生产构建慢；多人同时加载大模型时更明显。
- 手机能访问的前提是和这台 Mac 在**同一个网段**（当前 `10.91.0.0/16`），跨网段或走 4G 都不行。

## 如需“更像生产”的本地部署

仓库里另有一条自托管路径 `ops/aliyun/`：`CAMPUS_ALIYUN=1 next build` 出 standalone + Node 服务 + 本地 SQLite（`lib/runtime/sqlite.mjs`），不带开发模式开销。

它和当前这套**不是同一个数据库**：切换过去需要重新建库、重新灌 351 MB 模型资源（`scripts/admin/seed-models.mjs` 走上传接口逐个分片写入），并且该路径的构建脚本要求 Node 24（本机是 22.22.2）。所以今天没有走这条，需要时再单独做一次迁移。
