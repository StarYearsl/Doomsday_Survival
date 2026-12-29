import { cleanOffers, cooperate, construct } from "./cooperation.js";
import { attack } from "../shared/items.js";
import { HOUSING, SURVIVAL, attackDelay, blueprintChance, clamp, damageTaken, moveSpeed, reach, salvageYield, sight, ticks, totalCount } from "../shared/balance.js";
import { attackTarget, canHit, clearLine } from "../shared/combat.js";
import { monsterStats, nightWaves, siegeSpot } from "./encounters.js";
import { availableStats, consume, dealDamage, metabolism, spendStat } from "./survival.js";
import crypto from "node:crypto";
import {
  CAPACITY,
  CHAT_HISTORY,
  ClientMsg,
  EquipSlot,
  MAX_PLAYERS,
  Phase,
  ServerMsg,
  TICK_MS,
} from "../shared/protocol.js";
import { eras, identities, identityById, itemById, monsterById, blueprints } from "./data.js";
import { chestRolls, rollHouse, rollSupply } from "./loot.js";
import {
  TILE,
  createWorld,
  deplete,
  dist,
  findPath,
  houseAt,
  inBounds,
  setTile,
  canStand,
  isSafeTile,
  isWalkable,
  neighbors,
  regrow,
  slideMove,
  tileAt,
  tileIndex,
} from "./world.js";

const DAY_SECONDS = Number(process.env.DAY_SECONDS) || 300;
const NIGHT_SECONDS = Number(process.env.NIGHT_SECONDS) || 60;
const COUNTDOWN_SECONDS = Number(process.env.COUNTDOWN_SECONDS) || 30;
const TICKS_PER_SEC = Math.round(1000 / TICK_MS);
const INV_SIZE = CAPACITY;
const PLAYER_RADIUS = 0.28;
const MONSTER_RADIUS = 0.3;

function uid() {
  return crypto.randomBytes(4).toString("hex");
}

function makeItem(itemId, count = 1) {
  const spec = itemById[itemId];
  return {
    uid: uid(),
    itemId,
    count,
    durability: spec.durability || 0,
    maxDurability: spec.durability || 0,
  };
}

export class Game {
  constructor(broadcast, { random = Math.random, seed } = {}) {
    this.broadcast = broadcast;
    this.random = random;
    this.seed = seed;
    this.resetToLobby();
  }

  resetToLobby() {
    this.phase = Phase.LOBBY;
    this.players = new Map();
    this.world = null;
    this.monsters = [];
    this.drops = [];
    this.waves = [];
    this.waveIndex = 0;
    this.offers = [];
    this.tick = 0;
    this.countdownLeft = 0;
    this.day = 1;
    this.timeOfDay = 0;
    this.isNight = false;
    this.majorIndex = 0;
    this.minorIndex = 0;
    this.majorDaysLeft = eras.major[0].days;
    this.chatLog = [];
    this.endedReason = "";
  }

  addPlayer(id, name) {
    if (this.phase !== Phase.LOBBY && this.phase !== Phase.COUNTDOWN) {
      throw new Error("本局已经开始");
    }
    if (this.players.size >= MAX_PLAYERS) throw new Error("本局已满 6 人");
    const player = {
      id,
      name: String(name || "幸存者").slice(0, 12),
      identityId: null,
      house: null,
      supplies: null,
      chestRolls: { house: [], supply: [] },
      ready: false,
      x: 0,
      y: 0,
      hp: 100,
      maxHp: 100,
      hunger: 100,
      thirst: 100,
      stats: { strength: 5, agility: 5, vision: 5 },
      downUntil: 0, sleeping: false, work: null,
      statPoints: {strength:0, agility:0, vision:0},
      recipes: [],
      blueprintMisses: 0,
      missedLoot: 0,
      kills: 0,
      survivedNights: 0,
      team: null,
      inventory: [],
      equipment: {
        helmet: null,
        armor: null,
        legs: null,
        boots: null,
        mainHand: null,
        offHand: null,
      },
      alive: true,
      connected: true,
      houseState: null,
      vx: 0,
      vy: 0,
      moveTarget: null,
      path: [],
      attackCd: 0,
      workAt: 0,
      consumeAt: 0,
      lastDamageAt: -Infinity,
      gatherBonus: 0,
      repairBonus: 0,
      rangedBonus: 0,
    };
    this.players.set(id, player);
    if (this.phase === Phase.COUNTDOWN) this.phase = Phase.LOBBY;
    this.countdownLeft = 0;
    return player;
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return;
    if (this.phase === Phase.LOBBY || this.phase === Phase.COUNTDOWN) {
      this.players.delete(id);
      if (!this.players.size) this.resetToLobby();
      else this.maybeCountdown();
      return;
    }
    player.connected = false;
    player.vx = player.vy = 0;
    player.path = [];
    player.moveTarget = player.work = null;
    player.sleeping = player.alive;
    player.alive = false;
    cleanOffers(this);
    const anyoneOnline = [...this.players.values()].some((row) => row.connected);
    if (!anyoneOnline && this.phase === Phase.ENDED) this.resetToLobby();
    else if (this.phase === Phase.PLAYING) this.checkEnd();
  }

  handle(id, msg) {
    const player = this.players.get(id);
    if (!player) throw new Error("尚未加入");
    switch (msg.type) {
      case ClientMsg.REVIVE: {
        this.assertPlaying(player);
        const target = this.players.get(msg.targetId);
        if (!target || !(target.downUntil > this.tick) || target.alive ||
            dist(player.x,player.y,target.x,target.y) > SURVIVAL.reach ||
            !clearLine(this.tile, player, target)) throw new Error("请靠近倒地的幸存者");
        target.downUntil = 0;
        target.hp = Math.ceil(target.maxHp * 0.3);
        target.lastDamageAt = this.tick;
        target.alive = target.connected;
        target.sleeping = !target.connected;
        this.animate(player, "revive", target.x, target.y);
        return;
      }
      case ClientMsg.SOCIAL:
        this.assertPlaying(player);
        return cooperate(this,player,msg);
      case ClientMsg.CRAFT:
        this.assertPlaying(player);
        return this.craft(player,msg.itemId);
      case ClientMsg.RECYCLE:
        this.assertPlaying(player);
        return this.recycle(player, msg);
      case ClientMsg.PICKUP:
        this.assertPlaying(player);
        return this.pickup(player, msg.id);
      case ClientMsg.ATTACK:
        this.assertPlaying(player);
        return this.swing(player,msg.angle);
      case ClientMsg.SKILL:
        this.assertPlaying(player);
        return spendStat(player, msg.stat);
      case ClientMsg.BUILD:
        this.assertPlaying(player);
        construct(this,player,msg);
        return this.animate(player, "build", msg.x, msg.y);
      case ClientMsg.ORDER: {
        this.assertPlaying(player);
        const i=player.inventory.findIndex(item=>item.uid===msg.uid);
        if (!Number.isInteger(msg.index) || msg.index<0 || msg.index>=CAPACITY) throw new Error("物品位置已改变");
        const other=player.inventory.find(item=>item.cell===msg.index);
        if (i<0) {
          const slot=Object.values(EquipSlot).find(key=>player.equipment[key] && player.equipment[key].uid===msg.uid);
          if (!slot) throw new Error("物品位置已改变");
          if (!other) return this.unequipItem(player,slot,msg.index);
          if (itemById[other.itemId].slot!==slot) throw new Error("目标格物品与装备栏不匹配");
          return this.equipItem(player,other.uid);
        }
        if (other) other.cell=player.inventory[i].cell;
        player.inventory[i].cell=msg.index;
        return;
      }
      case ClientMsg.SELECT_IDENTITY:
        return this.selectIdentity(player, msg.identityId);
      case ClientMsg.OPEN_CHEST:
        return this.openChest(player, msg.kind);
      case ClientMsg.MOVE:
        return this.queueMove(player, msg);
      case ClientMsg.INTERACT:
        return this.interact(player, msg.x, msg.y, msg.targetId, msg.resource);
      case ClientMsg.USE_ITEM:
        return this.useItem(player, msg.uid);
      case ClientMsg.EQUIP:
        return this.equipItem(player, msg.uid);
      case ClientMsg.UNEQUIP:
        return this.unequipItem(player, msg.slot);
      case ClientMsg.CHAT:
        return this.chat(player, msg.text);
      case ClientMsg.RESTART:
        return this.restart();
      default:
        throw new Error("未知指令");
    }
  }

  selectIdentity(player, identityId) {
    if (identityId && player.identityId === identityId) return;
    this.assertLobby(player);
    const identity = Object.hasOwn(identityById,identityId) && identityById[identityId];
    if (!identity) throw new Error("没有这个身份");
    this.phase = Phase.LOBBY;
    this.countdownLeft = 0;
    player.identityId = identity.id;
    player.maxHp = identity.maxHp;
    player.hp = identity.maxHp;
    player.stats = { ...identity.stats };
    player.gatherBonus = identity.gatherBonus || 0;
    player.repairBonus = identity.repairBonus || 0;
    player.rangedBonus = identity.rangedBonus || 0;
    player.statPoints = { strength:1, agility:1, vision:identity.extraVision || 0 };
    player.inventory = [];
    for (const id of identity.startItems) this.addItem(player, id, 1);
    player.house = null;
    player.supplies = null;
    this.maybeCountdown();
  }

  openChest(player, kind) {
    this.assertLobby(player);
    if (!player.identityId) throw new Error("先选择身份");
    if (kind === "house") {
      if (player.house) throw new Error("住所宝箱已经打开");
      player.house = rollHouse(chestRolls(player, kind, this.random));
      this.maybeCountdown();
      return { kind, result: player.house };
    }
    if (kind === "supply") {
      if (player.supplies) throw new Error("物资宝箱已经打开");
      player.supplies = rollSupply(identityById[player.identityId], chestRolls(player, kind, this.random));
      for (const drop of player.supplies) this.addItem(player, drop.itemId, drop.count);
      this.maybeCountdown();
      return { kind, result: player.supplies };
    }
    throw new Error("未知宝箱");
  }

  assertLobby(player) {
    if (this.phase !== Phase.LOBBY && this.phase !== Phase.COUNTDOWN) {
      throw new Error("现在不能进行大厅操作");
    }
    player.ready = Boolean(player.identityId && player.house && player.supplies);
  }

  maybeCountdown() {
    const list = [...this.players.values()];
    if (!list.length) return;
    const allReady = list.every((player) => player.identityId && player.house && player.supplies);
    if (allReady && (this.phase === Phase.LOBBY || this.phase === Phase.COUNTDOWN)) {
      this.phase = Phase.COUNTDOWN;
      if (!this.countdownLeft) this.countdownLeft = COUNTDOWN_SECONDS * TICKS_PER_SEC;
    }
  }

  startMatch() {
    const list = [...this.players.values()];
    this.world = createWorld(list, this.seed);
    this.tile = (x,y) => tileAt(this.world, x, y);
    this.monsters = [];
    this.tick = 0;
    this.day = 1;
    this.timeOfDay = 0;
    this.isNight = false;
    this.majorIndex = 0;
    this.minorIndex = 0;
    this.majorDaysLeft = eras.major[0].days;
    this.phase = Phase.PLAYING;
    this.countdownLeft = 0;
    this.spawnDayMonsters();
    this.broadcast({ type: ServerMsg.START, payload: this.startPayload() });
    // START includes all initial overrides. Only subsequent edits go in frames.
    this.world.changes = {};
  }

  restart() {
    if (this.phase !== Phase.ENDED) throw new Error("本局尚未结束");
    const names = [...this.players.values()].map((player) => ({ id: player.id, name: player.name, connected: player.connected, token: player.token }));
    this.resetToLobby();
    for (const row of names) {
      if (row.connected) this.addPlayer(row.id, row.name).token = row.token;
    }
  }

  queueMove(player, msg) {
    this.assertPlaying(player);
    if (typeof msg.vx === "number" || typeof msg.vy === "number") {
      player.vx = clamp(Number(msg.vx) || 0, -1, 1);
      player.vy = clamp(Number(msg.vy) || 0, -1, 1);
      player.moveTarget = null;
      player.path = [];
      return;
    }
    if (Number.isInteger(msg.dx) || Number.isInteger(msg.dy)) {
      player.vx = clamp(Number(msg.dx) || 0, -1, 1);
      player.vy = clamp(Number(msg.dy) || 0, -1, 1);
      player.moveTarget = null;
      player.path = [];
      return;
    }
    const tx = Number(msg.x);
    const ty = Number(msg.y);
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !inBounds(Math.round(tx),Math.round(ty))) throw new Error("目标位置无效");
    if (!isWalkable(this.world,Math.round(tx),Math.round(ty))) throw new Error("请选择可通行的地面");
    player.vx = 0;
    player.vy = 0;
    player.moveTarget = canStand(this.world,tx,ty,PLAYER_RADIUS)
      ? {x:tx,y:ty} : {x:Math.round(tx),y:Math.round(ty)};
    if (!this.routePlayer(player)) throw new Error("目标不可达，请选一块陆地");
  }

  routePlayer(player) {
    const {x:tx,y:ty} = player.moveTarget;
    const path = findPath(this.world, tileIndex(player.x), tileIndex(player.y), tileIndex(tx), tileIndex(ty), {partial:true});
    player.path = path.map(([x, y]) => ({ x, y }));
    if (tileIndex(player.x) === tileIndex(tx) && tileIndex(player.y) === tileIndex(ty)) {
      player.path = [player.moveTarget];
    } else if (!player.path.length) {
      player.moveTarget = null;
      return false;
    } else {
      const end=player.path.at(-1);
      if (end.x===tileIndex(tx) && end.y===tileIndex(ty)) player.path.push(player.moveTarget);
    }
    return true;
  }

  interact(player, x, y, targetId, resource) {
    this.assertPlaying(player);
    const tx = Number.isFinite(Number(x)) ? tileIndex(Number(x)) : tileIndex(player.x);
    const ty = Number.isFinite(Number(y)) ? tileIndex(Number(y)) : tileIndex(player.y);
    if (resource !== undefined) {
      if (dist(player.x, player.y, tx, ty) > SURVIVAL.reach) throw new Error("离得太远");
      if (this.tick < player.workAt || resource !== this.tile(tx, ty)) return;
      return this.gather(player, tx, ty);
    }
    const weapon = itemById[player.equipment.mainHand?.itemId];
    const targets = targetId ? this.monsters.filter(m => m.id === targetId) :
      this.monsters.filter(m => dist(m.x,m.y,tx,ty) <= 0.85 || dist(m.x,m.y,player.x,player.y) <= 1.2);
    const monster = attackTarget(player, targets, weapon, this.visionOf(player), this.tile);
    if (monster) {
      this.attackMonster(player, monster);
      return;
    }
    if (targetId) return;
    if (dist(player.x, player.y, tx, ty) > SURVIVAL.reach) throw new Error("离得太远");
    if (this.tick < player.workAt) return;
    const house = houseAt(this.world, tx, ty) || this.world.houses.find((row) => row.door.x === tx && row.door.y === ty);
    const owner = this.players.get(house?.ownerId);
    if (house && (owner===player || (player.team && owner?.team===player.team)) && house.durability < house.maxDurability) {
      this.repairHouse(player, house);
      this.animate(player, "repair", tx, ty);
      return;
    }

    if (house && house.ownerId === player.id) {
      if (house.reinforced) throw new Error("住所已加固");
      this.spend(player, "wood", HOUSING.reinforceCost);
      this.animate(player, "repair", tx, ty);
      house.reinforced = true;
      house.maxDurability += HOUSING.reinforceHp;
      house.durability += HOUSING.reinforceHp;
      house.defense += 1;
      player.workAt = this.tick + ticks(SURVIVAL.repairDelay);
      return;
    }
    this.gather(player, tx, ty);
  }

  animate(player, kind, x, y) {
    player.work = {kind, x, y, start:this.tick, until:this.tick + ticks(SURVIVAL.gatherDelay)};
  }

  gather(player, x, y) {
    const tile = tileAt(this.world, x, y);
    const collect = (id, count) => {
      const bag = this.copyBag(player);
      if (this.addItem(bag, id, count)) throw new Error("背包已满，请先腾出物品格");
      player.inventory = bag.inventory;
    };
    if (tile === TILE.WATER) collect("dirty_water", 1);
    else if (tile === TILE.FOREST) {
      collect("wood", 1 + player.gatherBonus);
      const node = this.world.resources[`${x},${y}`] ??= { left: 3 };
      if (this.random() < 0.18) this.giveLoot(player, "berries", 1);
      if (this.random() < 0.14) this.giveLoot(player, "raw_meat", 1);
      if (--node.left <= 0) deplete(this.world, x, y, this.day);
    } else if (tile === TILE.BERRIES || tile === TILE.STONE) {
      if (tile === TILE.BERRIES) collect("berries", this.random() < 0.4 ? 3 : 2);
      else collect("stone", this.random() < 0.4 ? 2 : 1);
      deplete(this.world, x, y, this.day);
    } else throw new Error("这里没有可采集的东西");
    this.animate(player, tile, x, y);
    player.workAt = this.tick + ticks(SURVIVAL.gatherDelay);
  }


  playerTile(player) {
    return { x: tileIndex(player.x), y: tileIndex(player.y) };
  }

  inSafeZone(entity) {
    return isSafeTile(this.world, tileIndex(entity.x), tileIndex(entity.y));
  }

  playerSpeed(player) {
    const major = eras.major[this.majorIndex];
    return moveSpeed(this.agilityOf(player), major) / TICKS_PER_SEC;
  }

  monsterSpeed(monster) {
    return monster.speed / TICKS_PER_SEC;
  }

  stepToward(entity, tx, ty, speed, radius, avoidSafe = false) {
    const dx = tx - entity.x;
    const dy = ty - entity.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.04) return true;
    const step = Math.min(speed, len);
    const next = slideMove(this.world, entity.x, entity.y, (dx / len) * step, (dy / len) * step, radius);
    if (avoidSafe && !this.canRoam(next)) return false;
    entity.x = next.x;
    entity.y = next.y;
    return dist(entity.x, entity.y, tx, ty) < 0.08;
  }

  repairHouse(player, house) {
    const wood = this.findItem(player, "wood");
    const scrap = this.findItem(player, "scrap");
    if (!wood && !scrap) throw new Error("修理需要木材或废铁");
    this.spend(player, wood ? "wood" : "scrap", 1);
    house.durability = clamp(house.durability + HOUSING.repair + player.repairBonus, 0, house.maxDurability);
    player.workAt = this.tick + ticks(SURVIVAL.repairDelay);
  }

  swing(player, angle) {
    if (player.attackCd > 0 || !Number.isFinite(angle)) return;
    const weapon = itemById[player.equipment.mainHand?.itemId];
    const target = attackTarget(player, this.monsters, weapon, this.visionOf(player), this.tile, angle);
    if (target) this.attackMonster(player, target, angle);
    else this.beginSwing(player, angle);
  }

  beginSwing(player, angle, hit) {
    const weapon = player.equipment.mainHand?.itemId;
    const spec = itemById[weapon];
    player.attackCd = ticks(attackDelay(spec));
    player.swing = { tick: this.tick, angle, weapon, hit, duration: player.attackCd, range: reach(spec) };
  }

  attackMonster(player, monster, angle = Math.atan2(monster.y - player.y, monster.x - player.x)) {
    if (player.attackCd > 0 || monster.hp <= 0) return;
    const weapon = player.equipment.mainHand;
    const spec = itemById[weapon?.itemId];
    if (!canHit(player, monster, spec, this.visionOf(player), this.tile)) throw new Error("目标被遮挡或超出范围");
    const damage = Math.min(monster.hp, attack(player.stats.strength, spec, player.rangedBonus));
    monster.hp -= damage;
    this.beginSwing(player, angle, {
      id: monster.id, name: monster.name, x: monster.x, y: monster.y, damage, killed: !monster.hp,
    });
    if (weapon && --weapon.durability <= 0) player.equipment.mainHand = null;
    const counter = monsterById[monster.type]?.retaliate;
    if (!monster.hp) this.rewardKill(player, monster);
    else if (monster.night && counter) {
      monster.retaliateUntil = this.tick + ticks(counter);
      monster.targetId = player.id;
    }
  }
  rewardKill(player,monster) {
    player.kills++;
    const { loot } = monsterById[monster.type] || monsterById.shambler;
    const pick = rows => rows[Math.floor(this.random() * rows.length)];
    const pending = this.drops.filter(d => d.ownerId === player.id).flatMap(d => d.items)
      .filter(i => itemById[i.itemId].kind === "blueprint");
    const unknown = blueprints.filter(bp => !player.recipes.includes(bp.unlock) &&
      !this.findItem(player, bp.id) && !pending.some(i => i.itemId === bp.id));
    const chance = blueprintChance(loot.blueprint, unknown.length && !pending.length ? player.blueprintMisses : 0);
    if (this.random() < chance && blueprints.length) {
      const id = pick(unknown.length ? unknown : blueprints).id;
      // A full bag must not reset the player's increasing chance.
      if (!this.giveLoot(player, id, 1, monster)) player.blueprintMisses = 0;
    } else if (unknown.length && !pending.length) {
      player.blueprintMisses++;
    }
    const stats = availableStats(player);
    if (stats.length && this.random() < loot.stat) player.statPoints[pick(stats)]++;
    const n = loot.min + Math.floor(this.random() * (loot.max - loot.min + 1));
    this.giveLoot(player, pick(loot.materials), n, monster);
  }

  copyBag(player) {
    return { inventory: player.inventory.map(item => ({ ...item })) };
  }

  giveLoot(player, id, count, source) {
    const left = this.addItem(player, id, count);
    if (left && source?.id) {
      let drop = this.drops.find(d => d.id === source.id);
      if (!drop) {
        drop = { id: source.id, ownerId: player.id, x: source.x, y: source.y,
          until: this.tick + ticks(SURVIVAL.lootSeconds), items: [] };
        this.drops.push(drop);
      }
      drop.items.push({ itemId: id, count: left });
    } else player.missedLoot += left;
    return left;
  }

  pickup(player, id) {
    const drop = this.drops.find(d => d.id === id && d.ownerId === player.id && d.until > this.tick);
    if (!drop) throw new Error("这份战利品已不可领取");
    if (dist(player.x, player.y, drop.x, drop.y) > SURVIVAL.reach || !clearLine(this.tile, player, drop)) {
      throw new Error("请靠近战利品");
    }
    let received = 0;
    for (const item of drop.items) {
      const left = this.addItem(player, item.itemId, item.count);
      received += item.count - left;
      if (left < item.count && itemById[item.itemId].unlock) player.blueprintMisses = 0;
      item.count = left;
    }
    if (!received) throw new Error("背包已满，请先腾出物品格");
    drop.items = drop.items.filter(i => i.count > 0);
    if (!drop.items.length) this.drops.splice(this.drops.indexOf(drop), 1);
  }

  spend(player, id, count) {
    const spec = itemById[id];
    if (totalCount(player.inventory, id) < count) {
      throw new Error("需要" + count + (spec.kind === "material" ? "斤" : "份") + spec.name);
    }
    // Drain small stacks first so a full bag can reuse their cells for the
    // output. The crafting preview in fitsCraft uses the same rule.
    const stacks = player.inventory.filter(i => i.itemId === id).sort((a, b) => a.count - b.count);
    for (const item of stacks) {
      const used = Math.min(count, item.count);
      this.consumeItem(player, item.uid, used);
      count -= used;
      if (!count) break;
    }
  }

  recycle(player, { uid, count, durability }) {
    const item = player.inventory.find(row => row.uid === uid);
    if (!item || item.count !== count || item.durability !== durability) throw new Error("物品已改变，请重新选择");
    const bag = this.copyBag(player);
    this.consumeItem(bag, uid, count);
    for (const [id, n] of Object.entries(salvageYield(itemById[item.itemId], item))) {
      if (this.addItem(bag, id, n)) throw new Error("请为拆解所得材料预留位置");
    }
    player.inventory = bag.inventory;
  }

  craft(player,id) {
    const spec=typeof id==="string" && itemById[id];
    if (!spec?.recipe) throw new Error("此物品无法制作");
    if (!spec.basic && !player.recipes.includes(id)) throw new Error("请先学习"+spec.name+"图纸");
    // Stage the whole exchange so a full bag or missing ingredient costs nothing.
    const bag = this.copyBag(player);
    for (const [ingredient,cost] of Object.entries(spec.recipe)) {
      this.spend(bag, ingredient, cost);
    }
    if (this.addItem(bag,id,1)) throw new Error("背包已满，请先腾出物品格");
    player.inventory=bag.inventory;
  }

  useItem(player, itemUid) {
    this.assertPlaying(player);
    const item = player.inventory.find((row) => row.uid === itemUid);
    if (!item) throw new Error("背包里没有这件物品");
    const spec = itemById[item.itemId];
    if (spec.kind==="blueprint") {
      if (player.recipes.includes(spec.unlock)) throw new Error("本局已学习该配方，多余图纸可交易");
      player.recipes.push(spec.unlock);
      this.consumeItem(player,itemUid,1);
      return;
    }
    if (!["food", "drink", "heal"].includes(spec.kind)) throw new Error("这件物品不能直接使用");
    consume(player, spec, this.tick);
    this.consumeItem(player, itemUid, 1);
  }

  equipItem(player, itemUid) {
    this.assertPlaying(player);
    const index = player.inventory.findIndex((row) => row.uid === itemUid);
    if (index < 0) throw new Error("背包里没有这件物品");
    const item = player.inventory[index];
    const spec = itemById[item.itemId];
    if (spec.kind !== "equip") throw new Error("这件物品不能装备");
    player.inventory.splice(index, 1);
    const prev = player.equipment[spec.slot];
    player.equipment[spec.slot] = item;
    if (prev) {
      prev.cell=item.cell;
      player.inventory.push(prev);
    }
    delete item.cell;
  }

  unequipItem(player, slot, cell) {
    this.assertPlaying(player);
    if (!Object.values(EquipSlot).includes(slot)) throw new Error("装备栏无效");
    const item = player.equipment[slot];
    if (!item) return;
    if (player.inventory.length >= INV_SIZE) throw new Error("背包已满");
    player.equipment[slot] = null;
    item.cell=cell ?? this.emptyCell(player);
    player.inventory.push(item);
  }

  chat(player, text) {
    const clean = String(text || "").trim().slice(0, 80);
    if (!clean) return;
    const entry = { from: player.name, text: clean, t: Date.now() };
    this.chatLog.push(entry);
    if (this.chatLog.length > 40) this.chatLog.shift();
    this.broadcast({ type: ServerMsg.CHAT, payload: entry });
  }

  emptyCell(player) {
    const used=new Set(player.inventory.map(i=>i.cell));
    let cell=0;
    while (used.has(cell))cell++;
    return cell;
  }

  addItem(player, itemId, count) {
    const spec = itemById[itemId];
    if (spec.stack) {
      for (const stacked of player.inventory) {
        if (!count) break;
        if (stacked.itemId!==itemId || stacked.count>=spec.stack) continue;
        const room = spec.stack - stacked.count;
        const used = Math.min(room, count);
        stacked.count += used;
        count -= used;
      }
    }
    while (count > 0) {
      if (player.inventory.length >= INV_SIZE) return count;
      const put = spec.stack ? Math.min(spec.stack, count) : 1;
      player.inventory.push({...makeItem(itemId, put),cell:this.emptyCell(player)});
      count -= put;
    }
    return 0;
  }

  findItem(player, itemId) {
    return player.inventory.find((row) => row.itemId === itemId);
  }

  consumeItem(player, itemUid, count) {
    const item = player.inventory.find((row) => row.uid === itemUid);
    if (!item) return;
    item.count -= count;
    if (item.count <= 0) player.inventory = player.inventory.filter((row) => row.uid !== itemUid);
  }

  assertPlaying(player) {
    if (this.phase !== Phase.PLAYING) throw new Error("对局尚未开始");
    if (!player.alive) throw new Error("你已经倒下");
  }

  armorOf(player) {
    return Object.values(player.equipment).reduce((sum, item) => {
      if (!item) return sum;
      return sum + (itemById[item.itemId].armor || 0);
    }, 0);
  }

  visionOf(player) {
    const torch = player.equipment.offHand && itemById[player.equipment.offHand.itemId].vision;
    return sight(player.stats.vision, eras.minor[this.minorIndex], this.isNight, torch || 0);
  }

  agilityOf(player) {
    const boots = player.equipment.boots ? itemById[player.equipment.boots.itemId].agility || 0 : 0;
    return player.stats.agility + boots;
  }

  update() {
    if (this.phase === Phase.COUNTDOWN) {
      this.countdownLeft -= 1;
      if (this.countdownLeft <= 0) this.startMatch();
      return;
    }
    if (this.phase !== Phase.PLAYING) return;

    // Stop world time while everyone is away. A rescue window still expires.
    if (![...this.players.values()].some(p => p.alive || p.downUntil)) return;
    this.tick += 1;
    let hasSurvivors = false;
    for (const player of this.players.values()) {
      if (player.downUntil && this.tick >= player.downUntil) player.downUntil = 0;
      this.updatePlayer(player);
      if (player.alive) hasSurvivors = true;
    }
    // The last second of hunger, thirst and weather belongs to the old day.
    if (hasSurvivors) {
      this.advanceTime();
      this.updateMonsters();
    }
    if (this.drops.length) {
      this.drops = this.drops.filter(d => d.until > this.tick && this.players.has(d.ownerId));
    }
    cleanOffers(this);
    this.checkEnd();
  }

  advanceTime() {
    const dayTicks = DAY_SECONDS * TICKS_PER_SEC;
    const nightTicks = NIGHT_SECONDS * TICKS_PER_SEC;
    this.timeOfDay += 1;
    if (!this.isNight && this.timeOfDay >= dayTicks) {
      this.isNight = true;
      this.timeOfDay = 0;
      this.waves = nightWaves(this.day, nightTicks);
      this.waveIndex = 0;
    } else if (this.isNight && this.timeOfDay >= nightTicks) {
      this.isNight = false;
      this.timeOfDay = 0;
      this.day += 1;
      this.waves = [];
      this.waveIndex = 0;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        p.survivedNights++;
        const choices = availableStats(p);
        if (choices.length) p.statPoints[choices[Math.floor(this.random()*choices.length)]]++;
      }
      regrow(this.world, this.day);
      this.monsters = this.monsters.filter(m => !m.night && this.inWildForest(m));
      for (const m of this.monsters) {
        m.path = null;
        m.wanderTarget = null;
        m.strike = null;
        m.strikeTarget = null;
      }
      this.advanceEra();
      this.minorIndex = (this.minorIndex + 1) % eras.minor.length;
      this.spawnDayMonsters();
    }
    while (this.isNight && this.waves[this.waveIndex]?.at <= this.timeOfDay) {
      this.spawnNightMonsters(this.waves[this.waveIndex].types);
      this.waveIndex++;
    }
  }

  advanceEra() {
    this.majorDaysLeft -= 1;
    if (this.majorDaysLeft > 0) return;
    this.majorIndex = (this.majorIndex + 1) % eras.major.length;
    this.majorDaysLeft = eras.major[this.majorIndex].days;
  }

  updatePlayer(player) {
    if (!player.alive) return;
    if (player.attackCd > 0) player.attackCd -= 1;
    const speed = this.playerSpeed(player);
    let moved = false;
    if (player.vx || player.vy) {
      const len = Math.hypot(player.vx, player.vy) || 1;
      const next = slideMove(
        this.world,
        player.x,
        player.y,
        (player.vx / len) * speed,
        (player.vy / len) * speed,
        PLAYER_RADIUS,
      );
      moved = next.x !== player.x || next.y !== player.y;
      player.x = next.x;
      player.y = next.y;
    } else if (player.path?.length) {
      const waypoint = player.path[0];
      const {x,y}=player;
      const arrived = this.stepToward(player, waypoint.x, waypoint.y, speed, PLAYER_RADIUS);
      moved = x!==player.x || y!==player.y;
      if (arrived) {
        player.path.shift();
        if (waypoint===player.moveTarget) player.moveTarget=null;
        else if (!player.path.length && player.moveTarget) this.routePlayer(player);
      } else if (!moved) {
        player.path=[];
        player.moveTarget=null;
      }
    }
    if (moved && this.tick % 8 === 0) this.wearBoots(player);

    if (this.tick % TICKS_PER_SEC === 0) {
      const light=player.equipment.offHand;
      if (this.isNight && light?.itemId==="torch" && --light.durability<=0) player.equipment.offHand=null;
      metabolism(this, player);
      if (!this.isNight && player.alive) {
        const d = player.houseState.door;
        const path = findPath(this.world, player.x, player.y, d.x, d.y, {budget:768});
        player.homeSteps = path.length || null;
      }
    }
  }

  wearBoots(player) {
    const boots = player.equipment.boots;
    if (!boots) return;
    boots.durability = Math.round((boots.durability - 0.05) * 100) / 100;
    if (boots.durability <= 0) player.equipment.boots = null;
  }

  spawnDayMonsters() {
    const players = [...this.players.values()].filter(p=>p.alive);
    if (!players.length) return;
    this.populateForest(players, 2 + players.length - this.monsters.length);
  }

  populateForest(players,count) {
    for (let i=0; i<count; i++) {
      const p=players[i%players.length];
      for (let attempt=0;attempt<80;attempt++) {
        const x=Math.round(p.x+this.random()*48-24);
        const y=Math.round(p.y+this.random()*48-24);
        if (tileAt(this.world,x,y)!==TILE.FOREST || isSafeTile(this.world,x,y)) continue;
        if (players.some(q=>dist(q.x,q.y,x,y)<=this.visionOf(q)+2)) continue;
        if (this.monsters.some(m=>dist(m.x,m.y,x,y)<3)) continue;
        this.monsters.push(this.makeMonster("shambler",x,y,false));
        break;
      }
    }
  }

  spawnNightMonsters(types = ["shambler", "brute"]) {
    for (const house of this.world.houses) {
      const owner = this.players.get(house.ownerId);
      if (!owner?.alive) continue;
      // An occupied outpost draws one scout, not a second full siege. Empty
      // outposts cannot multiply monster drops or unbounded pathfinding work.
      if (house.built && (this.waveIndex !== 0 || house.durability <= 0 ||
          dist(owner.x, owner.y, house.door.x, house.door.y) > house.safeRadius)) continue;
      const wave = house.built ? ["shambler"] : types;
      for (const [i, type] of wave.entries()) {
        const spot = siegeSpot(this, house, this.waveIndex + i);
        if (!spot) continue;
        this.monsters.push(this.makeMonster(type, spot.x, spot.y, true, house.id));
      }
    }
  }

  makeMonster(type, x, y, night, houseId = null) {
    return {
      ...monsterStats(type, this.day, night), id: uid(), x, y, night, houseId,
      attackCd: 0, targetId: null, strike: null,
    };
  }
  inWildForest({x, y}) {
    x = tileIndex(x);
    y = tileIndex(y);
    return tileAt(this.world, x, y) === TILE.FOREST && !isSafeTile(this.world, x, y);
  }

  // Ordinary monsters can leave the forest at night, but never enter a safe zone.
  canRoam(pos) {
    return this.isNight ? !this.inSafeZone(pos) : this.inWildForest(pos);
  }

  updateMonsters() {
    // Move distant encounters to explored territory without replacing kills.
    if (!this.isNight && this.tick % (5*TICKS_PER_SEC)===0) {
      const players=[...this.players.values()].filter(p=>p.alive);
      const before=this.monsters.length;
      if (players.length) {
        this.monsters=this.monsters.filter(m=>players.some(p=>dist(p.x,p.y,m.x,m.y)<48));
        this.populateForest(players,before-this.monsters.length);
      }
    }
    for (const monster of this.monsters) {
      if (monster.hp <= 0) continue;
      if (!monster.night && !this.canRoam(monster)) {
        // A new shelter, sunrise or a felled tree can invalidate a habitat.
        monster.hp = 0;
        continue;
      }
      if (monster.attackCd > 0) monster.attackCd--;
      if (monster.strike) {
        if (this.tick >= monster.strike.at) this.finishStrike(monster);
        continue;
      }
      if (monster.night) this.updateNightMonster(monster);
      else this.updateDayMonster(monster);
    }
    this.monsters = this.monsters.filter(m => m.hp > 0);
  }

  updateDayMonster(monster) {
    const distance = p => dist(monster.x, monster.y, p.x, p.y);
    let target = this.players.get(monster.targetId);
    if (!target?.alive || !this.canRoam(target) || distance(target) > monster.aggro + 4) {
      target = [...this.players.values()]
        .filter(p => p.alive && this.canRoam(p) && distance(p) <= monster.aggro)
        .sort((a, b) => distance(a) - distance(b))[0];
      monster.targetId = target?.id ?? null;
      monster.path = null;
    }
    if (target) this.chaseOrHit(monster, target, "player");
    else this.wander(monster);
  }

  updateNightMonster(monster) {
    const house = this.world.houses.find(row => row.id === monster.houseId);
    if (!house) return;
    if (house.durability > 0) {
      const attacker = this.players.get(monster.targetId);
      if (this.tick < monster.retaliateUntil && attacker?.alive &&
          dist(house.door.x, house.door.y, attacker.x, attacker.y) <= 2.5) {
        this.chaseOrHit(monster, attacker, "player");
        return;
      }
      this.chaseOrHit(monster, house, "house");
      return;
    }
    const owner = this.players.get(house.ownerId);
    const prey = (owner?.alive && owner) ||
      [...this.players.values()].find(p => p.alive && dist(monster.x, monster.y, p.x, p.y) <= 8);
    if (prey) this.chaseOrHit(monster, prey, "player");
  }

  startStrike(monster, target, kind) {
    if (monster.attackCd > 0) return;
    const { x, y } = kind === "house" ? target.door : target;
    const impact = kind === "house" && monsterById[monster.type].impact;
    const radius = kind === "player" ? 0.9 : impact ? 1.05 : 0;
    monster.strike = { start: this.tick, at: this.tick + monster.windup, x, y, kind, radius };
    monster.strikeTarget = target;
    monster.attackCd = monster.interval;
  }

  finishStrike(monster) {
    const { kind, x, y, radius } = monster.strike;
    const target = monster.strikeTarget;
    monster.strike = null;
    monster.strikeTarget = null;
    if (kind === "player") {
      // A player can dodge a telegraphed hit or retreat into safety. Recheck
      // at impact, including any wall put up after the attack was started.
      if (!target.alive || (!monster.night && !this.canRoam(target))) return;
      if (dist(x, y, target.x, target.y) > radius ||
          dist(monster.x, monster.y, target.x, target.y) > 1.3 ||
          !clearLine(this.tile, monster, target)) return;
      this.hitPlayer(monster, target);
    } else if (kind === "house") {
      if (target.durability <= 0 || !clearLine(this.tile, monster, target.door)) return;
      this.hitHouse(monster, target);
      if (radius > 0) {
        const impact = monsterById[monster.type].impact;
        for (const player of this.players.values()) {
          if (player.alive && dist(x, y, player.x, player.y) <= radius && clearLine(this.tile, target.door, player)) {
            this.hitPlayer(monster, player, impact);
          }
        }
      }
    } else {
      const index = this.world.walls.indexOf(target);
      if (index < 0) return;
      target.hp -= monster.houseDamage;
      if (target.hp <= 0) {
        this.world.walls.splice(index, 1);
        setTile(this.world, x, y, TILE.GRASS);
        monster.path = null;
      }
    }
  }

  chaseOrHit(monster, target, kind) {
    const goal = kind === "house" ? target.door : target;
    const distance = dist(monster.x, monster.y, goal.x, goal.y);
    if (distance <= 1.05 && clearLine(this.tile, monster, goal)) {
      this.startStrike(monster, target, kind);
      return;
    }
    const next = monster.path?.[0];
    const atWall = next && this.tile(next.x, next.y) === TILE.WALL;
    if (!monster.path || monster.goalId !== target.id || (!atWall && this.tick >= monster.repathAt)) {
      const far = distance > 32;
      monster.goalId = target.id;
      monster.repathAt = this.tick + (far ? ticks(2) : ticks(0.45));
      const path = findPath(this.world, monster.x, monster.y, goal.x, goal.y, {
        avoidSafe: !monster.night, forestOnly: !monster.night && !this.isNight,
        breach: monster.night, partial: monster.night, budget: far ? 384 : 192,
      });
      monster.path = path.map(([x, y]) => ({ x, y }));
      if (!monster.path.length && monster.night) {
        const walls = neighbors(tileIndex(monster.x), tileIndex(monster.y))
          .filter(p => this.tile(p.x, p.y) === TILE.WALL);
        const remaining = p => dist(p.x, p.y, goal.x, goal.y);
        if (walls.length) monster.path = [walls.sort((a,b) => remaining(a) - remaining(b))[0]];
      }
    }
    const waypoint = monster.path[0] || goal;
    if (monster.night && monster.path.length && this.tile(waypoint.x, waypoint.y) === TILE.WALL &&
        dist(monster.x, monster.y, waypoint.x, waypoint.y) < 1.35) {
      const wall = this.world.walls.find(w => w.x === waypoint.x && w.y === waypoint.y);
      if (wall) this.startStrike(monster, wall, "wall");
      return;
    }
    const arrived = this.stepToward(monster, waypoint.x, waypoint.y, this.monsterSpeed(monster), MONSTER_RADIUS, !monster.night);
    if (arrived && monster.path.length) monster.path.shift();
  }
  wander(monster) {
    if (!monster.wanderTarget || !this.canRoam(monster.wanderTarget) ||
        dist(monster.x, monster.y, monster.wanderTarget.x, monster.wanderTarget.y) < 0.12) {
      const options = neighbors(tileIndex(monster.x), tileIndex(monster.y)).filter(
        (pos) => isWalkable(this.world, pos.x, pos.y) && this.canRoam(pos),
      );
      if (!options.length) return;
      monster.wanderTarget = options[Math.floor(this.random() * options.length)];
    }
    this.stepToward(monster, monster.wanderTarget.x, monster.wanderTarget.y, this.monsterSpeed(monster) * 0.7, MONSTER_RADIUS, true);
  }

  hitPlayer(monster, player, multiplier = 1) {
    const damage = damageTaken(monster.damage * multiplier, this.armorOf(player));
    dealDamage(player, damage, monster.name, this.tick);
    this.wearArmor(player);
  }

  hitHouse(monster, house) {
    house.durability = Math.max(0, house.durability - Math.max(1, monster.houseDamage - house.defense));
  }

  wearArmor(player) {
    for (const slot of ["helmet", "armor", "legs", "boots", "offHand"]) {
      const item = player.equipment[slot];
      if (!item || !itemById[item.itemId].armor) continue;
      item.durability -= slot === "boots" ? 0.5 : 1;
      if (item.durability <= 0) player.equipment[slot] = null;
    }
  }

  checkEnd() {
    const alive = [...this.players.values()].some(p => p.alive || p.sleeping || p.downUntil);
    if (alive) return;
    this.phase = Phase.ENDED;
    this.endedReason = "所有幸存者都已倒下";
    this.broadcast({ type: ServerMsg.ENDED, payload: { reason: this.endedReason } });
  }

  lobbyPayload() {
    return {
      phase: this.phase,
      countdownSeconds: COUNTDOWN_SECONDS,
      countdown: Math.ceil(this.countdownLeft / TICKS_PER_SEC),
      maxPlayers: MAX_PLAYERS,
      identities,
      players: [...this.players.values()].filter(player => player.connected).map((player) => ({
        id: player.id,
        name: player.name,
        identityId: player.identityId,
        houseName: player.house?.name || null,
        house: player.house,
        supplies: player.supplies,
        startItems: identityById[player.identityId]?.startItems || [],
        supplyReady: Boolean(player.supplies),
        ready: Boolean(player.identityId && player.house && player.supplies),
      })),
    };
  }

  startPayload() {
    return {
      seed: this.world.seed,
      tiles: this.world.tiles,
      houses: this.world.houses,
      daySeconds: DAY_SECONDS,
      nightSeconds: NIGHT_SECONDS,
    };
  }

  snapshot() {
    if (this.phase !== Phase.PLAYING && this.phase !== Phase.ENDED) {
      return { type: ServerMsg.LOBBY, payload: this.lobbyPayload() };
    }
    const major = eras.major[this.majorIndex];
    const minor = eras.minor[this.minorIndex];
    return {
      type: ServerMsg.SNAPSHOT,
      payload: {
        phase: this.phase,
        tick: this.tick,
        day: this.day,
        isNight: this.isNight,
        wave: this.waveIndex,
        waves: this.waves.length,
        nextWaveAt: this.waves[this.waveIndex]?.at ?? null,
        timeOfDay: this.timeOfDay,
        daySeconds: DAY_SECONDS,
        nightSeconds: NIGHT_SECONDS,
        major,
        majorDaysLeft: this.majorDaysLeft,
        minor,
        offers: this.offers,
        drops: this.drops,
        walls: this.world.walls,
        changes: this.world.changes,
        houses: this.world.houses.map((house) => ({
          id: house.id,
          ownerId: house.ownerId,
          houseId: house.houseId,
          name: house.name,
          cx: house.cx,
          cy: house.cy,
          door: house.door,
          tiles: house.tiles,
          durability: house.durability,
          maxDurability: house.maxDurability,
          level: house.level || 1,
          built: !!house.built,
          defense: house.defense,
          reinforced: Boolean(house.reinforced),
          safeRadius: house.safeRadius,
          size: house.size,
          color: house.color,
        })),
        monsters: this.monsters.filter(m => m.hp > 0).map((monster) => ({
          id: monster.id,
          type: monster.type,
          name: monster.name,
          x: monster.x,
          y: monster.y,
          hp: monster.hp,
          maxHp: monster.maxHp,
          night: monster.night,
          houseId: monster.houseId,
          strike: monster.strike || null,
        })),
        players: [...this.players.values()].filter(p=>p.connected || p.downUntil).map((player) => ({
          id: player.id,
          name: player.name,
          identityId: player.identityId,
          x: player.x,
          y: player.y,
          hp: player.hp,
          maxHp: player.maxHp,
          hunger: player.hunger,
          thirst: player.thirst,
          armor: this.armorOf(player),
          downUntil: player.downUntil,
          homeSteps: player.homeSteps ?? null,
          speed: moveSpeed(this.agilityOf(player), major),
          work: player.work?.until > this.tick ? player.work : null,
          statPoints: player.statPoints,
          recipes: player.recipes,
          missedLoot: player.missedLoot,
          kills: player.kills,
          survivedNights: player.survivedNights,
          lastDamage: player.lastDamage ?? null,
          workAt: player.workAt > this.tick ? player.workAt : 0,
          consumeAt: player.consumeAt > this.tick ? player.consumeAt : 0,
          swing: player.attackCd > 0 ? player.swing : null,
          team: player.team,
          connected: player.connected,
          stats: player.stats,
          vision: this.visionOf(player),
          inventory: player.inventory,
          equipment: player.equipment,
          alive: player.alive,
          house: player.house,
        })),
        chat: this.chatLog.slice(-CHAT_HISTORY),
      },
    };
  }
}
