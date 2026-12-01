/**
 * Tiny headless-Chromium driver over the DevTools protocol, used to render
 * brand assets and README screenshots. Needs Node 22+ (global WebSocket) and
 * a local Chrome, Edge or Chromium (or CHROME_PATH).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

export function findBrowser() {
  const found = CANDIDATES.find((path) => existsSync(path));
  if (!found) throw new Error("No Chrome/Edge/Chromium found. Set CHROME_PATH.");
  return found;
}

export async function launch({ args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "pk-render-"));
  const child = spawn(
    findBrowser(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--font-render-hinting=none",
      ...args,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await delay(100);
  const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(`${waiter.method}: ${message.error.message}`));
      else waiter?.resolve(message.result);
    } else {
      for (const listener of listeners) listener(message);
    }
  });

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject, method });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  const waitFor = (sessionId, method, timeout = 30000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(listener);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeout);
      const listener = (message) => {
        if (message.sessionId === sessionId && message.method === method) {
          clearTimeout(timer);
          listeners.delete(listener);
          resolve(message.params);
        }
      };
      listeners.add(listener);
    });

  async function newPage({ width, height, scale = 1, transparent = false, colorScheme = "light", language } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    await call("Page.enable");
    await call("Runtime.enable");
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: colorScheme }] });
    if (language) await call("Emulation.setLocaleOverride", { locale: language });
    if (transparent) await call("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });

    const page = {
      call,
      async goto(url) {
        const loaded = waitFor(sessionId, "Page.loadEventFired");
        await call("Page.navigate", { url });
        await loaded;
      },
      async setContent(html) {
        const { frameTree } = await call("Page.getFrameTree");
        const loaded = waitFor(sessionId, "Page.loadEventFired");
        await call("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
        await loaded.catch(() => {});
        await page.eval("document.fonts.ready.then(() => true)");
      },
      async eval(expression) {
        const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) {
          throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        }
        return result.result.value;
      },
      /** Waits until `expression` is truthy in the page. */
      async until(expression, timeout = 15000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          if (await page.eval(`Boolean(${expression})`).catch(() => false)) return;
          await delay(100);
        }
        throw new Error(`Timed out waiting for: ${expression}`);
      },
      async screenshot(clip, { format = "png", quality } = {}) {
        const { data } = await call("Page.captureScreenshot", {
          format,
          ...(quality ? { quality } : {}),
          captureBeyondViewport: false,
          ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
        });
        return Buffer.from(data, "base64");
      },
      async pdf(options = {}) {
        const { data } = await call("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, ...options });
        return Buffer.from(data, "base64");
      },
      /** Types text into the focused element, as if from the keyboard. */
      type: (text) => call("Input.insertText", { text }),
      press: async (key, code = key, keyCode = 13) => {
        await call("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, text: key === "Enter" ? "\r" : undefined });
        await call("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
      },
      close: () => send("Target.closeTarget", { targetId }),
    };
    return page;
  }

  async function close() {
    await send("Browser.close").catch(() => {});
    socket.close();
    child.kill();
    await delay(200);
    rmSync(profile, { recursive: true, force: true });
  }

  return { newPage, close };
}
