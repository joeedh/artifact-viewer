import { expect, test } from "vitest";
import { WebSocketServer } from "ws";

import { ViewerClient } from "../../src/client/client";
import { listen, nextCommand } from "../../src/client/listen";
import { startServer } from "../../src/server/server";
import { RawClient, testServer } from "../server/helpers";

const view = {
  target  : [0, 0, 0],
  yaw     : 0,
  pitch   : 0,
  distance: 1,
  fov     : 32,
  size    : [800, 600],
  zoom    : 1,
  pan     : [0, 0],
};

const connectTo = (port: number) =>
  ViewerClient.connect(`ws://127.0.0.1:${port}/ws`, { project: "P", session: { label: "S" } });

async function writeComment(port: number, text: string) {
  const page = await RawClient.open(port);
  page.say({ type: "hello", role: "viewer" });
  const comment = { version: 1, step: 1, text, view };
  page.say({ type: "comment", ref: "c", id: "p/s/gears", key: `key-of-${text}`, comment });
  await page.next("commented");
  page.close();
}

test("goes on listening when the viewer restarts, and gives up when it stays away", async () => {
  const t = await testServer();
  const setup = await connectTo(t.server.port);
  await setup.newScene({ name: "gears" });
  await setup.addStep({ name: "gears", version: 1 }, { title: "One" });
  setup.close();

  // the port is read again for each connection, since the viewer may come back on another
  const connect = () => connectTo(t.server.port);
  const heard = listen(connect, { name: "gears" }, { retry: 50 });
  await new Promise((done) => setTimeout(done, 200));
  await t.server.close();
  await new Promise((done) => setTimeout(done, 200));
  t.server = await startServer({ root: t.root, webDir: t.root, port: 0 });
  await writeComment(t.server.port, "after-restart");
  const { comments, client } = await heard;
  expect(comments).toMatchObject([{ number: 1, text: "after-restart" }]);

  // it stops at once when the viewer refuses, and in the end when there is no viewer
  await expect(listen(connect, { name: "none" }, { retry: 50 })).rejects.toThrow("no scene");
  await expect(listen(connect, { name: "gears", after: 5 })).rejects.toThrow(
    "last one is number 1"
  );
  const lost = listen(connect, { name: "gears", after: 1 }, { retry: 50, giveUp: 200 });
  const refused = expect(lost).rejects.toThrow("it has not come back");
  await new Promise((done) => setTimeout(done, 200));
  client.close();
  await t.stop();
  await refused;
  await expect(listen(connect, { name: "gears" })).rejects.toThrow("ECONNREFUSED");
});

test("takes a viewer that says nothing at all for gone, but not one that pings", async () => {
  const quiet = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  quiet.on("connection", (socket) => {
    socket.once("message", () => socket.send(JSON.stringify({ type: "welcome", protocol: 1 })));
    let left = 5;
    const pings = setInterval(() => (left-- > 0 ? socket.ping() : clearInterval(pings)), 100);
  });
  await new Promise((done) => quiet.once("listening", done));
  const client = await connectTo((quiet.address() as { port: number }).port);
  const start = Date.now();
  await expect(client.listen("gears", {}, 250)).rejects.toThrow("closed the connection");
  expect(Date.now() - start).toBeGreaterThan(600);
  quiet.close();
});

test("the next command keeps the options, and quotes what a shell would split", () => {
  expect(nextCommand("gears", 3, { project: undefined })).toBe(
    "artifact scene listen gears --after 3"
  );
  expect(nextCommand("My gears", undefined, { session: "It's mine", wait: "5" })).toBe(
    `artifact scene listen 'My gears' --session "It's mine" --wait 5`
  );
});
