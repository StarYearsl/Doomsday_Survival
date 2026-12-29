import {quantity} from "/shared/items.js";
import {setupPack} from "./pack.js";
import {survivor} from "./pixel.js";
import {findAction, clockText, inventoryNotice, objective} from "./guidance.js";
import {SURVIVAL, reduction, roundHp, ticks} from "/shared/balance.js";
import { TICK_MS, ClientMsg, DELTA_PROTOCOL, ServerMsg } from "/shared/protocol.js";
import { applyDelta, localTerrain, withChat } from "/shared/sync.js";
import { WorldView } from "./render.js";
import { TILE } from "/shared/terrain.js";

const els = {
  join: document.getElementById("join"),
  lobby: document.getElementById("lobby"),
  play: document.getElementById("play"),
  nameInput: document.getElementById("nameInput"),
  joinBtn: document.getElementById("joinBtn"),
  joinError: document.getElementById("joinError"),
  lobbyStatus: document.getElementById("lobbyStatus"),
  identityList: document.getElementById("identityList"),
  houseChestBtn: document.getElementById("houseChestBtn"),
  supplyChestBtn: document.getElementById("supplyChestBtn"),
  chestResult: document.getElementById("chestResult"),
  loadout: document.getElementById("loadout"),
  houseLoadout: document.getElementById("houseLoadout"),
  supplyLoadout: document.getElementById("supplyLoadout"),
  playerList: document.getElementById("playerList"),
  lobbyError: document.getElementById("lobbyError"),
  board: document.getElementById("board"),
  eraText: document.getElementById("eraText"),
  timeText: document.getElementById("timeText"),
  waveText: document.getElementById("waveText"),
  objective: document.getElementById("objective"),
  radar: document.getElementById("radar"),
  hpBar: document.getElementById("hpBar"),
  hungerBar: document.getElementById("hungerBar"),
  thirstBar: document.getElementById("thirstBar"),
  armorBar: document.getElementById("armorBar"),
  settings: document.getElementById("settings"),
  bagPanel: document.getElementById("bagPanel"),
  bagBtn: document.getElementById("bagBtn"),
  equipSlots: document.getElementById("equipSlots"),
  bagList: document.getElementById("bagList"),
  chatLog: document.getElementById("chatLog"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  actBtn: document.getElementById("actBtn"),
  result: document.getElementById("result"),
  resultTitle: document.getElementById("resultTitle"),
  resultStats: document.getElementById("resultStats"),
  restartBtn: document.getElementById("restartBtn"),
  playError: document.getElementById("playError"),
};

const state = {
  playerId: null,
  joined: false,
  catalog: null,
  lobby: null,
  snapshot: null,
  resync: false,
  tileAt: null,
  applyTerrain: null,
  view: null,
  pendingIdentity: null,
  identitiesReady: false,
};

const held = new Set();
let lastMoveKey = "";
let gathering = null;

function show(screen) {
  if (screen!=="play" && els.settings.open) els.settings.close();
  els.join.classList.toggle("hidden", screen !== "join");
  els.lobby.classList.toggle("hidden", screen !== "lobby");
  els.play.classList.toggle("hidden", screen !== "play");
}

function send(payload) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

let roleCode;
const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);

socket.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.type === ServerMsg.WELCOME) state.playerId = msg.payload.playerId;
  if (msg.type === "session") {
    roleCode = msg.payload.token;
    document.getElementById("restoreCode").value = "";
    localStorage.setItem("survivor:"+msg.payload.name,roleCode);
    localStorage.setItem("lastSurvivor",msg.payload.name);
  }
  if (msg.type === ServerMsg.WELCOME && msg.payload.resumed) state.joined = true;
  if (msg.type === ServerMsg.ERROR) {
    gathering = null;
    if (!state.joined) els.joinError.textContent = msg.payload.message;
    else if (els.play.classList.contains("hidden")) els.lobbyError.textContent = msg.payload.message;
    else notify(msg.payload.message);
    state.pendingIdentity = null;
  }
  if (msg.type === ServerMsg.CHEST) renderChest(msg.payload);
  if (msg.type === ServerMsg.CHAT) {
    state.snapshot = withChat(state.snapshot, msg.payload);
    appendChat(msg.payload);
  }
  if (msg.type === ServerMsg.START) onStart(msg.payload);
  if (msg.type === ServerMsg.ENDED) {
    if (!state.joined) return;
    els.settings.close();
    els.result.classList.remove("hidden");
    els.resultTitle.textContent = msg.payload.reason;
  }
  if (msg.type === ServerMsg.LOBBY) onLobby(msg.payload);
  if (msg.type === ServerMsg.SNAPSHOT) {
    state.resync = false;
    onSnapshot(msg.payload);
  }
  if (msg.type === ServerMsg.DELTA && !state.resync) {
    const snapshot = applyDelta(state.snapshot, msg.payload);
    if (snapshot) onSnapshot(snapshot);
    else {
      state.resync = true;
      send({ type: ClientMsg.RESYNC });
    }
  }
});

const network = document.querySelector("#network");
els.joinBtn.disabled = true;
els.nameInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.isComposing) els.joinBtn.click();
});
socket.addEventListener("close", () => {
  show("join");
  network.textContent = "连接已断开";
  els.joinBtn.disabled = false;
  els.joinBtn.textContent = "重新连接";
  els.joinBtn.onclick = () => location.reload();
});
els.nameInput.value = localStorage.getItem("lastSurvivor") || "";
els.joinBtn.addEventListener("click", () => {
  const name = els.nameInput.value.trim() || "幸存者";
  els.joinError.textContent = "";
  const code = document.getElementById("restoreCode").value.trim();
  send({ type: ClientMsg.JOIN, name, token:code || localStorage.getItem("survivor:"+name),
    restore:!!code, sync: DELTA_PROTOCOL });
});

els.houseChestBtn.addEventListener("click", () => send({ type: ClientMsg.OPEN_CHEST, kind: "house" }));
els.supplyChestBtn.addEventListener("click", () => send({ type: ClientMsg.OPEN_CHEST, kind: "supply" }));
const pack=setupPack({state,send,selfPlayer,itemSpec,itemName,identityName,notify,stopMoving});
els.restartBtn.addEventListener("click", () => send({ type: ClientMsg.RESTART }));
els.actBtn.addEventListener("click", () => act());

function openSettings(){
  if (els.settings.open || !els.result.classList.contains("hidden")) return;
  stopMoving();
  pack.close();
  pack.build(null);
  els.chatInput.blur();
  els.settings.showModal();
}
document.getElementById("settingsBtn").onclick=openSettings;
document.getElementById("backupCode").onclick=()=>{
  if (roleCode) window.prompt("请私下保存角色码。持有者可以登录你的角色，请勿分享。",roleCode);
};
document.getElementById("exitGame").onclick=()=>{
  if (!window.confirm("确定下线？用本浏览器和原昵称可继续。倒地倒计时不会暂停。")) return;
  socket.close(1000, "quit");
  location.reload();
};
for (const toggle of els.settings.querySelectorAll("[data-panel]")) {
  const panel=document.getElementById(toggle.dataset.panel);
  const key="survival.show."+panel.id;
  try { toggle.checked=localStorage.getItem(key)!=="false"; } catch {}
  panel.classList.toggle("hidden",!toggle.checked);
  toggle.onchange=()=>{
    panel.classList.toggle("hidden",!toggle.checked);
    try { localStorage.setItem(key,String(toggle.checked)); } catch {}
    if (toggle.checked && panel.id==="chatLog") panel.scrollTop=panel.scrollHeight;
  };
}

window.addEventListener("blur", stopMoving);
function stopMoving(){
  gathering = null;
  held.clear();
  pushMove();
}

document.querySelectorAll(".move-pad [data-dx]").forEach((button) => {
  const key = `${button.dataset.dx},${button.dataset.dy}`;
  const start = (event) => {
    event.preventDefault();
    held.add(key);
    pushMove();
  };
  const end = () => {
    held.delete(key);
    pushMove();
  };
  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerup", end);
  button.addEventListener("pointerleave", end);
  button.addEventListener("pointercancel", end);
});

els.chatInput.addEventListener("focus", stopMoving);
els.chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  send({ type: ClientMsg.CHAT, text: els.chatInput.value });
  els.chatInput.value = "";
  els.chatInput.blur();
});

window.addEventListener("keydown", (event) => {
  if (els.play.classList.contains("hidden") || !els.result.classList.contains("hidden")) return;
  if (els.settings.open) {
    if (event.key==="Escape") {
      event.preventDefault();
      if (!event.repeat) els.settings.close();
    }
    return;
  }
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (event.repeat) return;
    if (event.target===els.chatInput) els.chatInput.blur();
    else if (pack.opened()) pack.close();
    else if (state.build) pack.build(null);
    else openSettings();
    return;
  }
  if (event.key==="Tab" && event.target!==els.chatInput) {
    event.preventDefault();
    if (!event.repeat) pack.opened()?pack.close():els.bagBtn.click();
    return;
  }
  if (event.target.matches("input, select, textarea")) return;
  if (pack.opened())return;
  if (event.code==="KeyB" && !event.repeat) {document.querySelector("#buildBtn").click();return;}
  if (/^[1-5]$/.test(event.key) || event.code==="KeyF") {
    event.preventDefault();
    if (!event.repeat) {
      if (event.code==="KeyF") pack.useQuick();
      else pack.selectQuick(Number(event.key)-1);
    }
    return;
  }
  if (event.key === "Enter") { event.preventDefault(); stopMoving(); els.chatInput.focus(); }
  const moveKey = movementKey(event);
  if (moveKey) {
    event.preventDefault();
    held.add(moveKey);
    pushMove();
  }
  if (event.code === "Space" || event.code === "KeyE") {
    event.preventDefault();
    if (!event.repeat) act(event.code);
  }
});

function movementKey(event) {
  if (/^Key[WASD]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  return event.key.startsWith("Arrow") ? event.key : null;
}

window.addEventListener("keyup", (event) => {
  if (event.code === gathering?.code) gathering = null;
  if (held.delete(movementKey(event))) pushMove();
});

function currentVector() {
  let vx = 0;
  let vy = 0;
  if (held.has("a") || held.has("ArrowLeft") || held.has("-1,0")) vx -= 1;
  if (held.has("d") || held.has("ArrowRight") || held.has("1,0")) vx += 1;
  if (held.has("w") || held.has("ArrowUp") || held.has("0,-1")) vy -= 1;
  if (held.has("s") || held.has("ArrowDown") || held.has("0,1")) vy += 1;
  return { vx, vy };
}

function pushMove() {
  if (!selfPlayer()?.alive || els.play.classList.contains("hidden")) return;
  const vec = currentVector();
  const key = `${vec.vx},${vec.vy}`;
  if (key === lastMoveKey) return;
  lastMoveKey = key;
  send({ type: ClientMsg.MOVE, vx: vec.vx, vy: vec.vy });
}

function onLobby(lobby) {
  state.lobby = lobby;
  const inMatch = lobby.players.some((player) => player.id === state.playerId);
  state.joined = inMatch;
  if (!inMatch) {
    const busy = ["playing", "ended"].includes(lobby.phase);
    els.joinBtn.disabled = lobby.phase === "ended" || lobby.players.length >= lobby.maxPlayers;
    network.textContent = "●　已连接　 /　" + lobby.players.length + " / " + lobby.maxPlayers + " 人　 ·　" + (busy ? "对局中" : "全员备齐后 " + lobby.countdownSeconds + " 秒出发");
    els.joinError.textContent = "";
    show("join");
    els.joinBtn.textContent = lobby.phase === "playing" ? "继续角色 / 加入世界 →" : "进入集结大厅 →";
    if (lobby.phase === "ended") els.joinError.textContent = "等待幸存者重开世界";
    return;
  }
  if (lobby.phase === "playing" || lobby.phase === "ended") return;
  if (state.snapshot) {
    held.clear();
    gathering = null;
    state.snapshot = state.tileAt = state.applyTerrain = null;
    state.pendingIdentity = null;
    state.view?.clearActors();
    els.chatInput.value = "";
    els.chestResult.textContent = "";
    els.result.classList.add("hidden");
    els.resultStats.textContent = "";
  }
  els.lobbyError.textContent="";
  show("lobby");
  const status = els.lobbyStatus;
  const counting = lobby.phase === "countdown";
  status.classList.toggle("counting", counting);
  status.classList.toggle("urgent", counting && lobby.countdown <= 5);
  if (counting && status.querySelector("strong")?.textContent !== String(lobby.countdown)) {
    const digits = document.createElement("strong");
    digits.textContent = lobby.countdown;
    status.replaceChildren("全员就绪", digits, "秒后出发");
  } else if (!counting) {
    status.textContent = lobby.late ? "选择身份并开启两个宝箱，立即进入当前世界。" : "选择身份，打开住所宝箱和物资宝箱。全员完成后倒计时开始。";
  }
  ensureIdentities(lobby);
  updateIdentityState(lobby);
  document.querySelector("#roster").textContent = "同行者　" + lobby.players.length + " / " + lobby.maxPlayers;
  els.playerList.replaceChildren(...lobby.players.map(p => {
    const li = document.createElement("li");
    li.textContent = [p.name + (p.id === state.playerId ? "（你）" : ""), identityName(p.identityId), p.houseName || "待抽住所", p.ready ? "已就绪" : "准备中"].join("　·　");
    return li;
  }));
  const me = lobby.players.find((player) => player.id === state.playerId);
  els.houseChestBtn.disabled = !me?.identityId || Boolean(me.house);
  els.supplyChestBtn.disabled = !me?.identityId || Boolean(me.supplies);
  els.houseChestBtn.textContent = me.house ? "✓　" + me.house.name : "打开住所宝箱";
  els.supplyChestBtn.textContent = me.supplies ? "✓　物资已领取" : "打开物资宝箱";
  renderLoadout(me);
}

function ensureIdentities(lobby) {
  if (state.identitiesReady) return;
  els.identityList.innerHTML = "";
  for (const identity of lobby.identities) {
    const button = document.createElement("button");
    button.className = "identity-card";
    button.dataset.identityId = identity.id;
    const {strength, agility, vision} = identity.stats;
    button.innerHTML = `<strong>${identity.name}</strong><small>${identity.desc}</small><em>生命 ${identity.maxHp}<br>力 ${strength}　敏 ${agility}　视 ${vision}</em>`;
    button.prepend(survivor({identityId:identity.id}));
    button.addEventListener("click", () => {
      const me = state.lobby.players.find(p => p.id === state.playerId);
      if (me.identityId === identity.id || state.pendingIdentity) return;
      if ((me.house || me.supplies) && !confirm("切换身份后需要重新开箱和倒计时。住所不变，物资随身份调整，切回原身份仍是原来的奖励。确定切换？")) return;
      els.chestResult.textContent = "";
      state.pendingIdentity = identity.id;
      updateIdentityState(state.lobby);
      send({ type: ClientMsg.SELECT_IDENTITY, identityId: identity.id });
    });
    els.identityList.append(button);
  }
  state.identitiesReady = true;
}

function updateIdentityState(lobby) {
  if (!lobby) return;
  const me = lobby.players.find((player) => player.id === state.playerId);
  const selected = state.pendingIdentity || me?.identityId;
  if (me?.identityId && me.identityId === state.pendingIdentity) state.pendingIdentity = null;
  for (const button of els.identityList.querySelectorAll(".identity-card")) {
    button.setAttribute("aria-pressed", button.dataset.identityId === selected);
    button.classList.toggle("active", button.dataset.identityId === selected);
  }
}

function renderLoadout(me) {
  if (!me?.house && !me?.supplies) {
    els.loadout.classList.add("hidden");
    return;
  }
  els.loadout.classList.remove("hidden");
  if (me.house) {
    els.houseLoadout.innerHTML = `${me.house.name}<br>防护 ${me.house.defense} · 安全区 ${me.house.safeRadius} 格 · 耐久 ${me.house.maxDurability}`;
  } else {
    els.houseLoadout.textContent = "尚未抽取住所";
  }
  const totals = new Map();
  for (const id of me.startItems || []) {
    totals.set(id, (totals.get(id)||0)+1);
  }
  const items = Array.from(totals,([id,n])=>itemNameById(id)+"（身份自带） "+quantity(itemSpec(id),n));
  totals.clear();
  for (const row of me.supplies || []) totals.set(row.itemId,(totals.get(row.itemId)||0)+row.count);
  for (const [id,n] of totals) items.push(itemNameById(id)+" "+quantity(itemSpec(id),n));
  els.supplyLoadout.innerHTML = items.length ? items.map((text) => `<li>${text}</li>`).join("") : "<li>尚未抽取物资</li>";
}

function renderChest(payload) {
  if (payload.kind === "house") {
    els.chestResult.textContent = `住所宝箱：${payload.result.name}，防护 ${payload.result.defense}，安全区 ${payload.result.safeRadius} 格`;
  } else {
    els.chestResult.textContent = "物资宝箱："+payload.result.map(row=>row.name+" "+quantity(itemSpec(row.itemId),row.count)).join("、");
  }
}

function onStart(payload) {
  if (!state.joined) return;
  state.snapshot = null;
  state.resync = false;
  gathering = null;
  held.clear();
  lastMoveKey = "0,0";
  radarCache.valid=false;
  state.view?.clearActors();
  els.chatLog.replaceChildren();
  pack.close();pack.build(null);pack.resetQuick();
  Object.assign(state, localTerrain(payload));
  show("play");
  els.result.classList.add("hidden");
  els.playError.textContent = "";
  if (!state.view) {
    state.view = new WorldView(els.board);

    els.board.addEventListener("click", (event) => {
      const me = selfPlayer();
      if (!me?.alive || event.button!==0) return;
      if (pack.opened()) {pack.close();return;}
      if (state.build) {
        const hit = state.view.pickGround(event);
        if (!hit) return;
        send({type:ClientMsg.BUILD,x:hit.tileX,y:hit.tileY,kind:state.build});
        return;
      }
      send({type:ClientMsg.ATTACK,angle:state.view.aim(event)});
    });
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!els.play.classList.contains("hidden")) { state.view.update(dt); state.view.render(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  state.view.resize();
}

function onSnapshot(snapshot) {
  if (!state.joined) {
    show("join");
    if (snapshot.phase === "playing" || snapshot.phase === "ended") {
      els.joinError.textContent = "本局已经开始";
    }
    return;
  }
  if (snapshot.phase === "lobby" || snapshot.phase === "countdown") return;
  const before = selfPlayer();
  const previous = state.snapshot;
  if (state.applyTerrain(snapshot.changes, snapshot.tiles)) radarCache.valid = false;
  delete snapshot.tiles;
  snapshot.tileAt=state.tileAt;
  state.snapshot = snapshot;
  state.view?.syncActors(snapshot,state.playerId);
  const me = selfPlayer();
  if (!me) return;
  if (!me.alive && before?.alive) {
    stopMoving();
    pack.close();
    pack.build(null);
  }
  const house = snapshot.houses.find(row => row.ownerId === me.id && !row.built);
  guide(me, house, snapshot, before, previous);
  pack.update(me);
  els.result.classList.toggle("hidden", snapshot.phase !== "ended");
  if (snapshot.phase === "ended") {
    const cause = me.lastDamage ? "倒下原因 · " + me.lastDamage : "";
    const day = me.survivedNights == null ? snapshot.day : me.survivedNights + 1;
    setText(els.resultStats, "第 " + day + " 天　击杀 " + me.kills + "　" + cause);
  }
}

function itemSpec(itemId) {
  return state.items?.get(itemId);
}

function itemNameById(itemId) {
  return itemSpec(itemId)?.name || itemId;
}

function itemName(item) {
  const spec = itemSpec(item.itemId);
  const dura = item.maxDurability ? ` ${Math.ceil(item.durability)}/${item.maxDurability}` : "";
  return `${spec?.name || item.itemId} ${quantity(spec,item.count)}${dura}`;
}

function identityName(id) {
  return state.catalog?.identities.find((row) => row.id === id)?.name || "未选身份";
}

function selfPlayer() {
  return state.snapshot?.players.find((player) => player.id === state.playerId);
}

function appendChat(entry) {
  const line = document.createElement("div");
  line.textContent = `${entry.from}：${entry.text}`;
  els.chatLog.append(line);
  while (els.chatLog.childElementCount > 40) els.chatLog.firstChild.remove();
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

async function boot() {
  state.catalog = await fetch("/api/catalog").then((res) => res.json());
  state.items = new Map(state.catalog.items.map(item => [item.id,item]));
  const maxArmor = {};
  for (const item of state.catalog.items) {
    if (item.armor) maxArmor[item.slot] = Math.max(maxArmor[item.slot] || 0, item.armor);
  }
  els.armorBar.max = Object.values(maxArmor).reduce((a,b) => a+b, 0);
  if (state.lobby && state.joined) renderLoadout(state.lobby.players.find(p=>p.id===state.playerId));
}

boot();

let noticeTimer;
function notify(text) {
  clearTimeout(noticeTimer);
  els.playError.textContent = text;
  noticeTimer = setTimeout(() => els.playError.textContent = "",2200);
}

function actionFor(me) {
  return findAction(me, state.snapshot, itemSpec(me.equipment.mainHand?.itemId), itemSpec);
}

function act(code) {
  if (state.build) { pack.build(null); return; }
  const me = selfPlayer();
  if (!me?.alive || pack.opened()) return;
  const target = actionFor(me);
  if (!target) return notify("靠近松树、果丛、石堆、水边或家门再行动");
  if (target.revive) return send({type:ClientMsg.REVIVE,targetId:target.revive});
  if (target.full) return els.bagBtn.click();
  if (target.dropId) return send({type:ClientMsg.PICKUP,id:target.dropId});
  if (code && (target.resource === TILE.FOREST || target.resource === TILE.WATER)) {
    gathering = { ...target, code, next: state.snapshot.tick + ticks(SURVIVAL.gatherDelay) };
  }
  send({ type: ClientMsg.INTERACT, x: target.x, y: target.y, targetId: target.targetId, resource: target.resource });
}

function repeatGather(me, s, action) {
  if (!gathering) return;
  // Holding E only repeats the original resource. It cannot spend materials,
  // attack a new target or run over into the next tree.
  if (state.build || !me.alive || action?.resource !== gathering.resource ||
      action.x !== gathering.x || action.y !== gathering.y) {
    gathering = null;
    return;
  }
  if (s.tick < Math.max(gathering.next, me.workAt)) return;
  gathering.next = s.tick + ticks(SURVIVAL.gatherDelay);
  send({ type: ClientMsg.INTERACT, x: action.x, y: action.y, resource: action.resource });
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function meter(el, value, low) {
  if (el.value !== value) el.value = value;
  const label = el.parentNode;
  const shown = String(Math.ceil(value));
  if (label.dataset.value !== shown) label.dataset.value = shown;
  label.classList.toggle("low", low);
}

function guide(me, home, s, before, previous) {
  const { seconds, time, wave, era } = clockText(s);
  setText(els.eraText, era);
  setText(els.timeText, time);
  setText(els.waveText, wave);
  if (els.hpBar.max !== me.maxHp) els.hpBar.max = me.maxHp;
  meter(els.hpBar, me.hp, me.hp <= me.maxHp * .3);
  meter(els.hungerBar, me.hunger, me.hunger <= SURVIVAL.low);
  meter(els.thirstBar, me.thirst, me.thirst <= SURVIVAL.low);
  meter(els.armorBar, me.armor, false);
  if (me.armor !== before?.armor) els.armorBar.title = "野怪减伤 " + Math.round(reduction(me.armor)*100) + "%";
  const action = actionFor(me);
  repeatGather(me, s, action);
  state.view.focus = pack.opened() ? null : action;
  setText(els.actBtn, state.build ? "结束建造" : (action?.label || "行动") + " [E]");
  els.actBtn.classList.toggle("working", !action?.targetId && me.workAt > s.tick);
  const goal = objective(me, s, home, seconds, state.build, state.view.hover, itemSpec);
  setText(els.objective, goal.text);
  els.objective.classList.toggle("urgent", goal.urgent);

  if (before) {
    const gains = inventoryNotice(me, before, itemSpec);
    const oldHome = previous.houses.find(h => h.id === home.id);
    const hit = me.swing?.tick !== before.swing?.tick && me.swing?.hit;
    if (hit?.killed) gains.unshift("击倒 " + hit.name);
    if (s.drops.some(d=>d.ownerId===me.id && !previous.drops.some(prev=>prev.id===d.id))) {
      gains.push("背包已满 · 战利品保留 "+SURVIVAL.lootSeconds+" 秒，靠近按 E 拾取");
    }
    if (gains.length) notify(gains.join("　"));
    else if (home.durability > oldHome?.durability) notify("住所耐久 +" + (home.durability - oldHome.durability));
    else if (me.alive && s.day > previous.day) notify("守过第 " + previous.day + " 夜");
    else if (me.hp < before.hp && me.lastDamage !== s.minor.name) notify(me.lastDamage + "　生命 −" + roundHp(before.hp - me.hp));
    else if (me.consumeAt > before.consumeAt) {
      const changes = [["hp","生命"],["hunger","饱食"],["thirst","饮水"]]
        .filter(([key]) => me[key] > before[key]).map(([key,label]) => label + " +" + roundHp(me[key] - before[key]));
      if (changes.length) notify(changes.join("　"));
    }
  }
  if ((s.tick % 4 === 0 || !before) && !els.radar.classList.contains("hidden")) drawRadar(s,me);
}

const radarCache = { valid: false, layer: document.createElement("canvas") };
radarCache.layer.width = radarCache.layer.height = 160;

function drawRadar(s,me) {
  const ctx = els.radar.getContext("2d");
  const scale=2, cx=Math.round(me.x), cy=Math.round(me.y);
  if (!radarCache.valid || cx !== radarCache.x || cy !== radarCache.y) {
    const base = radarCache.layer.getContext("2d");
    base.fillStyle="#152526";
    base.fillRect(0,0,160,160);
    const colors={1:"#396044",2:"#4585ab",6:"#c68b51",7:"#99ac54",8:"#878aa2"};
    for(let y=-40;y<40;y++)for(let x=-40;x<40;x++){
      const color=colors[s.tileAt(cx+x,cy+y)];
      if(color){base.fillStyle=color;base.fillRect(80+x*scale,80+y*scale,scale,scale);}
    }
    Object.assign(radarCache,{valid:true,x:cx,y:cy});
  }
  ctx.drawImage(radarCache.layer,0,0);
  function dot(x,y,color,r,pin=false) {
    const dx=(x-cx)*scale,dy=(y-cy)*scale;
    const extent=Math.max(Math.abs(dx),Math.abs(dy));
    if(extent>74 && !pin)return;
    const factor=74/Math.max(74,extent);
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.arc(80+dx*factor,80+dy*factor,r,0,Math.PI*2);
    ctx.fill();
  }
  for (const h of s.houses) dot(h.cx,h.cy,h.ownerId===me.id?"#ffbc54":"#85eabd",5,h.ownerId===me.id&&!h.built);
  for (const d of s.drops) if (d.ownerId===me.id) dot(d.x,d.y,"#ffe6ad",3);
  for (const m of s.monsters) if (Math.hypot(m.x-me.x,m.y-me.y)<=me.vision) dot(m.x,m.y,"#ff6258",2);
  for (const p of s.players) if (p.downUntil) dot(p.x,p.y,"#ff5454",4,true); else if (p.alive) dot(p.x,p.y,p.id===me.id?"white":p.team && p.team===me.team?"cyan":"#c7aaff",2.8,!!p.team && p.team===me.team);
}
