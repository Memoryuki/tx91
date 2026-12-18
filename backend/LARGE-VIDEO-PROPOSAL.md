# 已选定并实现：FileBrowser 分片上传、完整原片预览

2026-10-13 用户选择新增资源目录挂载 FileBrowser，TX91 借用其上传接口；随后明确要求“全量预览即可”。因此原片保持字节不变、直接播放，不生成压缩副本，不安装 FFmpeg，不使用同步转码。

## 数据边界

- TX91 SQLite、账号/哈希会话、旧 `files/`、临时目录及服务凭据仍在 `/home/aooster/homelab/apps/tx91-data`。
- 新原片独立存放于 `/home/aooster/homelab/apps/tx91-resources`，FileBrowser 只挂载这个目录为 `/tx91`，source 名为 `TX91资源`；不暴露 TX91 数据库或整个应用目录。
- 现有 Downloads 挂载/source 不变。新 source 对无关账号默认关闭，管理员增加对应导航；独立服务账号只拥有该 source 的上传/删除/下载权限，没有管理、分享、API-key 或修改权限（2026-10-17为游戏素材网页下载增加下载权限，先重新验证账号只可访问TX91 source；详见 PMV.md）。
- 服务密码以 mode 0600 JSON 留在 TX91 私有状态中。后端缓存登录令牌、到期/401刷新，并对登录失败退避；不把令牌、密码、原始内部错误或任意 FileBrowser 路径交给网页。
- 既有资源不用迁移文件；`resources.storage` 新列默认 `legacy`，新资源使用 `filebrowser`。下载/播放器统一使用原来的资源 ID URL。

## 真实协议

Cloudflare 的约100MB限制是**单次 HTTP 请求**限制；仅换 FileBrowser 或改为 HTTP Transfer-Encoding chunked 不能绕过。网页发送独立 8MiB 请求：

1. `POST /api/uploads`：登录/Origin校验，验证元数据和文件类型；SQLite `BEGIN IMMEDIATE` 记录磁盘剩余字节预留，返回 owner 绑定的上传 ID。客户端预先持久化随机 `requestId`，初始化重试不会重复预留。
2. `PUT /api/uploads/{id}/chunk`：浏览器携带 `X-Upload-Offset` 和最多8MiB原始二进制。后端先检查 owner，再读受边界限制的请求；四个并发读体上限防止重复分片撑满内存。
3. 后端使用固定 loopback FileBrowser API `POST /api/resources?source=TX91资源&path=/<服务端随机文件名>`，带 `X-File-Chunk-Offset` 和 `X-File-Total-Size`。不允许客户端指定 source/目标路径/覆盖标志。
4. FileBrowser Quantum **1.5.0-stable** 用 `<filename>.<md5(/tx91/filename)>.uploading.tmp` 持久保存分片，按 offset seek 写入，末片 rename 成原片。此临时命名规则是版本绑定的，升级前必须回归测试。
5. 后端读取本地挂载对应字节确认一致、fsync 后，才提交 SQLite 的已确认 offset 和末片 SHA256。丢失中间回复可安全重写同一 offset；丢失末片回复时仅在目标文件大小及该段字节完全一致后确认成功。末片重复不重复入库。
6. `GET /api/uploads/{id}` 返回已保存进度；刷新后重新选择指纹相同的本地文件继续。指纹包含名称、大小、mtime及首尾各64KiB SHA256，只用于防误选，不代替最终原片完整校验。
7. `POST /api/uploads/{id}/complete` 进入持久的 `finalizing` 状态；后台线程完整计算 SHA256并验证媒体签名，SQLite事务同时插入资源和标记完成。短请求轮询结果，不让一次 Cloudflare 请求等待整片校验。进程重启会继续未完成入库。
8. owner 的 `DELETE /api/uploads/{id}` 清理原片/临时片，确认文件消失并 fsync 才释放磁盘预留。24小时无活动任务自动清理；存储服务故障时保留预留并重试，不留下未计入磁盘安全检查的残片。已完成资源通过原有 owner 删除 API 操作。

上传期间尚未入库的文件没有公开媒体 URL。取消/过期/格式拒绝不能发布资源；上传会话状态保留7天后清理。资源删除使用 ID、owner、随机文件名共同匹配，避免 SQLite 整数 ID 被重用时删到另一条资源。

## 容量与播放

- 2026-10-13 用户进一步取消上传业务限制：不限制每用户总容量、每日上传次数、原片单文件大小，也移除原全站10GiB额度。文件大小仍须为正的 JSON 安全整数；超过实际可用磁盘空间时拒绝。未完成上传预留用于磁盘安全检查，不再用于账号配额。
- 每账号最多2个未完成任务、全站16个，磁盘至少预留2GiB安全余量。所有文件及临时空间仍在 `/home`。
- 原95MiB multipart `/api/upload` 请求边界保留兼容，其磁盘检查也包含新上传预留；生产页面统一走 FileBrowser 分片。未配置 FileBrowser 的独立本地运行可回退旧接口。
- 必须显式使用**单 Uvicorn worker**，目前磁盘/DB转换使用有界进程内锁。未来多 worker 扩展需要跨进程租约，不能只改 workers 数量。
- MP4/MOV/WebM/MKV尝试完整原片播放，HTTP Range/HEAD支持拖动；音频和图片保持原样。浏览器不支持编码时展示下载提示，不伪造播放或缓冲成功。不保证所有HEVC/AV1/MKV组合在所有手机上兼容。

## 验证与恢复

后端自动化覆盖认证/Origin、大小/流式边界、owner隔离、取消账号配额/磁盘预留并发、重复/丢失回复、取消/过期/清理失败重试、重启状态和删除ID复用。实际 FileBrowser 接口与隔离 TX91 数据验证超过100MiB WebM：Chromium/Firefox手机视口上传、故障重试、刷新续传、完整下载SHA256相等、Range、原片播放/拖动及取消/删除。另验证实际 staging 进程重启保留 Cookie 与 offset，生产同等只读 systemd 沙箱允许经 API写入并只读校验/fsync。

公网浏览器验收拦截全部账号/上传/删除 API，不创建生产测试数据；其播放器使用小测试媒体，因此不冒充真实公网100MiB上传/播放测试。

部署备份：`/home/aooster/homelab/backup/local/tx91-filebrowser-20261013-103218/`，含前置旧代码/旧媒体/SQLite、FileBrowser旧配置和校验过的冷 BoltDB。最终切换备份另保存停止写入后的 SQLite/媒体及新服务凭据。

回滚应优先前向修复或仅恢复前端。**旧后端只认识旧 files/，直接代码降级会隐藏后来入库的 FileBrowser 原片**；不可盲目恢复旧数据库或移除新挂载。保留新文件、元数据、凭据；若必须做存储回迁，应单独备份、审批并更新 storage 标识。FileBrowser 旧 DB 冷备份会丢掉新增服务账号及后续配置，不得覆盖正在写入的 DB。数据库和原片仍未纳入 TX91 定时/异地备份；现有 FileBrowser 定时任务只保护它自己的数据库，不保护这些媒体。
