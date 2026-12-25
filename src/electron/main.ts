import { app, BrowserWindow, ipcMain, nativeTheme, session, shell } from "electron";
import { join } from "node:path";

import { AlreadyRunningError, readLock } from "../server/lock";
import { defaultRoot } from "../server/paths";
import { startServer, type ViewerServer } from "../server/server";

// the desktop app: the server in this process, and a window on the page it serves. The page has
// no more power than in a browser, but for the one thing preload.ts gives it

/** Where `--cdp` listens: not the usual 9222, and clear of the ports the server tries. */
const CDP_PORT = 17787;
const cdp = process.argv.includes("--cdp");
if (cdp) {
  // Chromium listens on loopback alone, with or without --lan: the port gives full control of the
  // window to anyone who can reach it. It reads the switch once, before the app is ready
  app.commandLine.appendSwitch("remote-debugging-port", String(CDP_PORT));
}

let server: ViewerServer | undefined;
let window: BrowserWindow | undefined;

async function serve(): Promise<string> {
  const port = process.argv.find((arg) => arg.startsWith("--port="))?.slice(7);
  try {
    server = await startServer({
      root  : defaultRoot(),
      webDir: join(app.getAppPath(), "dist/web"),
      lan   : process.argv.includes("--lan"),
      ...(port === undefined ? {} : { port: Number(port) }),
    });
    for (const url of server.lanUrls) {
      console.log(`On your network: ${url}`);
    }
    return server.url;
  } catch (error) {
    if (error instanceof AlreadyRunningError) {
      // `pnpm serve` holds the store, so this window shows that server's page
      return `http://127.0.0.1:${error.info.port}/`;
    }
    throw error;
  }
}

function openLink(url: string) {
  if (/^https?:/i.test(url)) {
    void shell.openExternal(url);
  }
}

function openWindow(url: string) {
  const { origin } = new URL(url);
  const made = new BrowserWindow({
    width          : 1440,
    height         : 900,
    minWidth       : 480,
    minHeight      : 360,
    title          : "Artifacts",
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#172023" : "#c8d2d7",
    webPreferences: {
      preload         : join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox         : true,
      nodeIntegration : false,
    },
  });
  window = made;
  made.on("closed", () => (window = undefined));
  made.webContents.setWindowOpenHandler((details) => {
    openLink(details.url);
    return { action: "deny" };
  });
  made.webContents.on("will-navigate", (event) => {
    if (new URL(event.url).origin !== origin) {
      event.preventDefault();
      openLink(event.url);
    }
  });
  void made.loadURL(url);
}

// the stored files are found from the id, so the page cannot name a folder of its own
ipcMain.handle("show-in-folder", async (event, id: unknown, version: unknown) => {
  const page = event.senderFrame;
  const ours = page !== null && page.parent === null && page.url.startsWith("http://127.0.0.1:");
  if (!ours || typeof id !== "string" || typeof version !== "number") {
    throw new Error("Only the viewer's own page may ask for this.");
  }
  if (!server) {
    const lock = await readLock(defaultRoot());
    throw new Error(`The files belong to the viewer in process ${lock?.pid ?? "unknown"}.`);
  }
  const dir = server.store.versionDir(id, version);
  const entry = server.store.get(id)?.versions.find((v) => v.version === version)?.entry;
  if (!dir || entry === undefined) {
    throw new Error("That version is not stored.");
  }
  shell.showItemInFolder(join(dir, "files", ...entry.split("/")));
});

if (!app.requestSingleInstanceLock()) {
  if (cdp) {
    console.error("The viewer is already open. Close it first: --cdp only works as it starts.");
  }
  app.quit();
} else {
  let url = "";
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.focus();
    } else if (url) {
      openWindow(url);
    }
  });
  app.on("activate", () => {
    if (!window && url) {
      openWindow(url);
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", (event) => {
    if (server) {
      // the lock is given up before the process goes
      event.preventDefault();
      const closing = server;
      server = undefined;
      void closing.close().finally(() => app.quit());
    }
  });
  void app.whenReady().then(async () => {
    // a pushed page may ask for the camera or for notices; nothing here needs either
    const { defaultSession } = session;
    defaultSession.setPermissionRequestHandler((_contents, permission, answer, details) =>
      answer(permission === "clipboard-sanitized-write" && details.isMainFrame)
    );
    url = await serve();
    openWindow(url);
  });
}
