# 本机转换服务

## 连接同一台电脑上的局域网网站

从项目根目录运行 `node converter/start-local.mjs --local-site`。仅连接 `http://127.0.0.1:5173`，使用根目录 `.dev.vars` 的本地 `CONVERTER_TOKEN`，节点名为 `campus-lan-local`。网站使用其他端口时，用 `CAMPUS_LOCAL_PORT` 指定。

按 `Ctrl+C` 或运行 `node converter/start-local.mjs --local-site --stop` 停止本地节点。该模式的日志在 `.runtime/converter-lan.log`，控制端口为本机回环 `17864`。

## 本机节点连接线上网站

连接线上后台：https://campus-scenery-3d.yesir2333.chatgpt.site/admin

### 启动与停止

在 Finder 中双击本目录的 `启动转换服务.command`，保持打开的终端运行。
也可以在本目录执行 `npm run start:local`。
看到“节点已连接，等待转换任务”后，在后台的“资源与转换”上传文件，点击“转为 SOG”。
后台节点名称为 `yesir-mac-local`。

在运行终端按 **Ctrl+C**，或双击 `停止转换服务.command` 停止；等待“转换服务已停止”再关闭窗口。
后台超过约 2 分钟未收到心跳才显示离线。停止时正在执行的任务会停止本机处理，租约过期后在下次启动时重新领取（整项重做，不是断点续算）。历史失败任务需在后台手动重试。

电脑需要保持开机、联网、未休眠。未安装登录自启服务，不需要 Docker。
默认一次处理一个任务、使用两个编码线程；处理产物不会自动发布场景。

### 配置和日志

- `.env` 保存 `SITE_URL`、`CONVERTER_TOKEN`、`NODE_NAME`，权限为仅当前用户可读写，已被 Git 忽略。不要分享此文件。
- `.runtime/converter.log` 保存连接状态、任务阶段和错误；启动时超过 5 MiB 的旧日志保留为 `converter.log.1`。
- 本机回环端口 `17863` 用于防止重复启动。出现“已启动或端口占用”时检查已有运行终端，不要反复启动。
- 401 会明确报认证错误并退出；403 提示检查网络访问限制并保持重试。临时网络故障每 10 秒重试；任务处理中网络异常会留下失败记录或等待租约过期后重领。
- 缺少依赖时在本目录执行 `npm ci`。当前机器 Node.js 22.12.0 已通过转换工具验证；主网站开发构建另有 Node 版本要求。

如要更换密钥，必须同步更新本机 `.env` 和线上 `CONVERTER_TOKEN`，并按 Sites 要求重新部署已保存的网站版本以应用环境配置。不要更改管理员口令。

## 隔离复验

在本目录执行 `node verify-local.mjs`：使用本地 HTTP 服务和合成 512 点模型，验证 403 重连、转换、上传、SHA-256、点数和正常停止，不访问线上数据。
