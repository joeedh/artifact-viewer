import { createServer, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import { WebSocketServer } from "ws";

import { DEFAULT_PORT, MAX_FRAME } from "../shared/protocol";
import { isLocal, loadKey, mayEnter, ownOrigin } from "./access";
import { makeHttpHandler } from "./http";
import type { Patience } from "./asks";
import { Hub } from "./hub";
import { takeLock } from "./lock";
import { Store } from "./store";

export interface ServerOptions {
  root: string;
  webDir: string;
  /** The port to try first. When another program has it, the next free one is used. */
  port?: number;
  /** Listen on every network interface, not on this machine alone. */
  lan?: boolean;
  uploadSilence?: number;
  askPatience?: Patience;
}

export interface ViewerServer {
  readonly port: number;
  /** The viewer's address on this machine. */
  readonly url: string;
  /** Addresses for other devices, each with the access key. Empty without `lan`. */
  readonly lanUrls: string[];
  readonly store: Store;
  close(): Promise<void>;
}

const PORTS_TO_TRY = 20;

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((done, failed) => {
    server.once("error", failed);
    server.listen({ port, host, exclusive: true }, () => {
      server.off("error", failed);
      done();
    });
  });
}

async function listenNear(server: Server, first: number, host: string): Promise<number> {
  for (let port = first; ; port++) {
    try {
      await listen(server, port, host);
      const address = server.address();
      return typeof address === "object" && address ? address.port : port;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      const taken = code === "EADDRINUSE" || code === "EACCES";
      if (!taken || first === 0 || port >= first + PORTS_TO_TRY) {
        throw error;
      }
    }
  }
}

export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
    .map((a) => a.address);
}

/** The address Tailscale gave this machine: the first in its range, 100.64.0.0/10. */
export function tailscaleAddress(addresses = lanAddresses()): string | undefined {
  return addresses.find((address) => {
    const [first, second] = address.split(".").map(Number);
    return first === 100 && second >= 64 && second < 128;
  });
}

/**
 * Starts the viewer's server over the store at `root`. Throws `AlreadyRunningError` when another
 * server holds that store.
 */
export async function startServer(options: ServerOptions): Promise<ViewerServer> {
  const lock = await takeLock(options.root);
  try {
    const store = new Store(options.root);
    await store.load();
    const key = await loadKey(options.root);

    const http = createServer(makeHttpHandler({ store, key, webDir: options.webDir }));
    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });
    // Tailscale may start after the viewer, so its address is looked up for each page
    const reach = () => {
      const address = options.lan ? tailscaleAddress() : undefined;
      const tailscale = address && `http://${address}:${port}/?key=${key}`;
      return { lan: options.lan === true, ...(tailscale ? { tailscale } : {}) };
    };
    const hub = new Hub({
      store,
      uploadSilence: options.uploadSilence,
      askPatience  : options.askPatience,
      reach,
    });

    http.on("upgrade", (req, socket, head) => {
      const refuse = (status: string) =>
        socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.on("error", () => socket.destroy());
      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://viewer");
      } catch {
        refuse("400 Bad Request");
        return;
      }
      if (url.pathname !== "/ws") {
        refuse("404 Not Found");
      } else if (!ownOrigin(req) || !mayEnter(req, url, key)) {
        refuse("403 Forbidden");
      } else {
        sockets.handleUpgrade(req, socket, head, (ws) => hub.add(ws, isLocal(req)));
      }
    });

    const host = options.lan ? "0.0.0.0" : "127.0.0.1";
    const port = await listenNear(http, options.port ?? DEFAULT_PORT, host);
    await lock.setPort(port);

    return {
      port,
      store,
      url    : `http://127.0.0.1:${port}/`,
      lanUrls: options.lan ? lanAddresses().map((a) => `http://${a}:${port}/?key=${key}`) : [],
      close: async () => {
        await hub.close();
        http.closeAllConnections();
        await new Promise((done) => http.close(done));
        await lock.release();
      },
    };
  } catch (error) {
    await lock.release();
    throw error;
  }
}
