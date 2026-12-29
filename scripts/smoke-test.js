import { WebSocket } from "ws";

const url = process.env.WS_URL || "ws://127.0.0.1:3001/ws";

function client(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const state = { name, ws, playerId: null, lobby: null, start: null, snapshot: null, chest: [], errors: [] };
    const timer = setTimeout(() => reject(new Error(`${name} timed out`)), 25000);
    ws.on("open", () => ws.send(JSON.stringify({ type: "join", name })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "welcome") state.playerId = msg.payload.playerId;
      if (msg.type === "lobby") state.lobby = msg.payload;
      if (msg.type === "start") state.start = msg.payload;
      if (msg.type === "snapshot") state.snapshot = msg.payload;
      if (msg.type === "chest") state.chest.push(msg.payload);
      if (msg.type === "error") state.errors.push(msg.payload.message);
      if (state.playerId && state.lobby) {
        clearTimeout(timer);
        resolve(state);
      }
    });
    ws.on("error", reject);
  });
}

function send(state, payload) {
  state.ws.send(JSON.stringify(payload));
}

function waitFor(state, pred, label, ms = 20000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (pred(state)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > ms) {
        clearInterval(timer);
        reject(new Error(`${state.name} wait failed: ${label}; errors=${state.errors.join(",")}`));
      }
    }, 50);
  });
}

const a = await client("甲");
const b = await client("乙");
await waitFor(a, (s) => s.lobby?.players.length === 2, "two players");

for (const player of [a, b]) {
  send(player, { type: "selectIdentity", identityId: player === a ? "warrior" : "doctor" });
  send(player, { type: "openChest", kind: "house" });
  send(player, { type: "openChest", kind: "supply" });
}

await waitFor(a, (s) => s.lobby?.phase === "countdown" || s.start, "countdown", 10000);
await waitFor(a, (s) => s.start && s.snapshot?.players?.length === 2, "match start", 45000);
await waitFor(b, (s) => s.snapshot?.players?.length === 2, "second snapshot");

const playerOf=(state,id)=>state.snapshot.players.find(p=>p.id===id);
send(a,{type:"social",action:"team",target:b.playerId});
await waitFor(b,s=>s.snapshot.offers.some(o=>o.kind==="team"),"team invite");
send(b,{type:"social",action:"accept",id:b.snapshot.offers[0].id});
await waitFor(a,s=>playerOf(s,a.playerId).team && playerOf(s,a.playerId).team===playerOf(s,b.playerId).team,"team accepted");
const give=playerOf(a,a.playerId).inventory[0].uid;
const want=playerOf(b,b.playerId).inventory[0].uid;
send(a,{type:"social",action:"trade",target:b.playerId,give,want});
await waitFor(b,s=>s.snapshot.offers.some(o=>o.kind==="trade"),"trade offer");
send(b,{type:"social",action:"accept",id:b.snapshot.offers[0].id});
await waitFor(a,s=>playerOf(s,a.playerId).inventory.some(i=>i.uid===want) &&
  playerOf(s,b.playerId).inventory.some(i=>i.uid===give),"both sides received items");
send(b,{type:"social",action:"leave"});
await waitFor(a,s=>!playerOf(s,a.playerId).team && !playerOf(s,b.playerId).team,"leave team");

send(a, { type: "chat", text: "据点见" });
const before = a.snapshot.players.find((p) => p.id === a.playerId);
send(a, { type: "move", vx: 1, vy: 0 });
await waitFor(a, (s) => {
  const me = s.snapshot?.players.find((p) => p.id === s.playerId);
  return me && Math.abs(me.x - before.x) > 0.05;
}, "free move");
send(a, { type: "move", vx: 0, vy: 0 });

const selfA = a.snapshot.players.find((p) => p.id === a.playerId);
const selfB = b.snapshot.players.find((p) => p.id === b.playerId);
if (!selfA.house || !selfB.house) throw new Error("missing house");
if (a.snapshot.houses.length !== 2) throw new Error("houses not shared");
if (selfA.hunger == null || selfA.thirst == null) throw new Error("survival stats missing");

console.log(JSON.stringify({
  ok: true,
  teamAndTrade: true,
  phase: a.snapshot.phase,
  day: a.snapshot.day,
  night: a.snapshot.isNight,
  era: `${a.snapshot.major.name}/${a.snapshot.minor.name}`,
  houses: a.snapshot.houses.map((h) => h.name),
  monsters: a.snapshot.monsters.length,
  hunger: selfA.hunger,
  chat: a.snapshot.chat?.at(-1)?.text || null,
}, null, 2));

a.ws.close();
b.ws.close();
