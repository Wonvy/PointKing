<div align="center">

<img src="apps/desktop/branding/app-icon.png" width="116" alt="ShibaMark 图标">

# ShibaMark

**在设计稿上标注，分享给客户，每一处修改都有记录。**

[![最新版本](https://img.shields.io/github/v/release/Wonvy/ShibaMark?style=flat-square&color=ff5a12&label=release)](https://github.com/Wonvy/ShibaMark/releases/latest) [![安装包构建](https://img.shields.io/github/actions/workflow/status/Wonvy/ShibaMark/desktop.yml?style=flat-square&label=installers)](https://github.com/Wonvy/ShibaMark/actions/workflows/desktop.yml) ![macOS 和 Windows](https://img.shields.io/badge/macOS%20%C2%B7%20Windows-14161b?style=flat-square)

[English](README.md) · **简体中文**

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/zh/workspace-dark.webp">
  <img src="docs/images/zh/workspace.webp" alt="ShibaMark：一张带 5 条编号标注的海报，右侧是标注列表">
</picture>

ShibaMark 是给设计师用的桌面小工具：拖入图片、PDF 或视频，把要改的地方标清楚，再把链接和 6 位访问码发给客户。客户用浏览器就能看稿、加意见，不用注册也不用安装，双方的标注会互相同步。

<table>
<tr>
<td width="33%" valign="top"><b>✏️ 标注</b><br>点一下或拖个框。每条意见分<i>建议</i>、<i>改字</i>（原文 → 新文字）、<i>删除</i>三种。</td>
<td width="33%" valign="top"><b>🔗 共享</b><br>专属链接 + 6 位访问码。客户也能加标注，两边实时同步。</td>
<td width="33%" valign="top"><b>🗂️ 记录</b><br>每条意见都记着谁写的、什么时候写的，按页面或视频帧归档。</td>
</tr>
</table>

## 下载

| | 安装包 | 系统要求 |
|---|---|---|
| **macOS** | `ShibaMark_<版本>_universal.dmg` | macOS 12 及以上，Apple 芯片或 Intel |
| **Windows** | `ShibaMark_<版本>_x64-setup.exe` | Windows 10 / 11（64 位） |

**[→ 下载最新版本](https://github.com/Wonvy/ShibaMark/releases/latest)**

客户不需要安装，用浏览器打开你发的链接即可。安装界面和软件本身都会跟随系统语言显示中文或英文。

**自动更新：** ShibaMark 启动时会检查新版本（也可以点“使用帮助 → 检查更新”），先告诉你更新了什么，你点“立即更新”才会安装。更新包都有签名，和软件内置公钥对不上、或者版本比现在旧的都会被拒绝。当前版本号显示在左上角 Logo 旁边。

<details>
<summary><b>第一次打开时系统提示安全警告？</b></summary>
<br>

安装包暂时还没有代码签名，系统会拦一次：

- **macOS**：先打开一次 ShibaMark，然后到“系统设置 → 隐私与安全性”，点**仍要打开**。
- **Windows**：出现 SmartScreen 提示时，点**更多信息 → 仍要运行**。

</details>

## 功能一览

### 意见写清楚，改哪里一目了然

选好类型、写下意见、按回车提交。改字会把原文和新文字并排列出，不用再猜。

<img src="docs/images/zh/editor.webp" alt="编辑框里的改字：¥28 改为 ¥26">

### 视频逐帧批注

在任意位置暂停就能标在画面上，也可以针对整个镜头写意见。意见按时间排在音频波形上方，点一下直接跳到那一帧。

<img src="docs/images/zh/video.webp" alt="视频 00:03.4 处的一条标注，时间轴上有标记">

### 一个链接加 6 位访问码

选好有效期，复制整段邀请语发出去即可。访问码可以随时更换（已经进来的人需要重新输入），也能看到谁打开过，或者随时停止分享。

<img src="docs/images/zh/share.webp" alt="分享面板：链接、6 位访问码和有效期">

### 客户在浏览器里看稿、加意见

客户输入访问码和称呼，就能看到设计稿和全部标注，也能自己加。每张卡片都标着是谁写的。

<p align="center">
  <img src="docs/images/zh/client-gate.webp" width="49%" alt="客户的访问码页面">
  <img src="docs/images/zh/client-review.webp" width="49%" alt="客户看稿页面，标注已同步">
</p>

### 新手引导

第一次打开设计稿时，会用 6 步带你认识界面。之后随时点“使用帮助”（或按 <kbd>?</kbd>）再看一遍。

<img src="docs/images/zh/onboarding.webp" alt="引导第 2 步，指向“标注”工具">

## 快捷键

| 按键 | 作用 |
|---|---|
| <kbd>T</kbd> / <kbd>V</kbd> | 标注 / 查看 |
| 点击 · 拖动 | 点标注 · 框选区域 |
| <kbd>Enter</kbd> / <kbd>Esc</kbd> | 提交 / 取消意见 |
| <kbd>Delete</kbd> · <kbd>⌘</kbd> <kbd>Z</kbd> | 删除选中的标注 · 撤销 |
| <kbd>⌘</kbd> + 滚轮 · <kbd>Space</kbd> + 拖动 | 缩放 · 平移 |
| <kbd>Z</kbd> · <kbd>1</kbd>–<kbd>4</kbd> | 放大镜 · 放大倍率 |
| <kbd>Space</kbd> | 播放 / 暂停（视频） |
| <kbd>⌘</kbd> <kbd>V</kbd> | 把截图粘贴成新的一页 |
| <kbd>?</kbd> | 使用帮助 |

Windows 上用 <kbd>Ctrl</kbd> 代替 <kbd>⌘</kbd>。

## 两种分享方式

| | **本机分享**（桌面版默认） | **自己的服务器** |
|---|---|---|
| 准备工作 | 不用 | 先部署一次分享服务器 |
| 链接什么时候能打开 | 你的电脑和 ShibaMark 开着时 | 一直可以，关机也行 |
| 链接地址 | `https://….trycloudflare.com`，每次启动 ShibaMark 会变 | 自己的域名，不会变 |

**本机分享**：点“分享”就行，不用填服务器地址。ShibaMark 在软件里自带分享服务器，并通过免费的 [Cloudflare 快速隧道](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)生成外网链接。电脑上已经装了 `cloudflared` 就直接用；没有的话，第一次会从 Cloudflare 官方下载（macOS 约 20 MB，Windows 约 55 MB）并校验 SHA-256，之后不再下载。重启后外网地址变了，所有分享会自动换成新地址，并提醒你把新链接再发一次。快速隧道不保证可用性，同时最多 200 个请求，看稿足够；需要链接长期稳定，请用自己的服务器。

### 自己部署分享服务器

分享服务器同时提供客户看稿的网页和接口；链接过期或停止分享后，文件会被删除。

```bash
npm ci
npm run build          # 构建发给客户的网页
npm run server:start   # http://localhost:8787
```

把它放到 HTTPS 反向代理后面（或用绑定自己域名的 [Cloudflare 命名隧道](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)），再在“分享 → 自己的服务器”里填上这个地址；也可以用仓库变量 `SHIBAMARK_SERVER` 把地址直接打进安装包。

| 环境变量 | 默认值 | 用途 |
|---|---|---|
| `PORT` / `HOST` | `8787` / `0.0.0.0` | 监听端口和地址 |
| `DATA_DIR` | `apps/server/data` | 分享的文件和记录 |
| `SHIBAMARK_SECRET` | 自动生成并存在 `DATA_DIR` | 给客户会话签名 |
| `MAX_UPLOAD_BYTES` | 1 GB | 单个分享文件的上限 |

**访问码怎么保护**（两种服务器相同）： 链接是 128 位随机数；服务器只保存访问码和设计师令牌的哈希；连续输错 5 次锁定 15 分钟，累计 20 次冻结，同一 IP 每分钟最多试 10 次。

## 开发

需要 Node 22.13+；桌面端还需要 Rust。

```bash
npm install
npm run dev            # 网页端 http://localhost:5173
npm run server         # 分享服务器（另开一个终端），开发时 /api 自动转发
npm test               # 单元测试
npm run typecheck      # 类型检查
npm run desktop:dev    # 桌面端开发模式
npm run desktop:build  # 打出本机的安装包
```

桌面端自带的分享服务器（`apps/desktop/src-tauri/src/share_server`）是 `apps/server` 的 Rust 版本，接口完全相同，网页端两边都能用；改一边时记得同步另一边。想在浏览器里试：

```bash
cd apps/desktop/src-tauri
cargo test                                         # 服务器、合并、隧道的测试
cargo run --example share_dev -- 8790 --tunnel     # 在 127.0.0.1:8790 启动，并开一条外网隧道
```

<details>
<summary><b>目录结构</b></summary>

```text
apps/web            界面（React + Vite），浏览器和桌面端共用
apps/desktop        Tauri 2 桌面端：自带分享服务器、Cloudflare 隧道、安装界面素材
apps/server         分享服务器（Fastify）：链接、访问码、文件、同步
packages/annotate   标注数据模型、几何计算、同步合并、旧版数据导入
packages/library    本地文件库（IndexedDB）与旧版迁移
packages/viewer     PDF、图片、视频的加载与渲染
packages/ui         设计 tokens
packages/i18n       中英文文案
scripts             生成品牌素材和截图的脚本
```

</details>

<details>
<summary><b>发布新版本</b></summary>

把更新说明写在标签的说明里：它会成为 Release 的说明，也是软件更新弹窗里显示的内容。用 `## 中文` 和 `## English` 分开写，用户只会看到自己语言的那段（`--cleanup=verbatim` 防止 git 把以 `#` 开头的行当注释删掉）。

```bash
git tag -a v0.2.0 --cleanup=verbatim -F release-notes.md
git push origin v0.2.0
```

GitHub Actions 会打出两个安装包、给更新包签名，连同软件检查更新用的 `latest.json` 一起发布到 Releases；`v0.2.0-beta.1` 这类标签会标成预发布。

自动更新需要先做一次设置：在仓库的 Secrets 里添加 `TAURI_SIGNING_PRIVATE_KEY`，内容是更新签名私钥（生成它的那台电脑上的 `~/.tauri/pointking-updater.key`）。没有它安装包照样能打，但已安装的软件收不到这个版本的更新。请备份好这个私钥：丢了的话，已安装的软件无法验证新的更新，所有人都得手动重装。

推送到 `main`、或 PR 改动了应用代码时也会打包，在对应的 Actions 运行页面下载（保留 30 天）。

</details>

<details>
<summary><b>重新生成图标、安装界面和截图</b></summary>

两个脚本都会用本机的 Chrome、Edge 或 Chromium。

```bash
npm run brand         # 软件图标、Windows 安装界面、macOS 安装窗口背景
npm run screenshots   # README 里的中英文截图（需要先启动 dev 和 server）
```

</details>

## 进度

ShibaMark 2.0 仍在重写中，详见[功能清单](docs/p0-parity.md)和[整体方案](docs/pointking-2-proposal.html)。还没做：代码签名、局域网直连、手机端布局、文件版本管理。

旧版 1.x 仍在仓库根目录，说明移到了 [docs/legacy-1.x.md](docs/legacy-1.x.md)。
