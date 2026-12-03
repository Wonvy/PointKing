/**
 * Starts the share server.
 *
 *   PORT=8787 HOST=0.0.0.0 DATA_DIR=./data WEB_DIR=../web/dist npm start -w @shibamark/server
 *
 * SHIBAMARK_SECRET (or legacy POINTKING_SECRET) signs access cookies; when it is
 * not set a random one is created in DATA_DIR/secret and reused across restarts.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app";
import { newId } from "./security";

const here = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";
const dataDir = resolve(process.env.DATA_DIR || join(here, "../data"));
const webDir = resolve(process.env.WEB_DIR || join(here, "../../web/dist"));

async function loadSecret(): Promise<string> {
  const configured = process.env.SHIBAMARK_SECRET || process.env.POINTKING_SECRET;
  if (configured) return configured;
  const path = join(dataDir, "secret");
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    const secret = newId(32);
    await mkdir(dataDir, { recursive: true });
    await writeFile(path, secret, { mode: 0o600 });
    return secret;
  }
}

const { app, removeExpired } = await buildApp({
  dataDir,
  webDir,
  secret: await loadSecret(),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 1024 * 1024 * 1024),
});

await removeExpired();
setInterval(() => void removeExpired(), 10 * 60 * 1000).unref();

await app.listen({ port, host });
console.log(`ShibaMark share server on http://${host}:${port} (data: ${dataDir})`);
