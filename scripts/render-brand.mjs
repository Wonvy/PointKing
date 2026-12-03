#!/usr/bin/env node
/**
 * Renders the desktop brand assets from the official crown in
 * assets/shibamark-icon.svg:
 *
 *   apps/desktop/branding/app-icon.png            1024² source for `tauri icon`
 *   apps/desktop/src-tauri/icons/*                every app icon size (via `tauri icon`)
 *   apps/desktop/src-tauri/installer/nsis-*.bmp   Windows installer artwork
 *   apps/desktop/src-tauri/installer/dmg-background.tiff  macOS DMG window (1x + 2x)
 *
 * Usage: npm run brand            (needs a local Chrome, Edge or Chromium)
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./lib/browser.mjs";
import { decodePng, encodeBmp } from "./lib/image.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktop = join(root, "apps/desktop");
const brandingDir = join(desktop, "branding");
const iconsDir = join(desktop, "src-tauri/icons");
const installerDir = join(desktop, "src-tauri/installer");

const source = readFileSync(join(root, "assets/shibamark-icon.svg"), "utf8");
const CROWN_PATH = /<path[^>]*\sd="([^"]+)"/.exec(source)?.[1];
if (!CROWN_PATH) throw new Error("Crown path not found in assets/shibamark-icon.svg");
const CROWN_W = 524.4;
const CROWN_H = 390.24;

/** The crown as inline SVG, `width` px wide, with its brand gradient. */
function crown(width, id = "crown") {
  const height = (width * CROWN_H) / CROWN_W;
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${CROWN_W} ${CROWN_H}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="${id}" x1="87.78" y1="14.04" x2="436.11" y2="362.37" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff700"/><stop offset="1" stop-color="#ff2700"/>
    </linearGradient></defs>
    <path fill="url(#${id})" d="${CROWN_PATH}"/></svg>`;
}

const FONT = `-apple-system, "SF Pro Display", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
const page = (body, css = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:100%;height:100%;font-family:${FONT};-webkit-font-smoothing:antialiased}
    ${css}</style></head><body>${body}</body></html>`;

/* ---------- designs ---------- */

// macOS Big Sur icon grid: 824² rounded square centered in 1024², with room for the shadow.
const APP_ICON = page(
  `<div class="tile"><div class="glow"></div>${crown(560)}</div>`,
  `body{display:grid;place-items:center;background:transparent}
   .tile{position:relative;width:824px;height:824px;border-radius:186px;display:grid;place-items:center;overflow:hidden;
     background:linear-gradient(160deg,#2a2d35 0%,#17191e 55%,#0e0f12 100%);
     box-shadow:0 18px 32px rgba(0,0,0,.28),0 2px 6px rgba(0,0,0,.25),inset 0 2px 0 rgba(255,255,255,.10),inset 0 0 0 2px rgba(255,255,255,.05)}
   .glow{position:absolute;inset:0;background:radial-gradient(60% 50% at 50% 58%,rgba(255,122,0,.30),rgba(255,122,0,0) 70%)}
   svg{position:relative;transform:translateY(14px);filter:drop-shadow(0 10px 18px rgba(255,80,0,.35))}`,
);

// NSIS welcome/finish sidebar (164×314). No words besides the brand: the installer text is localized.
const NSIS_SIDEBAR = page(
  `<div class="side"><div class="dots"></div><div class="glow"></div>
     <div class="mark">${crown(84, "s")}<b>ShibaMark</b></div></div>`,
  `.side{position:relative;width:164px;height:314px;overflow:hidden;
     background:linear-gradient(170deg,#23252c 0%,#141519 60%,#0c0d10 100%)}
   .dots{position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.09) 1px,transparent 1.2px);background-size:12px 12px}
   .glow{position:absolute;left:-40px;right:-40px;top:40px;height:200px;background:radial-gradient(closest-side,rgba(255,110,0,.33),rgba(255,110,0,0))}
   .mark{position:absolute;left:0;right:0;top:92px;display:grid;justify-items:center;gap:14px}
   b{color:#fff;font-size:19px;font-weight:700;letter-spacing:.2px}`,
);

// NSIS page header (150×57), shown on white.
const NSIS_HEADER = page(
  `<div class="head">${crown(34, "h")}<b>ShibaMark</b></div>`,
  `.head{width:150px;height:57px;display:flex;align-items:center;justify-content:center;gap:8px;background:#fff}
   b{color:#14161b;font-size:15px;font-weight:700}`,
);

// macOS DMG window (660×400). Icons sit at (170,190) and (490,190); see tauri.conf.json.
const DMG_BACKGROUND = page(
  `<div class="win"><div class="dots"></div>
     <header>${crown(26, "d")}<b>ShibaMark</b></header>
     <svg class="arrow" width="150" height="40" viewBox="0 0 150 40"><defs>
       <linearGradient id="a" x1="0" y1="0" x2="150" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffb300"/><stop offset="1" stop-color="#ff4a00"/></linearGradient></defs>
       <path d="M6 20 H128" stroke="url(#a)" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 11"/>
       <path d="M124 9 L141 20 L124 31" fill="none" stroke="#ff4a00" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>
     <footer><p>Drag ShibaMark to Applications to install</p><p class="zh">将 ShibaMark 拖到“应用程序”文件夹即可完成安装</p></footer>
   </div>`,
  `.win{position:relative;width:660px;height:400px;overflow:hidden;background:linear-gradient(180deg,#fafbfc 0%,#eef0f3 100%)}
   .dots{position:absolute;inset:0;background-image:radial-gradient(rgba(20,22,27,.10) 1px,transparent 1.2px);background-size:14px 14px;
     -webkit-mask-image:linear-gradient(180deg,rgba(0,0,0,.8),rgba(0,0,0,.25))}
   header{position:absolute;top:30px;left:0;right:0;display:flex;justify-content:center;align-items:center;gap:8px}
   header b{font-size:17px;font-weight:700;color:#14161b}
   .arrow{position:absolute;left:255px;top:170px}
   footer{position:absolute;left:0;right:0;top:300px;text-align:center;color:#5b616c;font-size:13px;line-height:1.7}
   footer .zh{font-family:"PingFang SC","Microsoft YaHei",${FONT}}`,
);

/* ---------- render ---------- */

async function render(browser, html, { width, height, scale = 1, transparent = false }) {
  const tab = await browser.newPage({ width, height, scale, transparent });
  await tab.setContent(html);
  const png = await tab.screenshot();
  await tab.close();
  return png;
}

mkdirSync(brandingDir, { recursive: true });
mkdirSync(installerDir, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "pk-brand-"));
const browser = await launch();
try {
  // App icon → every platform size via the Tauri CLI.
  const iconPng = join(brandingDir, "app-icon.png");
  writeFileSync(iconPng, await render(browser, APP_ICON, { width: 1024, height: 1024, transparent: true }));
  const generated = join(scratch, "icons");
  execFileSync("npx", ["--no-install", "tauri", "icon", iconPng, "--output", generated], {
    cwd: desktop,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  for (const name of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.icns", "icon.ico"]) {
    copyFileSync(join(generated, name), join(iconsDir, name));
  }

  // Windows installer bitmaps.
  for (const [name, html, width, height] of [
    ["nsis-sidebar", NSIS_SIDEBAR, 164, 314],
    ["nsis-header", NSIS_HEADER, 150, 57],
  ]) {
    const png = await render(browser, html, { width, height });
    writeFileSync(join(brandingDir, `${name}.png`), png);
    writeFileSync(join(installerDir, `${name}.bmp`), encodeBmp(decodePng(png)));
  }

  // macOS DMG background, 1x + 2x combined so Finder stays sharp on Retina screens.
  const dmg1 = join(brandingDir, "dmg-background.png");
  const dmg2 = join(brandingDir, "dmg-background@2x.png");
  writeFileSync(dmg1, await render(browser, DMG_BACKGROUND, { width: 660, height: 400 }));
  writeFileSync(dmg2, await render(browser, DMG_BACKGROUND, { width: 660, height: 400, scale: 2 }));
  const dmgTiff = join(installerDir, "dmg-background.tiff");
  if (process.platform === "darwin") {
    execFileSync("tiffutil", ["-cathidpicheck", dmg1, dmg2, "-out", dmgTiff], { stdio: "ignore" });
  } else {
    try {
      execFileSync(
        "magick",
        ["-respect-parentheses", "(", dmg1, "-units", "PixelsPerInch", "-density", "72", ")", "(", dmg2, "-units", "PixelsPerInch", "-density", "144", ")", "-compress", "LZW", dmgTiff],
        { stdio: "ignore" },
      );
    } catch {
      console.warn("Skipped dmg-background.tiff: requires tiffutil (macOS) or ImageMagick (magick).");
    }
  }
  console.log("Brand assets written to apps/desktop/branding, src-tauri/icons and src-tauri/installer.");
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
