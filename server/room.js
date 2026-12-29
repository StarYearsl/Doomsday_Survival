import crypto from "node:crypto";
import { ClientMsg, DELTA_PROTOCOL, Phase, ServerMsg } from "../shared/protocol.js";
import { perSecond } from "../shared/balance.js";
import { Game } from "./game.js";
import { createDeltaEncoder } from "./sync.js";

const MAX_QUEUED_BYTES = 512 * 1024;
const PAUSE_UPDATES_AT = MAX_QUEUED_BYTES / 4;

function sendText(ws, text, bytes = Buffer.byteLength(text)) {
  if (ws.readyState !== ws.OPEN) return false;
  if (ws.bufferedAmount && ws.bufferedAmount + bytes > MAX_QUEUED_BYTES) {
    ws.terminate();
    return false;
  }
  ws.send(text);
  return true;
}

function send(ws, payload) {
  return sendText(ws, JSON.stringify(payload));
}

function packet(payload) {
  const text = JSON.stringify(payload);
  return { text, bytes: Buffer.byteLength(text) };
}

export function attachRoom(wss, options) {
  const clients = new Map();
  let encodeDelta;

  function lobbyNotice() {
    return { type: ServerMsg.LOBBY, payload: game.lobbyPayload() };
  }

  function broadcast(event) {
    if (event.type === ServerMsg.START) {
      encodeDelta = [...clients.values()].some(c => c.joined && c.delta) ? createDeltaEncoder() : null;
    } else if (event.type === ServerMsg.ENDED) {
      // A living player can disconnect between ticks. Send the final score
      // before anyone can request a restart in response to the end event.
      encodeDelta = null;
      publishSnapshot();
    }
    const { text, bytes } = packet(event);
    for (const [ws, client] of clients) {
      if (client.joined) sendText(ws, text, bytes);
    }
  }

  function publishLobby() {
    const waitingOnly = game.phase === Phase.PLAYING || game.phase === Phase.ENDED;
    if (waitingOnly && ![...clients.values()].some(client => !client.joined)) return;
    const notice = JSON.stringify(lobbyNotice());
    const bytes = Buffer.byteLength(notice);
    for (const [ws, client] of clients) {
      if (waitingOnly && client.joined) continue;
      if (client.lastNotice === notice) continue;
      if (sendText(ws, notice, bytes)) client.lastNotice = notice;
    }
  }

  function publishSnapshot() {
    const snapshot = game.snapshot();
    const delta = encodeDelta?.(snapshot.payload);
    let full, patch, recovery;
    for (const [ws, client] of clients) {
      if (!client.joined) continue;
      let message;
      if (client.delta && game.phase === Phase.PLAYING && ws.bufferedAmount > PAUSE_UPDATES_AT) {
        client.resync = true;
        continue;
      }
      if (client.resync) {
        recovery ??= packet({
          type: ServerMsg.SNAPSHOT,
          payload: { ...snapshot.payload, tiles: game.world.tiles },
        });
        message = recovery;
        client.resync = false;
      } else if (client.delta && delta) {
        message = patch ??= packet({ type: ServerMsg.DELTA, payload: delta });
      } else {
        message = full ??= packet(snapshot);
      }
      sendText(ws, message.text, message.bytes);
    }
    // A slow browser gets the complete terrain on recovery. Everyone else
    // has now queued the same final value for each edited tile this tick.
    game.world.changes = {};
  }

  const game = new Game(broadcast, options);

  wss.on("connection", (ws) => {
    const id = crypto.randomBytes(8).toString("hex");
    const client = { id, joined: false, responsive: true, lastNotice: JSON.stringify(lobbyNotice()) };
    clients.set(ws, client);
    ws.on("error", () => ws.terminate());
    ws.on("pong", () => { client.responsive = true; });
    send(ws, { type: ServerMsg.WELCOME, payload: { playerId: id } });
    sendText(ws, client.lastNotice);

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
        if (!msg || typeof msg.type !== "string") throw new Error();
      } catch {
        send(ws, { type: ServerMsg.ERROR, payload: { message: "消息格式错误" } });
        return;
      }
      try {
        if (msg.type === ClientMsg.JOIN) {
          if (client.joined) throw new Error("已经加入");
          game.addPlayer(id, msg.name);
          client.joined = true;
          client.delta = msg.sync === DELTA_PROTOCOL;
          publishLobby();
          return;
        }
        if (!client.joined) throw new Error("请先进入大厅");
        if (msg.type === ClientMsg.RESYNC && client.delta && game.phase === Phase.PLAYING) {
          client.resync = true;
          return;
        }
        const result = game.handle(id, msg);
        if (msg.type === ClientMsg.OPEN_CHEST && result) {
          send(ws, { type: ServerMsg.CHEST, payload: result });
        }
        if (msg.type === ClientMsg.SELECT_IDENTITY || msg.type === ClientMsg.OPEN_CHEST ||
            msg.type === ClientMsg.RESTART) publishLobby();
      } catch (error) {
        send(ws, { type: ServerMsg.ERROR, payload: { message: error.message } });
      }
    });

    ws.on("close", () => {
      clients.delete(ws);
      if (client.joined) {
        game.removePlayer(client.id);
        if (game.phase === Phase.LOBBY) encodeDelta = null;
        publishLobby();
      }
    });
  });

  function tick() {
    const before = game.phase;
    game.update();
    if (game.phase === Phase.PLAYING) publishSnapshot();
    if (game.phase !== before || (game.phase === Phase.COUNTDOWN && game.countdownLeft % perSecond === 0)) {
      publishLobby();
    }
  }

  // Browsers reply to WebSocket pings automatically, even in background tabs.
  // A lost connection must not reserve a slot or block a lobby indefinitely.
  function heartbeat() {
    for (const [ws, client] of clients) {
      if (!client.responsive) ws.terminate();
      else if (ws.readyState === ws.OPEN) {
        client.responsive = false;
        ws.ping();
      }
    }
  }

  return { game, tick, heartbeat };
}
