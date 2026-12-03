#!/usr/bin/env node
/**
 * Captures the README screenshots (docs/images/en/*.webp, docs/images/zh/*.webp)
 * by driving the real app in a headless browser with generated sample content.
 *
 * Start the app first, in two terminals:
 *   npm run dev       (web, http://localhost:5173)
 *   npm run server    (share server)
 * then:
 *   npm run screenshots             # both languages
 *   PK_WEB=http://localhost:5181 npm run screenshots -- en
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { launch } from "./lib/browser.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.PK_WEB ?? "http://localhost:5173").replace(/\/?$/, "/");
const VIEW = { width: 1280, height: 800 };
const SCALE = 2;
const languages = process.argv.slice(2).filter((arg) => arg === "en" || arg === "zh");

const COPY = {
  en: {
    designer: "Alex",
    client: "Emma",
    board: "Moodboard",
    poster: {
      file: "Osmanthus Latte poster.png",
      brand: "MUJIAN COFFEE",
      title: "Osmanthus<br>Latte",
      sub: "Autumn limited · Oct 1 – Nov 30",
      price: "$5.80",
      foot: "2nd cup half price · In store only",
    },
    menu: {
      file: "Autumn menu.pdf",
      title: "Autumn Menu",
      items: [
        ["Osmanthus Latte", "$5.80"],
        ["Chestnut Mocha", "$6.20"],
        ["Pear & Ginger Tea", "$4.90"],
        ["Pumpkin Spice Cold Brew", "$5.50"],
      ],
    },
    video: { file: "Store teaser.mp4", title: "Osmanthus Latte", sub: "Autumn limited · in store now" },
    notes: {
      price: { from: "$5.80", to: "$5.50", text: "New price from this week" },
      title: "Make the title a bit bigger so it reads from across the street",
      photo: "Could we swap in the new cup photo here?",
      foot: "Drop the in-store-only line",
      shadow: "Softer shadow under the cup",
      v1: "Hold this shot half a second longer",
      v2: "Logo is too small here",
      v3: "Music fades out too early",
    },
  },
  zh: {
    designer: "王设计",
    client: "林经理",
    board: "灵感板",
    poster: {
      file: "秋季海报_桂花拿铁.png",
      brand: "木间 MUJIAN",
      title: "桂花拿铁",
      sub: "秋日限定 · 10.01 — 11.30",
      price: "¥28",
      foot: "第二杯半价 · 仅限门店",
    },
    menu: {
      file: "秋季菜单.pdf",
      title: "秋季菜单",
      items: [
        ["桂花拿铁", "¥28"],
        ["栗子摩卡", "¥32"],
        ["雪梨姜茶", "¥24"],
        ["南瓜冷萃", "¥30"],
      ],
    },
    video: { file: "门店短视频.mp4", title: "桂花拿铁", sub: "秋日限定 · 门店现已上新" },
    notes: {
      price: { from: "¥28", to: "¥26", text: "本周起调价" },
      title: "标题再大一点，路过也能一眼看到",
      photo: "这里换成新拍的杯子照片？",
      foot: "去掉“仅限门店”这一行",
      shadow: "杯子下面的阴影柔和一点",
      v1: "这个镜头多停半秒",
      v2: "这里的 Logo 太小了",
      v3: "音乐结束得太早",
    },
  },
};

/* ---------------- sample content ---------------- */

const FONT = `-apple-system, "SF Pro Display", "Helvetica Neue", "PingFang SC", "Microsoft YaHei", sans-serif`;

function posterHtml(copy) {
  const flowers = Array.from({ length: 26 }, (_, index) => {
    const x = (index * 397) % 1200;
    const y = 120 + ((index * 613) % 1450);
    const size = 10 + ((index * 7) % 14);
    return `<i style="left:${x}px;top:${y}px;width:${size}px;height:${size}px"></i>`;
  }).join("");
  return `<!doctype html><meta charset="utf-8"><style>
    *{margin:0;box-sizing:border-box}
    body{width:1200px;height:1700px;font-family:${FONT};overflow:hidden}
    .p{position:relative;width:1200px;height:1700px;overflow:hidden;
      background:radial-gradient(120% 70% at 80% 0%,#fff3dc 0%,rgba(255,243,220,0) 60%),linear-gradient(170deg,#f9e7c7 0%,#efb873 45%,#d8763b 100%)}
    i{position:absolute;border-radius:50%;background:#f39a1e;opacity:.55;box-shadow:0 0 0 4px rgba(255,190,90,.35)}
    .brand{position:absolute;left:96px;top:96px;font-size:44px;font-weight:800;letter-spacing:2px;color:#3b2414}
    h1{position:absolute;left:92px;top:190px;font-size:150px;line-height:1.02;font-weight:900;color:#3b2414;letter-spacing:-1px}
    .sub{position:absolute;left:98px;top:${copy.title.includes("<br>") ? 520 : 390}px;font-size:46px;font-weight:600;color:#4a2d18}
    .cup{position:absolute;left:250px;top:700px;width:640px;height:640px;border-radius:50%;background:#fffaf2;
      box-shadow:0 40px 80px rgba(80,30,0,.35),inset 0 -10px 30px rgba(120,60,10,.12)}
    .cup::before{content:"";position:absolute;inset:80px;border-radius:50%;background:radial-gradient(circle at 45% 40%,#c98a4e 0%,#a7612f 55%,#8a4a22 100%)}
    .cup::after{content:"";position:absolute;left:250px;top:210px;width:140px;height:200px;border-radius:70px 70px 70px 70px/90px 90px 50px 50px;
      background:radial-gradient(circle at 50% 30%,#fff5e6,#f3d9b5);opacity:.92;transform:rotate(-14deg)}
    .handle{position:absolute;left:860px;top:930px;width:150px;height:110px;border:34px solid #fffaf2;border-left:none;border-radius:0 70px 70px 0;
      box-shadow:18px 20px 40px rgba(80,30,0,.25)}
    .price{position:absolute;right:90px;top:620px;width:250px;height:250px;border-radius:50%;background:#3b2414;color:#fff3dc;
      display:grid;place-items:center;font-size:${copy.price.length > 4 ? 64 : 76}px;font-weight:800;box-shadow:0 20px 40px rgba(60,20,0,.35)}
    .foot{position:absolute;left:0;right:0;bottom:90px;text-align:center;font-size:40px;font-weight:700;color:#fff8ee;letter-spacing:1px}
  </style><div class="p">${flowers}
    <div class="brand" data-mark="brand">${copy.brand}</div>
    <h1 data-mark="title">${copy.title}</h1>
    <div class="sub" data-mark="sub">${copy.sub}</div>
    <div class="cup" data-mark="cup"></div><div class="handle"></div>
    <div class="price" data-mark="price">${copy.price}</div>
    <div class="foot" data-mark="foot">${copy.foot}</div>
  </div>`;
}

function menuHtml(copy) {
  const page = (items, n) => `<section><h1>${copy.title}</h1><ul>${items
    .map(([name, price]) => `<li><span>${name}</span><b>${price}</b></li>`)
    .join("")}</ul><footer>MUJIAN · ${n}/2</footer></section>`;
  return `<!doctype html><meta charset="utf-8"><style>
    @page{size:148mm 210mm;margin:0}
    *{margin:0;box-sizing:border-box}
    body{font-family:${FONT};color:#3b2414}
    section{width:148mm;height:210mm;padding:22mm 16mm;background:linear-gradient(180deg,#fbf1e1,#f1c995);page-break-after:always;position:relative}
    h1{font-size:30pt;font-weight:900;margin-bottom:12mm}
    ul{list-style:none;padding:0;display:grid;gap:7mm}
    li{display:flex;justify-content:space-between;font-size:14pt;border-bottom:1px dashed rgba(59,36,20,.35);padding-bottom:3mm}
    footer{position:absolute;left:16mm;bottom:14mm;font-size:9pt;opacity:.7}
  </style>${page(copy.items, 1)}${page([...copy.items].reverse(), 2)}`;
}

/** Runs in the app page: records a short promo clip with music, returns a File. */
const RECORD_VIDEO = `async ({ file, title, sub, seconds }) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
  const ctx = canvas.getContext("2d");
  const audio = new AudioContext();
  await audio.resume();
  const destination = audio.createMediaStreamDestination();
  const start = audio.currentTime + 0.1;
  const scale = [392, 440, 494, 587, 659, 587, 494, 440];
  for (let beat = 0; beat < seconds * 4 - 3; beat++) {
    const time = start + beat * 0.25;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = beat % 4 === 0 ? "triangle" : "sine";
    osc.frequency.value = scale[(beat * 3) % scale.length] / (beat % 8 < 4 ? 1 : 2);
    const peak = (beat % 4 === 0 ? 0.55 : 0.25) * (0.6 + 0.4 * Math.sin(beat / 3));
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.02, peak), time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
    osc.connect(gain).connect(destination);
    osc.start(time);
    osc.stop(time + 0.25);
  }
  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...destination.stream.getAudioTracks()]);
  const type = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3000000 });
  const chunks = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const done = new Promise((resolve) => (recorder.onstop = resolve));
  const font = '-apple-system, "Helvetica Neue", "PingFang SC", sans-serif';
  const began = performance.now();
  const draw = () => {
    const t = (performance.now() - began) / 1000;
    const g = ctx.createLinearGradient(0, 0, 1280, 720);
    g.addColorStop(0, "#f9e7c7"); g.addColorStop(0.5, "#efb873"); g.addColorStop(1, "#d8763b");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1280, 720);
    const zoom = 1 + 0.06 * Math.sin(t * 0.9);
    ctx.save(); ctx.translate(880, 380); ctx.scale(zoom, zoom);
    ctx.fillStyle = "rgba(80,30,0,.25)"; ctx.beginPath(); ctx.arc(10, 30, 230, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fffaf2"; ctx.beginPath(); ctx.arc(0, 0, 230, 0, Math.PI * 2); ctx.fill();
    const coffee = ctx.createRadialGradient(-30, -30, 10, 0, 0, 175);
    coffee.addColorStop(0, "#c98a4e"); coffee.addColorStop(1, "#8a4a22");
    ctx.fillStyle = coffee; ctx.beginPath(); ctx.arc(0, 0, 175, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(t * 0.6); ctx.fillStyle = "rgba(255,245,230,.9)";
    ctx.beginPath(); ctx.ellipse(0, -20, 50, 75, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const reveal = Math.min(1, Math.max(0, (t - 0.4) / 0.8));
    ctx.globalAlpha = reveal; ctx.fillStyle = "#3b2414";
    ctx.font = "800 92px " + font; ctx.fillText(title, 90 - (1 - reveal) * 40, 320);
    ctx.font = "600 38px " + font; ctx.fillText(sub, 94, 390);
    ctx.globalAlpha = Math.min(1, Math.max(0, (t - 3) / 0.6));
    ctx.font = "800 34px " + font; ctx.fillText("MUJIAN", 94, 610);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(59,36,20,.25)"; ctx.fillRect(94, 650, 400, 6);
    ctx.fillStyle = "#3b2414"; ctx.fillRect(94, 650, 400 * Math.min(1, t / seconds), 6);
  };
  draw();
  recorder.start(250);
  const timer = setInterval(draw, 1000 / 30);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  clearInterval(timer);
  recorder.stop();
  await done;
  await audio.close();
  const blob = new Blob(chunks, { type: type.split(";")[0] });
  const name = type.startsWith("video/webm") ? file.replace(/\\.mp4$/, ".webm") : file;
  return new File([blob], name, { type: blob.type, lastModified: Date.now() });
}`;

/* ---------------- framing ---------------- */

function frameHtml(png, { kind, dark, address }) {
  const bar = dark ? "#26282d" : "#ececee";
  const ink = dark ? "#c9ccd3" : "#4b4f58";
  const chrome =
    kind === "browser"
      ? `<div class="bar"><span class="dots"><i></i><i></i><i></i></span><div class="url">🔒 ${address}</div><span class="dots ghost"><i></i><i></i><i></i></span></div>`
      : `<div class="bar"><span class="dots"><i></i><i></i><i></i></span><b>ShibaMark</b><span class="dots ghost"><i></i><i></i><i></i></span></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
    *{margin:0;box-sizing:border-box}
    body{padding:36px 44px 56px;background:transparent;font-family:${FONT}}
    .win{width:${VIEW.width}px;border-radius:12px;overflow:hidden;background:${bar};
      box-shadow:0 0 0 1px ${dark ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.12)"},0 24px 60px rgba(15,20,30,.28),0 6px 16px rgba(15,20,30,.12)}
    .bar{height:40px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;border-bottom:1px solid ${dark ? "#16171a" : "#d9dade"}}
    .dots{display:flex;gap:8px;width:70px}.dots i{width:12px;height:12px;border-radius:50%;background:#ff5f57}
    .dots i:nth-child(2){background:#febc2e}.dots i:nth-child(3){background:#28c840}.ghost{visibility:hidden}
    b{font-size:13px;font-weight:600;color:${ink}}
    .url{flex:1;max-width:560px;height:26px;border-radius:7px;background:${dark ? "#1b1c20" : "#fff"};color:${ink};font-size:12.5px;
      display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid ${dark ? "#333" : "#dcdde2"}}
    img{display:block;width:${VIEW.width}px;height:${VIEW.height}px}
  </style><div class="win">${chrome}<img src="data:image/png;base64,${png.toString("base64")}"></div>`;
}

async function framed(browser, png, options) {
  const width = VIEW.width + 88;
  const height = VIEW.height + 40 + 92;
  const tab = await browser.newPage({ width, height, scale: SCALE, transparent: true });
  await tab.setContent(frameHtml(png, options));
  await tab.eval("Promise.all([...document.images].map((img) => img.decode()))");
  const out = await tab.screenshot(undefined, { format: "webp", quality: 88 });
  await tab.close();
  return out;
}

/* ---------------- capture ---------------- */

const now = Date.now();
const minutesAgo = (minutes) => now - minutes * 60000;

function note(id, pageId, shape, extra) {
  const at = extra.at ?? now;
  return {
    id,
    pageId,
    shape,
    kind: extra.kind ?? "suggest",
    text: extra.text ?? "",
    images: [],
    status: "open",
    replies: [],
    createdAt: at,
    updatedAt: at,
    ...(extra.edit ? { edit: extra.edit } : {}),
    ...(extra.author ? { author: extra.author } : {}),
    ...(extra.videoTime !== undefined ? { videoTime: extra.videoTime } : {}),
  };
}

/** A rect (page percentages) around a measured poster element, with some breathing room. */
const around = (box, pad = 1.2) => ({
  type: "rect",
  x: +(box.x - pad).toFixed(2),
  y: +(box.y - pad).toFixed(2),
  width: +(box.width + pad * 2).toFixed(2),
  height: +(box.height + pad * 2).toFixed(2),
});

async function capture(language) {
  const copy = COPY[language];
  const outDir = join(root, "docs/images", language);
  mkdirSync(outDir, { recursive: true });
  const browser = await launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const save = async (name, png, options) => {
    writeFileSync(join(outDir, `${name}.webp`), await framed(browser, png, options));
    console.log(`  ${language}/${name}.webp`);
  };

  try {
    // Sample files.
    const posterTab = await browser.newPage({ width: 1200, height: 1700 });
    await posterTab.setContent(posterHtml(copy.poster));
    const boxes = await posterTab.eval(`Object.fromEntries([...document.querySelectorAll("[data-mark]")].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.dataset.mark, { x: r.x / 12, y: r.y / 17, width: r.width / 12, height: r.height / 17 }];
    }))`);
    const posterPng = (await posterTab.screenshot()).toString("base64");
    await posterTab.setContent(menuHtml(copy.menu));
    const menuPdf = (await posterTab.pdf()).toString("base64");
    await posterTab.close();

    // Designer.
    const app = await browser.newPage({ ...VIEW, scale: SCALE, language: language === "zh" ? "zh-CN" : "en-US" });
    await app.call("Page.bringToFront");
    await app.goto(BASE);
    await app.eval(`(() => {
      localStorage.clear();
      localStorage.setItem("pointking2.language", ${JSON.stringify(language)});
      localStorage.setItem("pointking2.theme", "light");
      localStorage.setItem("pointking2.onboardedAt", String(Date.now()));
      localStorage.setItem("pointking2.designerName", ${JSON.stringify(copy.designer)});
      localStorage.setItem("pointking2.clientName", ${JSON.stringify(copy.client)});
      return true;
    })()`);
    await app.goto(BASE);
    await app.until("window.__pointkingDev");
    await app.eval(`(window.__pk = window.__pointkingDev, true)`);
    const fileFrom = (base64, name, type) =>
      `new File([Uint8Array.from(atob(${JSON.stringify(base64)}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
    const state = (expression) => app.eval(`(() => { const s = window.__pk.store.useApp.getState(); return ${expression}; })()`);
    const openedKey = () => state("s.currentKey");
    const firstPageId = () => state("s.loaded?.pages[0]?.id");
    const saveNotes = (key, notes) =>
      app.eval(`(async () => {
        const notes = ${JSON.stringify(notes)};
        await window.__pk.actions.getLibrary().saveAnnotations(${JSON.stringify(key)}, notes);
        window.__pk.store.useApp.setState({ annotations: notes });
        return true;
      })()`);

    // Menu PDF and the video first, so the poster ends up on top of the list.
    await app.eval(`window.__pk.actions.openFiles([${fileFrom(menuPdf, copy.menu.file, "application/pdf")}]).then(() => true)`);
    const video = copy.video;
    await app.eval(`(async () => {
      const record = ${RECORD_VIDEO};
      const file = await record(${JSON.stringify({ file: video.file, title: video.title, sub: video.sub, seconds: 6 })});
      await window.__pk.actions.openFiles([file]);
      return true;
    })()`);
    await app.until(`window.__pk.store.useApp.getState().loaded?.pages[0]?.kind === "video"`, 30000).catch(async (error) => {
      const debug = await state(`({ key: s.currentKey, loading: s.loading, toast: s.toast, kinds: s.loaded?.pages.map((p) => p.kind), docs: s.documents.map((d) => d.name + " " + d.type + " " + d.size) })`);
      throw new Error(`${error.message}\n${JSON.stringify(debug)}`);
    });
    const videoKey = await openedKey();
    const videoPage = await firstPageId();
    const ids = { v1: "v-hold", v2: "v-logo", v3: "v-music" };
    await saveNotes(videoKey, [
      note(ids.v1, videoPage, { type: "rect", x: 5, y: 33, width: 50, height: 25 }, { text: copy.notes.v1, videoTime: 1.4, author: copy.client, at: minutesAgo(50) }),
      note(ids.v2, videoPage, { type: "point", x: 11, y: 83 }, { text: copy.notes.v2, videoTime: 3.4, author: copy.client, at: minutesAgo(48) }),
      note(ids.v3, videoPage, { type: "rect", x: 0, y: 0, width: 100, height: 100 }, { text: copy.notes.v3, videoTime: 5.2, author: copy.designer, at: minutesAgo(45) }),
    ]);

    await app.eval(`window.__pk.actions.createBoard().then(() => true)`);
    await app.eval(`window.__pk.actions.renameDocument(window.__pk.store.useApp.getState().currentKey, ${JSON.stringify(copy.board)}).then(() => true)`);

    await app.eval(`window.__pk.actions.openFiles([${fileFrom(posterPng, copy.poster.file, "image/png")}]).then(() => true)`);
    await app.until(`window.__pk.store.useApp.getState().loaded?.pages[0]?.kind === "image"`);
    const posterKey = await openedKey();
    const posterPage = await firstPageId();
    const n = copy.notes;
    const posterNotes = [
      note("p-price", posterPage, around(boxes.price, 1), { kind: "edit", edit: { from: n.price.from, to: n.price.to }, text: n.price.text, author: copy.client, at: minutesAgo(95) }),
      note("p-title", posterPage, { type: "point", x: +(boxes.title.x + boxes.title.width * 0.82).toFixed(2), y: +(boxes.title.y + 3).toFixed(2) }, { text: n.title, author: copy.client, at: minutesAgo(90) }),
      note("p-photo", posterPage, around(boxes.cup, 0.5), { text: n.photo, author: copy.designer, at: minutesAgo(70) }),
      note("p-foot", posterPage, around(boxes.foot, 0.8), { kind: "delete", text: n.foot, author: copy.client, at: minutesAgo(64) }),
      note("p-shadow", posterPage, { type: "point", x: 30, y: 78 }, { text: n.shadow, author: copy.designer, at: minutesAgo(12) }),
    ];
    await saveNotes(posterKey, posterNotes);
    await app.eval(`(window.__pk.store.requestView("fit"), window.__pk.actions.selectAnnotation("p-title"), true)`);
    await delay(1500);

    console.log(`${language}:`);
    await save("workspace", await app.screenshot(), { kind: "app" });

    // Dark theme.
    await app.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await app.eval(`(window.__pk.store.useApp.setState({ theme: "dark" }), true)`);
    await delay(700);
    await save("workspace-dark", await app.screenshot(), { kind: "app", dark: true });
    await app.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    await app.eval(`(window.__pk.store.useApp.setState({ theme: "light" }), true)`);

    // Editor on the price change.
    await app.eval(`(window.__pk.actions.selectAnnotation(null), window.__pk.actions.openEditor("p-price"), true)`);
    await delay(700);
    await save("editor", await app.screenshot(), { kind: "app" });
    await app.eval(`(window.__pk.actions.cancelEditor(), window.__pk.actions.selectAnnotation(null), true)`);

    // First-run walkthrough.
    await app.eval(`(window.__pk.store.useApp.setState({ tour: { open: true, step: 1 } }), true)`);
    await delay(800);
    await save("onboarding", await app.screenshot(), { kind: "app" });
    await app.eval(`(window.__pk.store.useApp.setState({ tour: { open: false, step: 0 } }), true)`);

    // Video review.
    await app.eval(`window.__pk.actions.openDocument(${JSON.stringify(videoKey)}).then(() => true)`);
    await app.until(`window.__pk.store.useApp.getState().waveform && document.querySelector("video")?.readyState >= 2`);
    await app.eval(`(window.__pk.video.player.pause(), window.__pk.video.player.seek(3.45), window.__pk.store.useApp.setState({ selectedId: ${JSON.stringify(ids.v2)} }), true)`);
    await app.until(`(() => { const v = document.querySelector("video"); return Math.abs(v.currentTime - 3.45) < 0.05 && !v.seeking; })()`);
    await delay(1000);
    await save("video", await app.screenshot(), { kind: "app" });

    // Share the poster.
    await app.eval(`window.__pk.actions.openDocument(${JSON.stringify(posterKey)}).then(() => true)`);
    await app.until(`window.__pk.store.useApp.getState().loaded?.pages[0]?.kind === "image"`);
    const share = await app.eval(`window.__pk.share.createShareForCurrent(${JSON.stringify(BASE)}, 7, ${JSON.stringify(copy.designer)}, () => {})`);
    // Show an example address instead of this machine's dev server (display only; syncing keeps the real one).
    const shown = { ...share, server: "https://pk.example.com/" };
    await app.eval(`(window.__pk.store.requestView("fit"), window.__pk.store.useApp.setState({ currentShare: ${JSON.stringify(shown)}, shareOpen: true }), true)`);
    await app.until(`document.querySelector(".share-dialog")`);
    await delay(900);
    await save("share", await app.screenshot(), { kind: "app" });
    await app.eval(`(window.__pk.store.useApp.setState({ currentShare: ${JSON.stringify(share)}, shareOpen: false }), true)`);

    // The client's side, in a browser.
    const address = `pk.example.com/s/${share.id}`;
    const client = await browser.newPage({ ...VIEW, scale: SCALE, language: language === "zh" ? "zh-CN" : "en-US" });
    await client.call("Page.bringToFront");
    await client.goto(`${BASE}s/${share.id}`);
    await client.until(`document.querySelector("#gate-pin") && document.querySelector(".gate-card h1")?.textContent.trim()`);
    await client.eval(`(document.querySelector("#gate-pin").focus(), true)`);
    await client.type(share.pin.slice(0, 4));
    await delay(400);
    await save("client-gate", await client.screenshot(), { kind: "browser", address });
    await client.type(share.pin.slice(4));
    await client.eval(`(document.querySelector(".gate-submit").click(), true)`);
    await client.until(`document.querySelector(".card")`, 20000);
    await client.until("window.__pointkingDev");
    await client.eval(`(window.__pointkingDev.store.useApp.setState({ hoverId: "p-price" }), true)`);
    await delay(1500);
    await save("client-review", await client.screenshot(), { kind: "browser", address });

    // Leave no share behind on the server.
    await app.eval(`window.__pk.share.stopSharing().then(() => true)`);
  } finally {
    await browser.close();
  }
}

for (const language of languages.length ? languages : ["en", "zh"]) {
  await capture(language);
}
