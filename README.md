<div align="center">

<img src="apps/desktop/branding/app-icon.png" width="116" alt="ShibaMark icon">

# ShibaMark

**Mark up designs. Share them with clients. Keep every change on record.**

[![Latest release](https://img.shields.io/github/v/release/Wonvy/ShibaMark?style=flat-square&color=ff5a12&label=release)](https://github.com/Wonvy/ShibaMark/releases/latest) [![Desktop installers](https://img.shields.io/github/actions/workflow/status/Wonvy/ShibaMark/desktop.yml?style=flat-square&label=installers)](https://github.com/Wonvy/ShibaMark/actions/workflows/desktop.yml) ![macOS and Windows](https://img.shields.io/badge/macOS%20%C2%B7%20Windows-14161b?style=flat-square)

**English** · [简体中文](README.zh-CN.md)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/workspace-dark.webp">
  <img src="docs/images/en/workspace.webp" alt="ShibaMark: a poster with five numbered annotations and the annotation list beside it">
</picture>

ShibaMark is a small desktop app for designers. Drop in an image, PDF or video, mark exactly what should change, and send your client a link with a 6-digit code. They review in any browser — no account, nothing to install — and every note syncs both ways.

<table>
<tr>
<td width="33%" valign="top"><b>✏️ Annotate</b><br>Click a spot or drag a box. Each note is a <i>suggestion</i>, a text <i>edit</i> (old → new) or a <i>delete</i>.</td>
<td width="33%" valign="top"><b>🔗 Share</b><br>A private link plus a 6-digit code. Your client adds notes too; both sides stay in sync.</td>
<td width="33%" valign="top"><b>🗂️ Record</b><br>Every note keeps who wrote it and when, per page or per video frame.</td>
</tr>
</table>

## Download

| | Installer | Requires |
|---|---|---|
| **macOS** | `ShibaMark_<version>_universal.dmg` | macOS 12+, Apple Silicon or Intel |
| **Windows** | `ShibaMark_<version>_x64-setup.exe` | Windows 10 or 11 (64-bit) |

**[→ Get the latest release](https://github.com/Wonvy/ShibaMark/releases/latest)**

Clients don't need either: they open your share link in a browser. The installers follow your system language (English or Chinese), and so does the app.

**Updates:** ShibaMark checks for a new version when it starts (or via **Help → Check for updates**), shows what's new, and installs only when you click **Update now**. Updates are signed, and the app refuses anything that doesn't match its built-in key or would downgrade it. The version you're running is shown next to the logo.

<details>
<summary><b>First launch shows a security warning?</b></summary>
<br>

The installers are not code-signed yet, so the system asks once:

- **macOS** — open ShibaMark, then go to *System Settings → Privacy & Security* and click **Open Anyway**.
- **Windows** — when SmartScreen appears, click **More info → Run anyway**.

</details>

## A closer look

### Notes that say exactly what to change

Pick a kind, write the note, press Enter. Text edits show the old and new wording side by side, so nobody has to guess.

<img src="docs/images/en/editor.webp" alt="The note editor showing a text edit from $5.80 to $5.50">

### Frame-accurate video review

Pause anywhere and mark the frame — or comment on the whole shot. Notes sit on the timeline above the audio waveform; click one to jump straight to it.

<img src="docs/images/en/video.webp" alt="A video with a note pinned at 00:03.4 and markers on the waveform timeline">

### Share with a link and a 6-digit code

Choose how long the link lasts, copy one ready-made message, and send it. You can change the code at any time (everyone who already opened the link has to enter the new one), see who opened it, or stop sharing.

<img src="docs/images/en/share.webp" alt="The share dialog with the link, the 6-digit access code and expiry options">

### Your client reviews in the browser

They enter the code and their name, then see the design with all notes — and add their own. Each card shows who wrote it.

<p align="center">
  <img src="docs/images/en/client-gate.webp" width="49%" alt="The client's access-code page">
  <img src="docs/images/en/client-review.webp" width="49%" alt="The client's review page with synced notes">
</p>

### A quick tour for first-timers

The first time someone opens a design, a six-step walkthrough shows where everything is. **Help** (or <kbd>?</kbd>) brings it back.

<img src="docs/images/en/onboarding.webp" alt="Step 2 of the walkthrough pointing at the Annotate tool">

## Keyboard shortcuts

| Keys | Action |
|---|---|
| <kbd>T</kbd> / <kbd>V</kbd> | Annotate / View |
| Click · Drag | Pin a point · Box an area |
| <kbd>Enter</kbd> / <kbd>Esc</kbd> | Submit / cancel a note |
| <kbd>Delete</kbd> · <kbd>⌘</kbd> <kbd>Z</kbd> | Remove the selected note · Undo |
| <kbd>⌘</kbd> + scroll · <kbd>Space</kbd> + drag | Zoom · Pan |
| <kbd>Z</kbd> · <kbd>1</kbd>–<kbd>4</kbd> | Magnifier · Its zoom level |
| <kbd>Space</kbd> | Play / pause (video) |
| <kbd>⌘</kbd> <kbd>V</kbd> | Paste a screenshot as a new page |
| <kbd>?</kbd> | Help |

Use <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd> on Windows.

## Two ways to share

| | **From this computer** (desktop app, default) | **Your own server** |
|---|---|---|
| Setup | None | Deploy the share server once |
| Link works | While your computer and ShibaMark are on | Always, even with your computer off |
| Link address | `https://….trycloudflare.com`, new each time ShibaMark starts | Your own domain, never changes |

**From this computer** — click **Share** and you're done. ShibaMark runs the share server inside the app and opens a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) to it. If `cloudflared` is already installed it is used as is; otherwise ShibaMark downloads Cloudflare's official build once (about 20 MB on macOS, 55 MB on Windows) and checks its SHA-256. When the address changes after a restart, every shared file switches to the new one and ShibaMark reminds you to resend the link. Quick tunnels have no uptime guarantee and allow 200 requests at a time, which is plenty for a review — for links that must stay up, use your own server.

### Host your own share server

The share server serves both the review page and the API, and deletes shared files when a link expires or you stop sharing.

```bash
npm ci
npm run build          # builds the web app the server hands to clients
npm run server:start   # http://localhost:8787
```

Put it behind HTTPS (a reverse proxy, or a [named Cloudflare tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) on your own domain) and enter that address under **Share → Your own server** — or bake it into the installers with the `SHIBAMARK_SERVER` repository variable.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Where the server listens |
| `DATA_DIR` | `apps/server/data` | Shared files and records |
| `SHIBAMARK_SECRET` | generated in `DATA_DIR` | Signs client sessions |
| `MAX_UPLOAD_BYTES` | 1 GB | Largest file you can share |

**How the code is protected** (both servers): links are 128-bit random; the server stores only hashes of the code and of your owner token; 5 wrong codes in a row lock the link for 15 minutes, 20 freeze it, and each IP gets at most 10 tries a minute.

## Development

Requires Node 22.13+; the desktop app also needs Rust.

```bash
npm install
npm run dev            # web app at http://localhost:5173
npm run server         # share server (second terminal); /api is proxied in dev
npm test               # unit tests
npm run typecheck
npm run desktop:dev    # desktop app in dev mode
npm run desktop:build  # build the installer for this machine
```

The desktop app's built-in share server (`apps/desktop/src-tauri/src/share_server`) is a Rust port of `apps/server` with the same API, so the web app talks to either one; keep them in step. To try it from a browser:

```bash
cd apps/desktop/src-tauri
cargo test                                         # server, merge and tunnel tests
cargo run --example share_dev -- 8790 --tunnel     # serve on 127.0.0.1:8790 plus a public tunnel
```

<details>
<summary><b>Project layout</b></summary>

```text
apps/web            The app UI (React + Vite), shared by browser and desktop
apps/desktop        Tauri 2 desktop app: built-in share server, Cloudflare tunnel, installer artwork
apps/server         Share server (Fastify): links, access codes, files, sync
packages/annotate   Annotation model, geometry, sync merge, 1.x import
packages/library    Local file library (IndexedDB) and 1.x migration
packages/viewer     PDF, image and video loading and rendering
packages/ui         Design tokens
packages/i18n       English and Chinese text
scripts             Brand-asset and screenshot generators
```

</details>

<details>
<summary><b>Releasing</b></summary>

Write the release notes as the tag message: they become the release description and what the app's update dialog shows. Use `## 中文` and `## English` sections to show each user their own language (`--cleanup=verbatim` stops git from dropping those `#` lines as comments).

```bash
git tag -a v0.2.0 --cleanup=verbatim -F release-notes.md
git push origin v0.2.0
```

GitHub Actions builds both installers, signs the update packages and publishes everything, plus the `latest.json` manifest installed apps check, as a release. Tags such as `v0.2.0-beta.1` become pre-releases.

One-time setup for in-app updates: add a repository secret `TAURI_SIGNING_PRIVATE_KEY` containing the updater private key (`~/.tauri/pointking-updater.key` on the machine that created it). Without it the installers still build, but installed apps won't be offered the release. Keep a backup of the key: if it's lost, installed copies can't verify new updates and everyone has to reinstall by hand.

Pushes to `main` (and pull requests that touch the app) also build both installers, available from the workflow run for 30 days.

</details>

<details>
<summary><b>Regenerating artwork and screenshots</b></summary>

Both scripts use a local Chrome, Edge or Chromium.

```bash
npm run brand         # app icon, Windows installer art, macOS DMG background
npm run screenshots   # the README images, in English and Chinese (needs dev + server running)
```

</details>

## Status

ShibaMark 2.0 is a rewrite in progress — see the [feature checklist](docs/p0-parity.md) and the [plan](docs/pointking-2-proposal.html). Not done yet: code signing, LAN direct connection, a phone layout and file versions.

The original 1.x app still lives at the repository root; its docs moved to [docs/legacy-1.x.md](docs/legacy-1.x.md).
