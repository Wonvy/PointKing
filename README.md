# PointKing

Language: [中文](#中文) | [English](#english)

## PointKing 2.0（开发中）

2.0 正在重写为 TypeScript monorepo：设计师用 Tauri 桌面端（macOS / Windows），客户用浏览器。旧版（根目录的 `index.html`、`script.js`、`server.mjs`）在新版上线前保持原样可用。

```text
apps/web        标注界面（React + Vite），浏览器和桌面端共用
apps/desktop    Tauri 2 桌面外壳
apps/server     分享服务器（Fastify）：链接 + 6 位访问码、文件、标注同步
packages/annotate  标注数据模型、几何计算、旧数据转换
packages/library   本地文件库（IndexedDB）与旧版数据迁移
packages/viewer    PDF / 图片页面加载与渲染
packages/ui        设计 tokens
packages/i18n      中英文文案
```

需要 Node 22.13+；桌面端还需要 Rust。

```bash
npm install
npm run dev            # 浏览器打开 http://localhost:5173
npm run server         # 分享服务器（另开一个终端），开发时 /api 自动转到 8787
npm test               # 单元测试
npm run typecheck      # 类型检查
npm run desktop:dev    # 桌面端开发模式
npm run desktop:build  # 打包桌面端
```

### 分享给客户（P1）

设计师打开文件后点右上角“分享”，填上服务器地址、自己的称呼和有效期，就会得到一个链接和 6 位访问码，可一键复制成一段话发给客户。客户用浏览器打开链接、输入访问码和称呼后，就能看图、加标注；双方的标注约 4 秒内互相同步，卡片上会显示是谁写的。

- 访问码：连续输错 5 次锁 15 分钟，累计输错 20 次冻结，同一 IP 每分钟最多试 10 次。“换一个”会让所有已进入的客户回到访问码页。
- 链接本身不可猜（128 位随机），服务器只保存访问码和设计师令牌的哈希。
- 正式部署：`npm run build` 后 `npm run server:start`，服务器在 8787 端口同时提供网页和接口；放到 HTTPS 反向代理或内网穿透后面即可外网访问。可用环境变量 `PORT`、`HOST`、`DATA_DIR`（默认 `apps/server/data`）、`POINTKING_SECRET`（不填会自动生成并保存在数据目录）、`MAX_UPLOAD_BYTES`。
- 还没做：桌面端“一键外网”中转、局域网直连、手机端布局、版本管理。

### 安装包（GitHub Actions 自动生成）

[.github/workflows/desktop.yml](.github/workflows/desktop.yml) 会在 GitHub 上打出两个安装包：macOS 通用版 `.dmg`（Apple 芯片和 Intel 都能用）和 Windows `-setup.exe`。

- 发正式版：改好代码后打一个版本标签并推上去，安装包的版本号取自标签。大约 5–15 分钟后，仓库的 [Releases](https://github.com/Wonvy/PointKing/releases) 里会自动发布这个版本，附带两个安装包。`v0.2.0-beta.1` 这类标签会标成预发布。

  ```bash
  git tag v0.2.0
  git push origin v0.2.0
  ```

- 日常构建：合并到 main、或 PR 改动了应用代码时也会自动打包，在 Actions 里对应那次运行的页面底部下载（保留 30 天）。也可以在 Actions → Desktop installers → Run workflow 手动触发（这个按钮要等工作流合并进 main 后才出现）。
- 预填分享服务器：在仓库 Settings → Secrets and variables → Actions → Variables 里加一个 `PK_SERVER`（例如 `https://pk.yourstudio.cn/`），打出来的安装包会默认用这个地址分享。
- 目前没有代码签名，第一次打开会被系统拦一下：
  - macOS：双击后提示无法验证开发者，到“系统设置 → 隐私与安全性”底部点“仍要打开”。
  - Windows：SmartScreen 提示时点“更多信息 → 仍要运行”。
  - 想去掉这一步，需要 Apple Developer 账号（公证）和 Windows 代码签名证书，之后在工作流里加上对应的密钥即可。

迁移进度见 [docs/p0-parity.md](docs/p0-parity.md)，整体方案见 [docs/pointking-2-proposal.html](docs/pointking-2-proposal.html)。

## 中文

PointKing 是一个面向设计稿、图片和 PDF 的本地批注工作台。它运行在浏览器中，支持多文档管理、画布缩放、矩形批注、图片粘贴和局域网手机调试。

### 功能

- 导入 PDF、PNG、JPG 文件进行批注
- 支持多个文档，左侧文件列表可切换、重命名和删除
- 支持新建空白画布，并在启动页添加文件或粘贴图片
- 支持 `Ctrl+V` 将剪贴板图片追加到当前文档末尾
- 支持矩形批注、意见输入、参考图片粘贴和右侧批注列表
- 支持画布缩放、底部缩放滑块和批注详细引线显示
- 支持中英文界面切换
- 支持局域网访问，方便手机端调试

### 快速启动

```bash
node server.mjs
```

默认地址：

```text
http://127.0.0.1:8081
```

局域网调试时，使用当前电脑的局域网 IP 访问：

```text
http://你的局域网IP:8081
```

例如：

```text
http://192.168.2.228:8081
```

也可以通过环境变量修改端口和监听地址：

```bash
PORT=8082 HOST=0.0.0.0 node server.mjs
```

Windows PowerShell：

```powershell
$env:PORT=8082
$env:HOST="0.0.0.0"
node server.mjs
```

### 常用操作

- `T`：切换到批注工具
- `V`：切换到移动工具
- `Z`：切换到放大镜工具
- `Space`：临时抓手移动画布
- `Ctrl+V`：在画板外粘贴图片到当前文档
- `+` / `-`：调整放大镜倍率
- `1` / `2` / `3` / `4`：快速切换放大镜倍率
- 双击画布：添加点批注
- 拖拽画布区域：添加矩形批注

### 目录结构

```text
.
├── index.html
├── script.js
├── styles.css
├── server.mjs
└── vendor/
```

### 开发说明

项目当前不依赖构建步骤，修改 `index.html`、`script.js` 或 `styles.css` 后刷新浏览器即可。`server.mjs` 会为静态资源添加 `Cache-Control: no-store`，便于本地和局域网调试。

## English

PointKing is a local review workspace for images and PDFs. It runs in the browser and supports multi-document review, canvas zooming, rectangle annotations, clipboard image paste, and LAN mobile debugging.

### Features

- Import PDF, PNG, and JPG files for review
- Manage multiple documents from the left file list
- Rename, switch, and delete documents
- Create a blank board and add files from the startup view
- Paste clipboard images with `Ctrl+V` and append them to the current document
- Create rectangle annotations with notes and reference images
- Review annotations from the right-side comments panel
- Zoom the canvas with the bottom slider
- Show detailed annotation callouts for export-friendly review images
- Switch the interface between Chinese and English
- Access the app from other devices on the same LAN

### Quick Start

```bash
node server.mjs
```

Default local URL:

```text
http://127.0.0.1:8081
```

For LAN debugging, open the app with your computer's LAN IP:

```text
http://your-lan-ip:8081
```

Example:

```text
http://192.168.2.228:8081
```

You can also change the port and host with environment variables:

```bash
PORT=8082 HOST=0.0.0.0 node server.mjs
```

Windows PowerShell:

```powershell
$env:PORT=8082
$env:HOST="0.0.0.0"
node server.mjs
```

### Shortcuts

- `T`: annotation tool
- `V`: move tool
- `Z`: magnifier tool
- `Space`: temporary hand-pan mode
- `Ctrl+V`: paste a clipboard image into the current document
- `+` / `-`: adjust magnifier scale
- `1` / `2` / `3` / `4`: switch magnifier scale quickly
- Double-click the canvas: add a point annotation
- Drag on the canvas: create a rectangle annotation

### Project Structure

```text
.
├── index.html
├── script.js
├── styles.css
├── server.mjs
└── vendor/
```

### Development

There is no build step at the moment. Edit `index.html`, `script.js`, or `styles.css`, then refresh the browser. `server.mjs` serves static files with `Cache-Control: no-store`, which makes local and LAN debugging easier.

### Live sharing

Use **Export → Create share link** to upload the current source file and create a unique collaboration URL. Participants can see live pointers and synchronize annotations, zoom/pan state, and video playback. The server deletes each shared session and its uploaded file 24 hours after creation.

Live sharing requires `server.mjs`; a static-file-only host cannot provide uploads or server-sent events. Production reverse proxies should disable buffering for the PointKing route and allow request bodies up to the configured `SHARE_MAX_UPLOAD_BYTES` value.
