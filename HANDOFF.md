# novel-reading 手机试用交接

## 发布状态 · 2026-12-26

**已上线，待手机登录试用。** [阅读器](https://read.908806.xyz/) · [扫码入口](reader-qr.png)。Cloudflare Worker novel-reading，线上版本 55943945-1c6d-4116-8800-1eada92291c3，手动发布。Access 仅允许原对话指定的单个邮箱，邮件验证码登录，应用会话 720 小时。邮箱、验证码及授权凭据不入库。

已核对生产域名、Access 策略、默认域名与预览入口关闭。匿名 HTTPS 请求 / 和 /index.html 均返回 302，跟随跳转可打开 Access 登录页。测试网络出现过间歇性 TLS 连接重置，重试成功。尚未验证收信、登录后的公网页面和手机实机。若反馈打不开，请先区分网络连接、Access 收信与阅读器本身。

## 从这里接手

在 novel-reading 独立仓库的 demo 分支工作。先读本文和 ROADMAP.md，核对 git status -sb、git log -5 和线上版本。用户下一轮希望先讨论手机体验和方向，优先复现反馈，再决定是否继续 v2.3。不要把浏览器模拟当作手机验收。

- GitHub 已收到 demo 的 12 个开发提交。v2.2 标签指向 9cdab65，包含阅读操作和 HTTPS 迁移测试。线上试用页来自 c3cde39，包含 da0faea 加入的 v2.3 只读恢复预览。两者不可混称。
- 试用 HTML 的 SHA-256 为 6A0869C17849EEDC20920689AB780E1681543CD69139A340596A05697C59EE2E。根目录 index.html 是双击交付版，src/index.html 才是源码入口。运行 npm run build 后再 npm test，核对 dist/index.html 与根目录文件一致。本轮 28 个测试文件、226 项通过。
- tests/reader-browser.cjs 覆盖跨章、回看保护、滚动、触屏和排版切换。tests/https-reader.cjs 使用自签证书和临时 Edge 配置检查空库迁入、取消、重复导入与重载。此前两个脚本都已通过，均需独立 Playwright，后者还需 OpenSSL。详见 v2-features.md。

## 网站发布

固定地址为 https://read.908806.xyz/ 。手动发布，独立 Worker 名称 novel-reading。只允许发布构建页，禁止上传样本、书库、备份、仓库目录或本地配置。保留双击版。无后端、无云同步，不加入第三方统计。

- 发布前先检查 Cloudflare Access 组织及邮件验证码身份源。仅为 read.908806.xyz 全路径创建自托管应用，允许用户指定的单个邮箱，目标会话 30 天。邮箱只在私有配置中维护。不要启用整个账户的默认拒绝，也不要修改其它站点。
- 关闭 workers.dev 和预览地址，设置禁止索引，确认白名单后再绑定自定义域名。检查匿名访问根路径与 /index.html 均无法读取正文，核对证书、登录、刷新、备份与恢复。更新时保持协议和域名不变，避免切换浏览器存储空间。
- 代码回退可从 v2.2 标签单独取出 index.html，经检查后按同一流程重新发布。不要 reset 工作区。若访问控制异常，先撤下阅读器域名绑定，保留 Access 保护，再排查。页面回退不会恢复手机上的书库。

### 手动更新

在项目目录使用本机官方 cf CLI 的 novel-reading 配置。先检查 Access 仍为单邮箱允许、应用覆盖整个主机，再执行以下命令。不要直接上传 dist，里面可能残留调试文件。构建配置见 cloudflare.config.ts。

```powershell
npm run build
npm test
node stage-reader.mjs
npx cf@1.4.0 deploy .cloudflare/reader-only --profile novel-reading --dry-run
```

每步成功后才继续。检查 .cloudflare/output/v1/workers/default/worker.config.json 中域名正确，workersDev 与 previewUrls 均为 false，assets 仅含 index.html 和 _headers。确认需要发布时去掉 --dry-run，发布日志应只列出一个静态资源，_headers 为响应配置。重新核对匿名跳转、版本号与指纹。不要将代理、令牌写入项目。

## 手机试用顺序

1. 在固定的普通浏览器打开网站。先用小 TXT，检查目录、字体、底栏和刘海区域。双击版和网站版各有独立存储，切换设备时用单书 JSON 迁移。备份含明文，不要提交仓库。
2. 读到中间，长按选词、滑动、左右轻点翻页、拖动进度后取消；打开自动滚动并跨章，切后台再回来应保持停止。切换排版和横竖屏时记录是否跳段。
3. 通过搜索回看前文并翻页，刷新应回到主进度。选「从这里继续读」后刷新才应停在新位置。记录浏览器、机型、书籍大小、复现步骤、期望和实际位置，反馈无需提供完整小说。
4. 导出备份并确认下载成功，再用空书库核对进度和书签。避免清理唯一一份书库。预设和按书覆盖仍只在浏览器本地。已存在的文件仅显示差异，确认恢复仍跳过已有文件。
5. 待讨论项包括多设备进度选择与书签合并、书架、连载版本管理和断网冷启动。未实现 PWA，网站首次加载需要网络。
