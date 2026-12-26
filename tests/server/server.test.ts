import { readdir } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { loadKey } from "../../src/server/access";
import { parseRange } from "../../src/server/http";
import { AlreadyRunningError } from "../../src/server/lock";
import { startServer, tailscaleAddress } from "../../src/server/server";
import { fileUrl, latest } from "../../src/shared/protocol";
import { RawClient, testServer } from "./helpers";

let t: Awaited<ReturnType<typeof testServer>>;
beforeEach(async () => {
  t = await testServer({ uploadSilence: 400 });
});
afterEach(() => t.stop());

async function viewer() {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "viewer" });
  return client;
}

async function publisher() {
  const client = await RawClient.open(t.server.port);
  client.say({ type: "hello", role: "publisher", project: "Demo", session: { label: "S" } });
  await client.next("welcome");
  return client;
}

// fetch will not send a Host header of one's choosing
function get(path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
    (done, failed) => {
      const req = request({ port: t.server.port, host: "127.0.0.1", path, headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on("error", failed);
      req.end();
    }
  );
}

test("a viewer hears how other devices reach it: not at all without --lan", async () => {
  const v = await viewer();
  expect(await v.next("reach")).toEqual({ type: "reach", lan: false });
});

test("the Tailscale address is the one in 100.64.0.0/10", () => {
  expect(tailscaleAddress(["192.168.1.5", "100.63.0.1", "100.101.2.3"])).toBe("100.101.2.3");
  expect(tailscaleAddress(["10.0.0.2", "100.128.0.1"])).toBeUndefined();
});

test("a viewer gets a snapshot, then each push as it lands", async () => {
  const v = await viewer();
  expect((await v.next("snapshot")).artifacts).toEqual([]);
  const p = await publisher();
  p.say({ type: "push", ref: "1", name: "notes.md", text: "# Hi" });
  expect(await p.next("pushed")).toMatchObject({ ref: "1", id: "demo/s/notes.md", version: 1 });
  const { artifact } = await v.next("artifact");
  expect(latest(artifact)).toMatchObject({ kind: "markdown", entry: "notes.md", bytes: 4 });
  const file = await get(fileUrl(latest(artifact)));
  expect(file.body).toBe("# Hi");
  expect(file.headers["access-control-allow-origin"]).toBe("*");
});

test("takes a large push in frames that ignore file edges", async () => {
  const p = await publisher();
  const files = [
    { path: "m.gltf", size: 300_000 },
    { path: "m.bin", size: 200_000 },
  ];
  p.say({ type: "push", ref: "big", name: "m.gltf", entry: "m.gltf", files });
  const bytes = Buffer.alloc(500_000, 7);
  for (let i = 0; i < bytes.length; i += 70_000) {
    p.bytes(bytes.subarray(i, i + 70_000));
  }
  expect(await p.next("pushed")).toMatchObject({ ref: "big", version: 1 });
});

test.each([
  [{ name: "x", files: [{ path: "../../evil", size: 1 }] }, "bad-path"],
  [{ name: "x", text: "a", filename: "..\\evil" }, "bad-path"],
  [{ name: "x", files: [{ path: "a", size: 2 ** 31 }] }, "too-large"],
  [{ name: "x", files: [{ path: "a", size: -1 }] }, "bad-message"],
  [{ name: "x", files: [null] }, "bad-message"],
  [{ name: "x", entry: "b", text: "a" }, "bad-message"],
  [{ name: "x" }, "bad-message"],
  [{ text: "a" }, "bad-message"],
  [{ name: { a: 1 }, text: "a" }, "bad-message"],
])("answers %j with %s, and goes on working", async (push, code) => {
  const p = await publisher();
  p.say({ type: "push", ref: "r", ...push });
  expect(await p.next("error")).toMatchObject({ ref: "r", code });
  p.say({ type: "push", ref: "ok", name: "ok.txt", text: "fine" });
  expect((await p.next("pushed")).ref).toBe("ok");
  expect(await readdir(join(t.root, "incoming"))).toEqual([]);
});

test("a stalled or dropped upload leaves nothing behind", async () => {
  const p = await publisher();
  const push = { type: "push", ref: "r", name: "x", files: [{ path: "a", size: 10 }] };
  p.say(push);
  p.bytes(Buffer.alloc(4));
  expect(await p.next("error")).toMatchObject({ ref: "r", code: "timeout" });
  expect(await readdir(join(t.root, "incoming"))).toEqual([]);

  p.say(push);
  p.bytes(Buffer.alloc(4));
  await new Promise((done) => setTimeout(done, 100));
  p.close();
  await expect.poll(() => readdir(join(t.root, "incoming"))).toEqual([]);
  expect(t.server.store.list()).toEqual([]);
});

test("keeps out other websites, rebound names and proxied requests", async () => {
  const { port } = t.server;
  await expect(RawClient.open(port, { Origin: "https://evil.example" })).rejects.toThrow(/403/);
  await expect(RawClient.open(port, { Host: "evil.example" })).rejects.toThrow(/403/);
  await expect(RawClient.open(port, { "X-Forwarded-For": "8.8.8.8" })).rejects.toThrow(/403/);
  const own = await RawClient.open(port, { Origin: `http://127.0.0.1:${port}` });
  own.close();
  expect((await get("/", { Host: "evil.example" })).status).toBe(403);
});

test("lets another device in by key, and moves the key into a cookie", async () => {
  const key = await loadKey(t.root);
  const Host = "192.168.1.5:7787";
  const first = await get(`/?key=${key}&mobile=1`, { Host });
  expect(first).toMatchObject({ status: 302, headers: { location: "/?mobile=1" } });
  const cookie = String((first.headers["set-cookie"] as string[])[0]).split(";")[0];
  expect((await get("/health", { Host, Cookie: cookie })).status).toBe(200);
  expect((await get("/health", { Host, Cookie: cookie + "x" })).status).toBe(403);
  const socket = await RawClient.open(t.server.port, {
    Host,
    Cookie: cookie,
    Origin: `http://${Host}`,
  });
  socket.close();
});

test("serves pushed pages sandboxed, and only files the version lists", async () => {
  const p = await publisher();
  p.say({ type: "push", ref: "1", name: "a.html", text: "<script>1</script>" });
  await p.next("pushed");
  const version = latest(t.server.store.list()[0]);
  const page = await get(fileUrl(version));
  expect(page.headers["content-security-policy"]).toMatch(/^sandbox allow-scripts/);
  expect((await get(`/a/${version.token}/..%2Fartifact.json`)).status).toBe(404);
  expect((await get(`/a/${"0".repeat(32)}/a.html`)).status).toBe(404);
  expect((await get("/a/%E0%A4%A/x%")).status).toBe(400);
});

test("serves parts of a file", async () => {
  const p = await publisher();
  p.say({ type: "push", ref: "1", name: "a.txt", text: "0123456789" });
  await p.next("pushed");
  const url = fileUrl(latest(t.server.store.list()[0]));
  expect(await get(url, { Range: "bytes=2-4" })).toMatchObject({ status: 206, body: "234" });
  expect(await get(url, { Range: "bytes=-3" })).toMatchObject({ status: 206, body: "789" });
  expect((await get(url, { Range: "bytes=10-" })).status).toBe(416);
  expect(parseRange("bytes=0-", 0)).toBe("bad");
  expect(parseRange("bytes=0-1,3-4", 10)).toBeUndefined();
});

test("keeps one thumbnail per version, from viewers alone", async () => {
  const p = await publisher();
  p.say({ type: "push", ref: "1", name: "a.txt", text: "x" });
  const { id } = await p.next("pushed");
  const webp = Buffer.from("RIFF0000WEBPdata").toString("base64");
  p.say({ type: "thumb", id, version: 1, data: webp });
  expect((await p.next("error")).code).toBe("not-allowed");
  const v = await viewer();
  await v.next("snapshot");
  v.say({ type: "thumb", id, version: 1, data: Buffer.from("<svg>").toString("base64") });
  expect((await v.next("error")).code).toBe("bad-message");
  v.say({ type: "thumb", id, version: 1, data: webp });
  const { artifact } = await v.next("artifact");
  expect((await get(`/t/${latest(artifact).token}`)).body).toBe("RIFF0000WEBPdata");
});

test("one store has one server, and the port goes to the next free one", async () => {
  await expect(startServer({ root: t.root, webDir: t.root, port: 0 })).rejects.toThrow(
    AlreadyRunningError
  );
  const other = await testServer({ port: t.server.port });
  // not always the very next, which a test file that runs at the same time may have
  expect(other.server.port).toBeGreaterThan(t.server.port);
  await other.stop();
});
