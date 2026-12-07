import { openDatabase } from "@testpilot/database";
import { loadConfig } from "./config.ts";
import { buildServer } from "./server.ts";

const config = loadConfig();
const db = openDatabase(config.dbFile);
const app = buildServer(config, db);
await app.listen({ host: config.host, port: config.port });
console.log(`[api] listening on http://${config.host}:${config.port} (auth mode: ${config.authMode})`);
if (config.authMode === "password" && db.countUsers() === 0) console.log("[api] no users yet: the first account registered becomes the administrator.");
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { void app.close().then(() => { db.close(); process.exit(0); }); });
