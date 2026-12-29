import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { DELTA_PROTOCOL } from "../shared/protocol.js";
import { applyDelta, localTerrain, withChat } from "../shared/sync.js";
import { perSecond } from "../shared/balance.js";
import { TILE, mulberry32, setTile } from "../server/world.js";
import { createDeltaEncoder } from "../server/sync.js";

process.env.COUNTDOWN_SECONDS = "3";
const { attachRoom } = await import("../server/room.js");

// Drive the production room with a manual clock. A ping is an ordered
// barrier for a socket's commands, so the assertions need no timing sleeps.
async function roomFor(t, saveFile) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const room = attachRoom(server, { seed: 422, random: mulberry32(981), saveFile });
  await once(server, "listening");
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  const clients = [];
  async function connect(name, sync = DELTA_PROTOCOL, options) {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port, options);
    const messages = [];
    const client = {
      ws, messages,
      of: type => messages.filter(m => m.type === type).map(m => m.payload),
      send: obj => ws.send(JSON.stringify(obj)),
      async flush() {
        const pong = once(ws, "pong");
        ws.ping();
        await pong;
      },
      join() { this.send({ type: "join", name, sync }); },
      prepare() {
        this.send({ type: "selectIdentity", identityId: "worker" });
        this.send({ type: "openChest", kind: "house" });
        this.send({ type: "openChest", kind: "supply" });
      },
      async leave() {
        const closed = once(ws, "close");
        ws.close();
        await closed;
      },
    };
    ws.on("message", raw => messages.push(JSON.parse(raw)));
    await once(ws, "open");
    await client.flush();
    client.id = client.of("welcome")[0].playerId;
    clients.push(client);
    return client;
  }
  const flush = () => Promise.all(clients.filter(c => c.ws.readyState === WebSocket.OPEN).map(c => c.flush()));
  const advance = n => { for (let i = 0; i < n; i++) room.tick(); };
  return { ...room, server, connect, flush, advance };
}

test("six simultaneous players share one frame per tick, even during chat, trades and construction", {timeout:10000}, async t => {
  const { game, connect, advance, flush, server } = await roomFor(t);
  const players = [];
  for (let i = 0; i < 6; i++) {
    const c = await connect("玩家" + i, i ? DELTA_PROTOCOL : null);
    c.join();
    players.push(c);
  }
  await flush();
  const waiting = await connect("旁观者");
  waiting.join();
  await waiting.flush();
  assert.match(waiting.of("error")[0].message, /已满/);
  for (const c of players) c.prepare();
  await flush();
  assert.equal(game.phase, "countdown");
  advance(game.countdownLeft);
  await flush();
  const [legacy, a, b] = players;
  for (const c of players) {
    assert.equal(c.of("chest").length, 2);
    assert.deepEqual(c.of("start"), legacy.of("start"));
    assert.deepEqual(c.of("snapshot"), legacy.of("snapshot"));
    c.state = c.of("snapshot")[0];
    c.map = localTerrain(c.of("start")[0]);
    assert.deepEqual(c.state.changes, {});
    assert.equal(c.state.players.length, 6);
  }
  for (const c of players) c.messages.length = 0;
  assert.equal(waiting.of("lobby").at(-1).phase, "playing");
  assert.equal(waiting.of("start").length, 0);
  const consumeFrame = c => {
    const frames = c.messages.filter(m => m.type === "snapshot" || m.type === "delta");
    assert.equal(frames.length, 1);
    const { type, payload } = frames[0];
    if (type === "delta") assert.ok(!("chat" in payload));
    const next = type === "snapshot" ? payload : applyDelta(c.of("chat").reduce(withChat, c.state), payload);
    assert.ok(next);
    c.map.applyTerrain(next.changes, next.tiles);
    delete next.tiles;
    c.state = next;
    assert.deepEqual(c.state, legacy.state);
    assert.deepEqual(c.of("error"), []);
    c.messages.length = 0;
  };
  const frame = async () => {
    await flush();
    advance(1);
    await flush();
    for (const c of players) consumeFrame(c);
  };
  for (const c of players) {
    const me = c.state.players.find(p => p.id === c.id);
    c.send({type:"order", uid:me.inventory[0].uid, index:19});
    c.send({type:"move", vx:1, vy:0});
    for (let i = 0; i < 4; i++) c.send({ type:"attack", angle:0 });
    for (let i = 0; i < 3; i++) c.send({type:"chat", text:"出发 " + me.name + i});
  }
  await flush();
  await flush();
  for (const c of players) {
    assert.equal(c.messages.length, 18);
    assert.equal(c.of("chat").length, 18);
  }
  await frame();
  for (const p of a.state.players) assert.ok(p.swing && p.inventory[0].cell === 19);
  for (const c of players) c.send({type:"move", vx:0, vy:0});
  const pa = game.players.get(a.id), pb = game.players.get(b.id);
  const {x,y} = pa.houseState.door;
  const key = (x+1) + "," + y;
  game.addItem(pa, "wood", 4);
  a.send({type:"build", kind:"wall", x:x+1, y});
  a.send({type:"social", action:"team", target:b.id});
  await frame();
  for (const c of players) {
    assert.deepEqual(c.state.changes, { [key]: TILE.WALL });
    assert.equal(c.map.tileAt(x+1,y), TILE.WALL);
  }
  b.send({type:"social", action:"accept", id:b.state.offers[0].id});
  await frame();
  assert.deepEqual(a.state.changes, {});
  assert.ok(pa.team && pa.team === pb.team);
  const give = pa.inventory[0].uid, want = pb.inventory[0].uid;
  a.send({type:"social", action:"trade", target:b.id, give, want});
  await frame();
  b.send({type:"social", action:"accept", id:b.state.offers[0].id});
  await frame();
  assert.ok(pa.inventory.some(i => i.uid === want) && pb.inventory.some(i => i.uid === give));

  // One browser stalls for the tick in which the wall is dismantled.
  // All other clients must keep playing, then the missed cell must recover.
  const slow = [...server.clients][1];
  Object.defineProperty(slow, "bufferedAmount", {value: 200000, configurable:true});
  a.send({type:"build", kind:"remove", x:x+1, y});
  await flush();
  advance(1);
  await flush();
  delete slow.bufferedAmount;
  assert.equal(a.messages.length, 0);
  for (const c of players.filter(c => c !== a)) consumeFrame(c);
  assert.equal(a.map.tileAt(x+1,y), TILE.WALL);
  assert.equal(b.map.tileAt(x+1,y), TILE.GRASS);
  b.send({type:"resync"});
  await frame();
  assert.equal(a.map.tileAt(x+1,y), TILE.GRASS);
  await frame();
  assert.equal(waiting.of("snapshot").length + waiting.of("delta").length + waiting.of("chat").length, 0);
  a.send({type:"social", action:"trade", target:b.id, give:want, want:give});
  await frame();
  assert.equal(game.offers.length, 1);
  await b.leave();
  players.splice(players.indexOf(b), 1);
  await frame();
  assert.equal(a.state.offers.length, 0);
  assert.equal(pa.team, null);
  assert.equal(a.state.players.some(p => p.id === b.id), false);
  assert.ok(game.players.get(b.id).sleeping);
  assert.equal(waiting.of("lobby").at(-1).players.length, 5);
});

test("a silent connection cannot keep ready players in the lobby forever", {timeout:5000}, async t => {
  const {game, server, connect, flush, heartbeat} = await roomFor(t);
  const a = await connect("甲");
  const b = await connect("乙", DELTA_PROTOCOL, { autoPong:false });
  a.join();
  b.join();
  a.prepare();
  await flush();
  assert.equal(game.phase, "lobby");
  const reply = once([...server.clients][0], "pong");
  heartbeat();
  await reply;
  const closed = once(b.ws, "close");
  heartbeat();
  await closed;
  await a.flush();
  assert.equal(game.phase, "countdown");
  assert.equal(game.players.size, 1);
  assert.equal(a.of("lobby").at(-1).phase, "countdown");
});

test("countdown, rescue timeout, restart and offline world pause", {timeout:10000}, async t => {
  const {game, connect, advance, flush} = await roomFor(t);
  const a = await connect("甲"), b = await connect("乙"), c = await connect("丙");
  for (const client of [a,b,c]) { client.join(); client.prepare(); }
  await flush();
  advance(perSecond + 3);
  const left = game.countdownLeft;
  await c.leave();
  await flush();
  assert.equal(game.countdownLeft, left);
  advance(left);
  await flush();
  assert.equal(game.phase, "playing");
  const p = game.players.get(a.id);
  p.hp = 1;
  p.hunger = 0;
  advance(perSecond);
  await flush();
  assert.equal(p.alive, false);
  assert.equal(game.phase, "playing");
  const other = game.players.get(b.id);
  other.hp = 1;
  other.hunger = 0;
  advance(perSecond);
  await b.leave();
  await flush();
  advance(45*perSecond);
  await flush();
  assert.equal(game.phase, "ended");
  assert.deepEqual(a.messages.slice(-2).map(m => m.type), ["snapshot", "ended"]);
  assert.equal(a.of("snapshot").at(-1).phase, "ended");
  a.messages.length = 0;
  a.send({type:"chat", text:"再来"});
  await flush();
  advance(perSecond);
  await flush();
  assert.deepEqual(a.messages.map(m => m.type), ["chat"]);
  a.send({type:"restart"});
  await flush();
  const lobby = a.of("lobby").at(-1);
  assert.equal(lobby.players.length, 1);
  assert.equal(lobby.players[0].identityId, null);
  assert.equal(lobby.players[0].house, null);
  assert.equal(lobby.players[0].supplies, null);
  a.prepare();
  await flush();
  advance(game.countdownLeft + 1);
  await flush();
  assert.equal(a.of("snapshot").length, 1);
  assert.equal(a.of("snapshot")[0].tick, 0);
  assert.equal(a.of("delta")[0].baseTick, 0);
  assert.deepEqual(a.of("snapshot")[0].chat, []);
  const waiting = await connect("丁");
  await a.leave();
  await waiting.flush();
  assert.equal(game.phase, "playing");
  const paused=game.tick; advance(20); assert.equal(game.tick,paused);
  assert.equal(waiting.of("lobby").at(-1).players.length, 0);
});

test("incremental state matches full snapshots through strikes, roster changes, and mutable gear", async t => {
  const { game } = await roomFor(t);
  const p = game.addPlayer("a", "测试");
  game.selectIdentity(p, "hunter");
  p.house = {houseId:"tent"};
  game.startMatch();
  game.equipItem(p, game.findItem(p, "bow").uid);
  const encode = createDeltaEncoder();
  const wire = obj => JSON.parse(JSON.stringify(obj));
  const initial = game.snapshot().payload;
  assert.equal(encode(initial), null);
  let last = wire(initial);
  const { x, y } = p;
  game.isNight = true;
  game.monsters = ["brute","shambler"].map((type,i) => game.makeMonster(type,x+1+i,y,true,p.houseState.id));
  for (let i = 0; i < 90; i++) {
    if (i === 6) game.swing(p, 0);
    if (i === 7) setTile(game.world, x-1, y, TILE.WALL);
    if (i === 20) game.monsters[0].hp = 0;
    if (i === 55) game.monsters.length = 0;
    game.update();
    const full = game.snapshot().payload;
    const delta = wire(encode(full));
    assert.equal(applyDelta({ ...last, tick: -2 }, delta), null);
    const next = applyDelta(last, delta);
    assert.deepEqual(next, wire(full));
    if (i === 6) assert.equal(last.players[0].equipment.mainHand.durability, 45);
    if (i === 8) assert.deepEqual(next.changes, {});
    if (i === 89) assert.ok(!delta.players && !delta.monsters && !delta.houses && !delta.chat);
    last = next;
    game.world.changes = {};
  }
});

test("late join, private session, reload after restart and idle pause", async t => {
  const fs = await import("node:fs");
  const root=fs.mkdtempSync((await import("node:os")).tmpdir()+"/survival-");
  const file=root+"/world.bin";
  const first=await roomFor(t,file);
  const a=await first.connect("甲");
  a.join();a.prepare();await a.flush();
  first.advance(first.game.countdownLeft+4);
  await a.flush();
  const token=a.of("session")[0].token;
  const p=first.game.players.get(a.id);
  p.hp=61;
  const b=await first.connect("甲");
  b.join();b.prepare();await b.flush();
  first.advance(1);await first.flush();
  assert.equal(first.game.players.size,2);
  assert.equal(b.of("snapshot")[0].players.length,2);
  assert.ok(!JSON.stringify(b.messages).includes(token));
  assert.ok(!b.of("error").length);
  assert.notEqual(p.houseState.cx+","+p.houseState.cy,b.of("snapshot")[0].houses.slice(-1).map(h=>h.cx+","+h.cy)[0]);
  await a.leave();await b.leave();
  const tick=first.game.tick;
  first.advance(100);
  assert.equal(first.game.tick,tick);
  const second=await roomFor(t,file);
  const c=await second.connect("甲");
  c.send({type:"join",token,sync:DELTA_PROTOCOL});await c.flush();
  second.advance(2);await c.flush();
  const row=second.game.players.get(a.id);
  assert.ok(row.alive && row.connected);
  assert.equal(row.hp,61);
  assert.equal(row.houseState,second.game.world.houses[0]);
  assert.deepEqual(row.inventory,p.inventory);
  assert.equal(c.of("welcome").at(-1).playerId,a.id);
  assert.equal(c.of("delta")[0].baseTick,c.of("snapshot")[0].tick);
  const d=await second.connect("乙");
  d.send({type:"join",token});await d.flush();
  assert.match(d.of("error")[0].message,/在线/);
  await c.leave();await d.leave();
  fs.rmSync(root,{recursive:true});
});
