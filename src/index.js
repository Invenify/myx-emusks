// Bootstrap : configuration verifiee puis ecoute HTTP.
import config from "./config.js";
import { assertConfig } from "./config.js";
import { createApp, installedVersion } from "./server.js";
import { startUpdateCheck } from "./update-check.js";
import * as pool from "./sessions.js";

assertConfig();

const app = createApp();

if (config.emusksVersion === "latest" && config.emusksUpdateCheckMinutes > 0) {
  startUpdateCheck({ intervalMinutes: config.emusksUpdateCheckMinutes });
  console.log(
    `[myx-emusks] verif de mise a jour emusks active (toutes les ${config.emusksUpdateCheckMinutes} min)`,
  );
}

const server = app.listen(config.port, () => {
  console.log(
    `[myx-emusks] ecoute sur :${config.port} (emusks ${installedVersion("emusks")}, proxy=${pool.proxyMode()}, whitelist ON)`,
  );
});

async function shutdown(signal) {
  console.log(`[myx-emusks] ${signal} recu : arret du worker`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
