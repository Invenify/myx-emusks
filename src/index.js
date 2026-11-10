// Bootstrap : configuration verifiee puis ecoute HTTP.
import config from "./config.js";
import { assertConfig } from "./config.js";
import { createApp } from "./server.js";
import * as pool from "./sessions.js";

assertConfig();

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(
    `[myx-emusks] ecoute sur :${config.port} (emusks 2.3.20, ${pool.stats().proxies} proxys, whitelist ON)`,
  );
});

async function shutdown(signal) {
  console.log(`[myx-emusks] ${signal} recu : arret du worker`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
