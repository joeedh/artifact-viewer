import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { AlreadyRunningError } from "./lock";
import { defaultRoot } from "./paths";
import { startServer } from "./server";

// runs the server on its own, with no window: `pnpm serve`

const { values } = parseArgs({
  // pnpm passes its own "--" through
  args   : process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    port: { type: "string" },
    lan : { type: "boolean", default: false },
  },
});

try {
  const server = await startServer({
    root  : defaultRoot(),
    webDir: join(dirname(fileURLToPath(import.meta.url)), "web"),
    lan   : values.lan,
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
  });
  console.log(`Artifact viewer: ${server.url}`);
  for (const url of server.lanUrls) {
    console.log(`On your network: ${url}`);
  }
  const stop = () => void server.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (error) {
  if (!(error instanceof AlreadyRunningError)) {
    throw error;
  }
  console.error(`${error.message} Open http://127.0.0.1:${error.info.port}/`);
  process.exitCode = 1;
}
