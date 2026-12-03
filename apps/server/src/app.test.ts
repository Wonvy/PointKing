import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAnnotation } from "@shibamark/annotate";
import { FREEZE_AFTER, LOCK_AFTER, LOCK_MS, buildApp } from "./app";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "pk-server-"));
  dirs.push(dir);
  const clock = { now: 1_800_000_000_000 };
  const built = await buildApp({ dataDir: dir, secret: "test-secret", now: () => clock.now });
  return { ...built, clock };
}

type App = Awaited<ReturnType<typeof setup>>["app"];

async function createShare(app: App, extra: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: "POST",
    url: "/api/shares",
    payload: {
      title: "秋季海报",
      inviter: "王设计",
      document: { name: "poster.png", type: "image/png", kind: "file", files: [{ key: "main", name: "poster.png", type: "image/png", size: 4 }] },
      annotations: [createAnnotation({ id: "d1", pageId: "1", shape: { type: "point", x: 1, y: 1 }, text: "设计师的说明", now: 1 })],
      ...extra,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; ownerToken: string; pin: string; expiresAt: number | null };
}

const owner = (token: string) => ({ authorization: `Bearer ${token}` });
const wrongPin = (pin: string) => (pin === "000000" ? "000001" : "000000");

async function unlock(app: App, id: string, pin: string, ip = "10.0.0.1") {
  return app.inject({ method: "POST", url: `/api/shares/${id}/unlock`, payload: { pin, name: "林经理" }, remoteAddress: ip });
}

function guestCookie(response: { cookies: { name: string; value: string }[] }) {
  const cookie = response.cookies.find((item) => item.name.startsWith("pk_"));
  if (!cookie) throw new Error("no access cookie");
  return { [cookie.name]: cookie.value };
}

describe("share server", () => {
  it("creates a share with an unguessable link and a 6-digit code", async () => {
    const { app } = await setup();
    const share = await createShare(app);
    expect(share.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(share.pin).toMatch(/^\d{6}$/);
    const meta = await app.inject({ url: `/api/shares/${share.id}` });
    expect(meta.json()).toMatchObject({ title: "秋季海报", inviter: "王设计", access: "pin", frozen: false });
    expect(JSON.stringify(meta.json())).not.toContain(share.pin);
  });

  it("keeps content behind the access code", async () => {
    const { app } = await setup();
    const share = await createShare(app);
    expect((await app.inject({ url: `/api/shares/${share.id}/document` })).statusCode).toBe(401);
    expect((await app.inject({ url: `/api/shares/${share.id}/annotations` })).statusCode).toBe(401);

    const upload = await app.inject({
      method: "PUT",
      url: `/api/shares/${share.id}/files/main`,
      headers: { ...owner(share.ownerToken), "content-type": "application/octet-stream" },
      payload: Buffer.from([1, 2, 3, 4]),
    });
    expect(upload.statusCode).toBe(201);
    expect((await app.inject({ url: `/api/shares/${share.id}/files/main` })).statusCode).toBe(401);

    const unlocked = await unlock(app, share.id, share.pin);
    expect(unlocked.statusCode).toBe(200);
    const cookies = guestCookie(unlocked);
    const document = await app.inject({ url: `/api/shares/${share.id}/document`, cookies });
    expect(document.json()).toMatchObject({ name: "poster.png", files: [{ key: "main", uploaded: true, size: 4 }] });
    const file = await app.inject({ url: `/api/shares/${share.id}/files/main`, cookies });
    expect([...file.rawPayload]).toEqual([1, 2, 3, 4]);
    const part = await app.inject({ url: `/api/shares/${share.id}/files/main`, cookies, headers: { range: "bytes=1-2" } });
    expect(part.statusCode).toBe(206);
    expect([...part.rawPayload]).toEqual([2, 3]);
  });

  it("locks after 5 wrong codes, unlocks after 15 minutes, freezes after 20", async () => {
    const { app, clock } = await setup();
    const share = await createShare(app);
    const bad = wrongPin(share.pin);
    let ip = 0;
    const attempt = () => unlock(app, share.id, bad, `10.0.1.${ip++}`);

    const first = await attempt();
    expect(first.statusCode).toBe(401);
    expect(first.json()).toEqual({ error: "wrong_pin", remaining: LOCK_AFTER - 1 });
    for (let index = 1; index < LOCK_AFTER - 1; index += 1) await attempt();
    const locking = await attempt();
    expect(locking.statusCode).toBe(423);
    expect(locking.json().error).toBe("locked");
    // Even the right code is refused while locked.
    expect((await unlock(app, share.id, share.pin, "10.0.2.1")).statusCode).toBe(423);

    clock.now += LOCK_MS + 1;
    let total = LOCK_AFTER;
    while (total < FREEZE_AFTER - 1) {
      const response = await attempt();
      total += 1;
      if (response.statusCode === 423) clock.now += LOCK_MS + 1;
    }
    const freezing = await attempt();
    expect(freezing.json().error).toBe("frozen");
    expect((await app.inject({ url: `/api/shares/${share.id}` })).json().frozen).toBe(true);
    expect((await unlock(app, share.id, share.pin, "10.0.3.1")).statusCode).toBe(423);

    // The designer changes the code: the freeze is lifted.
    const rotated = await app.inject({ method: "POST", url: `/api/shares/${share.id}/pin`, headers: owner(share.ownerToken) });
    expect((await unlock(app, share.id, rotated.json().pin, "10.0.4.1")).statusCode).toBe(200);
  });

  it("limits attempts per IP across shares", async () => {
    const { app } = await setup();
    const shares = await Promise.all([createShare(app), createShare(app), createShare(app)]);
    const codes: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      const share = shares[index % 3]!;
      codes.push((await unlock(app, share.id, wrongPin(share.pin), "10.9.9.9")).statusCode);
    }
    expect(codes.slice(0, 10).every((code) => code === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it("signs everybody out when the code changes", async () => {
    const { app } = await setup();
    const share = await createShare(app);
    const cookies = guestCookie(await unlock(app, share.id, share.pin));
    expect((await app.inject({ url: `/api/shares/${share.id}/document`, cookies })).statusCode).toBe(200);
    await app.inject({ method: "POST", url: `/api/shares/${share.id}/pin`, headers: owner(share.ownerToken) });
    expect((await app.inject({ url: `/api/shares/${share.id}/document`, cookies })).statusCode).toBe(401);
  });

  it("merges annotations from designer and client by item", async () => {
    const { app } = await setup();
    const share = await createShare(app);
    const cookies = guestCookie(await unlock(app, share.id, share.pin));
    const clientNote = createAnnotation({ id: "c1", pageId: "1", shape: { type: "point", x: 5, y: 5 }, text: "价格改成 26", now: 10 });
    const afterClient = await app.inject({
      method: "POST",
      url: `/api/shares/${share.id}/annotations`,
      cookies,
      payload: { upserts: [clientNote], deletes: [] },
    });
    expect(afterClient.json().revision).toBe(2);
    expect(afterClient.json().annotations.find((item: { id: string }) => item.id === "c1").author).toBe("林经理");

    const afterOwner = await app.inject({
      method: "POST",
      url: `/api/shares/${share.id}/annotations`,
      headers: owner(share.ownerToken),
      payload: { upserts: [createAnnotation({ id: "d2", pageId: "1", shape: { type: "point", x: 9, y: 9 }, text: "收到", now: 11 })], deletes: ["d1"] },
    });
    const state = afterOwner.json();
    expect(state.annotations.map((item: { id: string }) => item.id).sort()).toEqual(["c1", "d2"]);
    expect(state.tombstones.map((item: { id: string }) => item.id)).toEqual(["d1"]);

    const unchanged = await app.inject({ url: `/api/shares/${share.id}/annotations?revision=${state.revision}`, cookies });
    expect(unchanged.json()).toEqual({ revision: state.revision, unchanged: true });
  });

  it("expires shares and cleans them up", async () => {
    const { app, clock, removeExpired } = await setup();
    const share = await createShare(app, { expiresInDays: 1 });
    clock.now += 25 * 60 * 60 * 1000;
    expect((await app.inject({ url: `/api/shares/${share.id}` })).statusCode).toBe(410);
    expect(await removeExpired()).toBe(1);
    expect((await app.inject({ url: `/api/shares/${share.id}` })).statusCode).toBe(404);
  });

  it("defaults to 7 days but keeps a never-expiring share", async () => {
    const { app, clock } = await setup();
    expect((await createShare(app)).expiresAt).toBe(clock.now + 7 * 24 * 60 * 60 * 1000);
    expect((await createShare(app, { expiresInDays: null })).expiresAt).toBeNull();
  });

  it("only lets the owner manage the share", async () => {
    const { app } = await setup();
    const share = await createShare(app);
    const cookies = guestCookie(await unlock(app, share.id, share.pin));
    expect((await app.inject({ method: "POST", url: `/api/shares/${share.id}/pin`, cookies })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: `/api/shares/${share.id}`, cookies })).statusCode).toBe(403);
    const log = await app.inject({ url: `/api/shares/${share.id}/access`, headers: owner(share.ownerToken) });
    expect(log.json().access[0]).toMatchObject({ name: "林经理" });
    const removed = await app.inject({ method: "DELETE", url: `/api/shares/${share.id}`, headers: owner(share.ownerToken) });
    expect(removed.statusCode).toBe(200);
    expect((await app.inject({ url: `/api/shares/${share.id}` })).statusCode).toBe(404);
  });

  it("supports passwordless shares and toggling access code requirement", async () => {
    const { app, clock } = await setup();
    const share = (await createShare(app, { requirePin: false, expiresInDays: 7 })) as unknown as {
      id: string;
      ownerToken: string;
      pin: string | null;
      requirePin: boolean;
      expiresAt: number | null;
    };
    expect(share.pin).toBeNull();
    expect(share.requirePin).toBe(false);

    const upload = await app.inject({
      method: "PUT",
      url: `/api/shares/${share.id}/files/main`,
      headers: { ...owner(share.ownerToken), "content-type": "application/octet-stream" },
      payload: Buffer.from([9, 8, 7]),
    });
    expect(upload.statusCode).toBe(201);

    const meta = await app.inject({ url: `/api/shares/${share.id}` });
    expect(meta.json()).toMatchObject({ access: "open", requirePin: false });

    // Content and annotations are directly accessible without a cookie.
    expect((await app.inject({ url: `/api/shares/${share.id}/document` })).statusCode).toBe(200);
    expect([...(await app.inject({ url: `/api/shares/${share.id}/files/main` })).rawPayload]).toEqual([9, 8, 7]);
    const note = createAnnotation({ id: "open-1", pageId: "1", shape: { type: "point", x: 2, y: 2 }, text: "直接标注", now: 5 });
    const posted = await app.inject({
      method: "POST",
      url: `/api/shares/${share.id}/annotations`,
      payload: { upserts: [note], deletes: [] },
    });
    expect(posted.statusCode).toBe(200);
    expect(posted.json().annotations.find((item: { id: string }) => item.id === "open-1").author).toBe("访客");

    // Unlock without a PIN still records the visitor name and sets a guest cookie.
    const unlocked = await unlock(app, share.id, "");
    expect(unlocked.statusCode).toBe(200);
    const cookies = guestCookie(unlocked);
    expect((await app.inject({ url: `/api/shares/${share.id}`, cookies })).json()).toMatchObject({
      access: "guest",
      name: "林经理",
      requirePin: false,
    });

    // Turning on requirePin preserves expiry, creates a 6-digit PIN, and invalidates old guest cookies.
    const enabled = await app.inject({
      method: "PATCH",
      url: `/api/shares/${share.id}`,
      headers: owner(share.ownerToken),
      payload: { requirePin: true },
    });
    expect(enabled.statusCode).toBe(200);
    const enabledBody = enabled.json();
    expect(enabledBody.requirePin).toBe(true);
    expect(enabledBody.pin).toMatch(/^\d{6}$/);
    expect(enabledBody.expiresAt).toBe(clock.now + 7 * 24 * 60 * 60 * 1000);
    expect((await app.inject({ url: `/api/shares/${share.id}/document`, cookies })).statusCode).toBe(401);
    expect((await app.inject({ url: `/api/shares/${share.id}` })).json()).toMatchObject({ access: "pin", requirePin: true });

    // Lock the share via wrong PINs, then turn off requirePin to lift lock and allow direct access again.
    const bad = wrongPin(enabledBody.pin);
    for (let index = 0; index < LOCK_AFTER; index += 1) {
      await unlock(app, share.id, bad, `10.8.0.${index}`);
    }
    expect((await unlock(app, share.id, enabledBody.pin, "10.8.1.1")).statusCode).toBe(423);

    const disabled = await app.inject({
      method: "PATCH",
      url: `/api/shares/${share.id}`,
      headers: owner(share.ownerToken),
      payload: { requirePin: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toMatchObject({ requirePin: false, pin: null, expiresAt: clock.now + 7 * 24 * 60 * 60 * 1000 });
    expect((await app.inject({ url: `/api/shares/${share.id}/document` })).statusCode).toBe(200);

    // Updating only expiresInDays preserves requirePin: false.
    const extended = await app.inject({
      method: "PATCH",
      url: `/api/shares/${share.id}`,
      headers: owner(share.ownerToken),
      payload: { expiresInDays: 30 },
    });
    expect(extended.statusCode).toBe(200);
    expect(extended.json()).toMatchObject({ requirePin: false, expiresAt: clock.now + 30 * 24 * 60 * 60 * 1000 });
  });
});
