import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer } from "ws";
import { TICK_MS } from "../shared/protocol.js";
import { attachRoom } from "./room.js";
import { eras, houses, identities, items, monsters } from "./data.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.use(express.static(path.join(__dirname, "..", "public")));
app.use("/shared", express.static(path.join(__dirname, "..", "shared")));
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});
app.get("/api/catalog", (_req, res) => {
  res.json({ identities, houses, items, eras, monsters });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 });
const room = attachRoom(wss, {saveFile:process.env.WORLD_FILE || "saves/world.bin"});
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, () => {
  room.save();
  process.exit(0);
});
setInterval(room.tick, TICK_MS);
setInterval(room.heartbeat, 30000).unref();

server.listen(PORT, () => {
  console.log(`Doomsday Survival listening on http://localhost:${server.address().port}`);
});
