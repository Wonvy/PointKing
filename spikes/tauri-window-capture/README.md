# Tauri 最小桌面端验证（spike）

这是 PointKing 2.0 桌面端选型的技术验证，不是产品代码。结论和数据见 [REPORT.md](REPORT.md)。

产品范围已经收窄为批注、分享（链接 + 6 位访问码，双方在线时同步视角）和修改记录，不再需要窗口直播、语音和对话。所以这个验证只测一个最小的 Tauri 2 桌面端：

- 主窗口直接显示现有的 PointKing 界面（`src/app/` 是仓库根目录 `index.html`、`script.js`、`styles.css`、`assets/`、`vendor/` 的副本），顶部加了一条验证用的状态栏。
- Rust 里跑一个 axum 本地服务 `127.0.0.1:8790`：`GET /` 返回一个静态页，`GET /api/ping` 返回运行状态，`GET /api/drops` 返回拖入过的文件路径。
- 监听 Tauri 的原生拖入事件，Rust 拿到文件的真实路径后转发给页面显示。

目录名里的 window-capture 是早先的验证目标，已经不再适用。

## 结构

```
src/
  index.html        主窗口外壳：状态栏 + iframe 加载 PointKing 界面
  app/              现有 PointKing 界面的副本
  served.html       axum 提供的静态页
src-tauri/src/
  main.rs           启动计时、拖入事件、page_ready 命令
  server.rs         axum 本地服务
scripts/measure.py  冷启动和空闲内存测量
```

## 运行

```bash
npm install
CI=true npx tauri build
open "src-tauri/target/release/bundle/macos/PointKing Tauri Spike.app"
```

`CI=true` 让打 DMG 时跳过 Finder 的 AppleScript 排版。

测量冷启动和内存（每轮启动 App、等 10 秒、退出，共 5 轮）：

```bash
python3 -I scripts/measure.py 5
```
