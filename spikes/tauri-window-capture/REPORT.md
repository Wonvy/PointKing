# Tauri 2 最小桌面端验证报告

日期：2026-11-30
环境：Apple M4，macOS 26.6.1，Rust 1.99.1，Tauri 2.13.0（wry 0.58.2），tauri-cli 2.13.0，Node 24

## 结论：可以用 Tauri 2（Go）

产品范围收窄后，桌面端只需要做批注、分享（链接 + 6 位访问码，双方在线时同步视角）和修改记录。**不再需要原生窗口采集**，所以 Tauri 唯一的技术风险没有了。

实测结果：
- 安装包 2.1 MB，是 Electron 常见体积（80–150 MB）的几十分之一。
- 再次启动约 0.3 秒就能显示界面。
- 现有 PointKing 界面（含 PDF.js）直接在 Tauri 里正常运行。

建议采用 Tauri 2 作为桌面端外壳。

## 测了什么

一个最小的 Tauri 2 应用：

- 只有 bin crate，没有 lib。依赖只有 tauri、axum、tokio、serde，已去掉 libwebrtc 和 screencapturekit。
- 主窗口直接显示现有的 PointKing 界面（仓库根目录 `index.html`、`script.js`、`styles.css`、`assets/`、`vendor/` 的副本）。界面会自动打开一份示例 PDF，用来确认 PDF.js 能工作。
- Rust 里跑 axum 本地服务 `127.0.0.1:8790`：
  - `GET /` 返回一个静态页。
  - `GET /api/ping` 返回运行状态。
  - `GET /api/drops` 返回拖入过的文件路径。
- 监听 Tauri 原生拖入事件，把文件真实路径转发给页面。
- release 配置：`strip = true`、`lto = true`、`codegen-units = 1`、`opt-level = "s"`、`panic = "abort"`。

## 数据

### 体积

| 项目 | 实测 | Electron 常见范围 |
|---|---|---|
| `.dmg` 安装包 | **2.12 MB**（2,221,584 字节） | 80–150 MB |
| `.app` 安装后占用 | **3.9 MB**（4,032 KB） | 200 MB 以上 |
| 主程序二进制 | **3.84 MB**（4,031,616 字节），已内嵌整套 PointKing 界面和 PDF.js | — |

Electron 一列是常见范围，没有在本机实测。

### 启动速度

按“像双击一样用 `open -n` 启动”计时，每轮启动、等 10 秒、退出，共 5 轮。

| 指标 | 构建后第一次启动 | 之后的启动（5 轮中位数） |
|---|---|---|
| 启动 → 本地服务 `/api/ping` 可用 | 246 ms | **74 ms** |
| 进程启动 → 界面脚本开始运行 | 684 ms | **251 ms** |
| 启动 → 界面可用（外部观察） | 945 ms | **338 ms** |

“第一次启动”是刚构建完、系统缓存里还没有这个程序时测的，最接近用户安装后第一次打开的情况。关机重启后的真正冷启动没有测。

### 内存

启动 10 秒后读取，取 5 轮中位数。“占用”是 macOS 的 phys_footprint，也就是“活动监视器”里显示的内存。

| 状态 | 主进程 | WebKit 辅助进程（3 个） | 合计 |
|---|---|---|---|
| 界面已加载，未打开文件 | 27 MB | 65 MB | **约 92 MB** |
| 打开一页 PDF 后 | 29 MB | 103 MB | **约 132 MB** |

RSS 会把系统共享库重复计入，读数偏高：主进程约 102 MB，WebKit 辅助进程约 128–179 MB。界面跑在系统自带的 WebKit 里，渲染、网络、GPU 三个辅助进程由系统按需启动。

Electron 应用空闲时通常要 150–300 MB，这也是常见范围，没有在本机实测。

### 构建时间

| 场景 | 时间 |
|---|---|
| 干净 release 构建（`cargo clean` 后，含打 `.app` 和 `.dmg`） | **72.6 秒**，其中编译 54.1 秒 |
| 改一点代码后再打 release 包 | 编译 35.9 秒 |

所有依赖事先已下载好，时间里不含下载。改一点代码也要 36 秒，是因为开了完整 LTO；日常开发用 `tauri dev`，release 只在出包时打。

### 功能检查

| 检查项 | 结果 |
|---|---|
| 现有 PointKing 界面在 WKWebView 里运行 | 通过：品牌名正常显示，渲染出 20 个 Lucide 图标 |
| PDF.js（含 module worker）渲染 PDF | 通过：页面加载后 201 ms 画出示例 PDF |
| axum 本地服务：`/`、`/api/ping` | 通过 |
| 原生拖入文件 → Rust 拿到路径 → 页面显示 | 代码已接好，编译通过，**还没有手动拖过**：需要有人把文件拖到窗口上，看顶部状态栏和 `/api/drops` 有没有显示路径 |

## 注意事项

1. **原生窗口采集已经不需要。** 产品去掉了窗口直播、语音和对话，桌面端不再依赖 ScreenCaptureKit、libwebrtc，也不需要录屏权限。早先带 libwebrtc 的构建目录有 5 GB，现在整个依赖树很小。
2. **拖入文件要走原生通道。** Tauri 默认接管文件拖入，WebView 里网页自己的 HTML5 拖放事件收不到文件。桌面版应把 Rust 收到的真实路径交给导入流程。拿到真实路径还有一个好处：可以监听这个文件，设计师从设计软件重新导出时，自动提示上传为新版本。
3. **Windows 没有在本机验证。** Windows 上 Tauri 用系统的 WebView2（Chromium 内核），Windows 10/11 通常已经预装。需要在 Windows 机器上用同一份代码打包，确认体积和启动速度。
4. **没测的部分：** MP4 视频和音频波形、IndexedDB 和 localStorage 的持久化、6 位访问码的外网中继。前两项是 WebKit 的标准能力，风险低；中继属于服务端，跟桌面壳选什么无关。
5. **正式发布需要签名。** 这次是本机构建，只有 ad-hoc 签名。正式发布 macOS 需要 Developer ID 签名和公证，Windows 需要代码签名证书。换成 Electron 这一步也一样少不了。

## 复现

```bash
cd spikes/tauri-window-capture
npm install
(cd src-tauri && cargo clean)
CI=true npx tauri build
python3 -I scripts/measure.py 5
```
