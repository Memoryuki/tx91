# Daily updates

## 2026-10-23：即时上传、自动播放与日志搜索

选择文件即开始私密上传，每个文件单独显示进度；上传时和上传后都能排序、移除、继续添加。点击“发布资源”会等待所有文件上传成功，再自动发布；失败保留重试，不发布不完整内容。只有显式“保存草稿”才保存内容，上传任务本身可恢复；发布后清空表单。不再提供“文件”类型，保留已有内容的查看/下载兼容。普通入口和按钮改为“发布资源”，仅PMV/游戏素材上传至管理员后台时叫“上传资源”。修复普通资源受隐藏发布方式字段影响而无法创建/保存的问题。

首页打开视频即尝试自动播放，仍使用流畅预览和原有下一段/关闭释放逻辑；浏览器限制自动播放时提示点击播放。更新日志日期框初始显示当天，但默认显示全部日期的记录，仍按时间倒序分页。手动更改日期后才筛选，点击“全部日期”恢复。新增标题、日志正文或上传者搜索，可与日期/类型组合，刷新保留搜索条件；继续只搜索当前公开记录。

无存储路径、依赖、数据库结构或定时任务变化。验证：`tools/instant-upload-test.cjs`（Chromium/Firefox，隔离8795；分片协议在浏览器中模拟，最终附件/发布/日志走真实隔离接口），`tools/pmv-test.cjs`，`backend/test_update_search.py`，`backend/test_publication_metadata.py`。历史更新记录保留当时事实，本次上线另记一条站点更新。

## 2026-10-19：资料原位编辑与密码弹窗

资料在原卡片内编辑，右上“编辑”切换为“取消编辑”，已有字段及公开范围自动带入，不再单独展开重复的编辑资料区或显示“收起”。签名和自定义资料内容可Shift+Enter换行，保存和展示保留换行。取消编辑丢弃未保存文字和待选头像；头像随“保存资料”提交。

单独页面右上用户名菜单增加“修改密码”，通过弹窗填写，失败时留在弹窗提示，成功后清空密码输入并提示完成；关闭弹窗不保留密码。移除资料页原来的密码区和回收站多余外框。

后端沿用现有资料公开范围和密码校验/会话失效接口，无数据迁移、依赖或定时任务调整。另修复上传页编辑已有草稿时，资料未加载完成就启用按钮的竞态，避免误用默认发布方式。验证见 `tools/profile-inline-test.cjs` 和 `backend/test_profiles.py`。

## 2026-10-19：PMV并入首页

主页移除重复的“PMV”导航项，保留“PMV专区”，点击直接选中首页的PMV分类。选择PMV后，原类型和排序换为游戏日期、地图、模式、成员筛选，保留搜索、分页与首页播放。筛选支持刷新和前后退，桌面与手机均沿用首页暖色布局。原PMV独立页面跳转首页；私密素材的预览、下载、直接发布、清理移入后台“PMV素材”。以下独立PMV页面的记录为当时行为。

## 2026-10-19：手机账号栏与PMV发布选择

手机首页用户名和管理后台保持同一行，长用户名省略显示。PMV及游戏素材可选择“直接发布”或“上传至管理员后台”；登录成员可公开自己的视频，后台可直接发布已有素材，不重复下载上传。显式保存草稿保留发布选择；直接发布前仍是私密文件。旧日志中的管理员专属PMV规则为当时行为，本次调整后由上传者选择发布方式。

## 2026-10-19: 账号导航、评论定位与RSS

首页点击用户名进入个人中心，不再单独显示个人中心或退出登录按钮。资料默认展开，标题区分“我的资料”和“TA的资料”；单独页面右上用户名下拉提供退出登录。后台账号的普通角色显示“成员”。

后台饼图通过折线连接分类文字，鼠标长按拖动、触摸拖动和方向键均可旋转，连线跟随扇区，文字保持正向。移除后台左上的重复PMV入口；首页增加常驻PMV分类，保留独立专区入口。

后台评论文字可点击，自动打开资源并定位目标评论；跨页评论及回复自动翻页、展开并高亮。已回收、未公开或已被替换的资源不提供失效跳转。首页免责声明及维护提示采用本次指定文案。

RSS入口改为真实 `/rss.xml`，含最近50条网站更新和公开资源上传动态，支持订阅发现、稳定条目标识与ETag重新验证；每次读取重新检查当前可见性，排除草稿、私密素材、回收站及已替换文件的旧记录。无数据迁移或新定时任务。验证：`python -m pytest backend -q`、`node tools/navigation-rss-test.cjs`。

## 2026-10-17: PMV专区

新增无畏契约PMV专区。成员上传游戏素材，管理员统一下载剪辑、按成员上传视频并手动清理素材。视频可按游戏日期、地图、模式、成员筛选，默认最新上传在前；专区不显示花哨角标。

后续调整：入口移到图文报道左侧，页面沿用更新日志样式；修复切换上传类型后按钮文案串用的问题，管理员上传选项简化为PMV。日期默认当天，内置13张地图和三种模式。游戏素材单独存放，网页下载经FileBrowser服务转发，管理员已下载链接标深蓝。

Private game submissions use `submitted`, never `published`, so publication triggers and public history do not expose them. PMV highlights use ordinary published work containers and existing recycle-bin retention. `contents` adds `game_date`, `game_map`, `game_mode`, `player_id` columns; no existing files or storage paths are moved. At that rollout the new kinds were immutable and only administrators created/published PMV videos; the publication-choice update above supersedes those restrictions. Raw-file, download and preview access checks allow source owners and administrators, not other members. Deployment checkpoint and verification are recorded in `/home/aooster/SERVER.md`.

Public page `/updates.html`; entry in homepage navigation and admin navigation.
Website changes and uploads have distinct text/icon labels plus red/blue cards
(not color-only). Date/type filters and 20-item server-side pagination use
Asia/Shanghai calendar days. Existing `/?work=` and member-detail links are
reused; uploader names link to public profiles.

`release_notes` contains administrator-authored plain-text release summaries.
Only server-verified administrators may create/edit/delete. Requests have
idempotency keys, body bounds, origin checks and optimistic version checking.
Administrator maintenance actions are audited privately; the public feed never
exports the private audit table, backup paths, moderation reports or profiles.

`publication_events` records new legacy uploads and first publication of work/
member containers with SQLite triggers, in the same transaction as publication.
Staged child assets are not separate public events. Editing, republishing or
restoring a resource does not generate repeated upload events. Queries join
current visibility and current titles/identities, so drafts, trash, removed
resources and private attachments do not leak. Filename signatures protect
legacy integer ID reuse.

Migration backfills current public legacy resources and publications by their
creation timestamps. Previous first-publication times were not captured; these
rows explicitly show a historical/backfilled warning, not invented precision.
Older deleted/private material is not publicly reconstructed.

`release-history.json` contains factual site-deployment summaries for Oct 12–15,
2026, from the server documentation. Deployment explicitly imports them once,
with author ID 0 rendered as “站点维护”; no real administrator is
falsely presented as having written historical notes. It is not seeded on each
startup, so admin edits/deletions persist. Future admin-written notes show their
actual author. The release history JSON is included in source backups.

Additive schema/triggers only. Existing resource bytes, accounts and roles are
unchanged. Back up source/SQLite before deployment. Keep new tables on source
rollback, never restore the old DB over subsequent uploads/notes. Normal TX91
verified daily backups include the new tables automatically.

Evidence and non-production browser fixtures: `output/updates/`.
