import { test } from "node:test";
import assert from "node:assert/strict";
import { identities, itemById, eras } from "../server/data.js";
import { TILE, isWalkable, mulberry32, neighbors } from "../server/world.js";
import { attackTarget } from "../shared/combat.js";
import { HOUSING, STAT_LIMITS, perSecond, survivalCost, ticks, totalCount } from "../shared/balance.js";

process.env.DAY_SECONDS = "300";
process.env.NIGHT_SECONDS = "60";
const { Game } = await import("../server/game.js");

function start(count) {
  const game = new Game(() => {}, { seed:51, random:mulberry32(51) });
  for (let i = 0; i < count; i++) {
    const p = game.addPlayer("p" + i, "幸存者" + i);
    game.selectIdentity(p, identities[i % identities.length].id);
    game.openChest(p, "house");
    game.openChest(p, "supply");
  }
  game.startMatch();
  return game;
}

// Pick nearby reachable resources and walk to them. A shared set keeps
// different players from counting the same bush or tree towards two routes.
function supplyRun(game, p, reserved) {
  const door = p.houseState.door;
  const queue = [{ ...door, steps:0 }], seen = new Set([door.x + "," + door.y]);
  const cost = survivalCost(eras.major[game.majorIndex], 360);
  const water = Math.max(0, Math.ceil((cost.thirst + 50 - p.thirst) / itemById.bottle_water.thirst)
    - totalCount(p.inventory, "dirty_water") - totalCount(p.inventory, "bottle_water"));
  const left = { [TILE.FOREST]:3, [TILE.BERRIES]:4, [TILE.STONE]:1, [TILE.WATER]:water ? 1 : 0 };
  const route = [];
  for (const here of queue) {
    if (here.steps >= 16 || Object.values(left).every(n => !n)) break;
    for (const pos of neighbors(here.x,here.y)) {
      const key = pos.x + "," + pos.y;
      if (seen.has(key)) continue;
      seen.add(key);
      if (isWalkable(game.world, pos.x, pos.y)) queue.push({ ...pos, steps:here.steps + 1 });
      const resource = game.tile(pos.x,pos.y);
      if (!left[resource] || reserved.has(key)) continue;
      if (resource !== TILE.WATER) reserved.add(key);
      left[resource]--;
      route.push({ ...pos, resource, target:resource === TILE.WATER ? here : pos,
        count:resource === TILE.WATER ? water : resource === TILE.FOREST ? 3 : 1 });
    }
  }
  route.push({target:door});
  return route;
}

function gather(game, p, route) {
  const stop = route[0];
  if (!stop || p.moveTarget) return;
  if (!stop.arrived) {
    game.queueMove(p, stop.target);
    stop.arrived = true;
  } else if (!stop.resource) route.shift();
  else if (p.workAt <= game.tick) {
    game.interact(p, stop.x, stop.y, null, stop.resource);
    if (!--stop.count) route.shift();
  }
}

function maintain(game, p) {
  const has = id => totalCount(p.inventory, id);
  const use = id => game.useItem(p, game.findItem(p, id).uid);
  const craft = id => {
    if (has(id)) return true;
    if (!Object.entries(itemById[id].recipe).every(([key,n]) => has(key) >= n)) return false;
    game.craft(p,id);
    return true;
  };
  if (!p.equipment.mainHand) {
    const weapon = p.inventory.find(i => itemById[i.itemId].slot === "mainHand");
    if (weapon) game.equipItem(p, weapon.uid);
    else if (craft("pipe") || craft("wood_club")) {
      game.equipItem(p, (game.findItem(p, "pipe") || game.findItem(p, "wood_club")).uid);
    }
  }
  if (!game.isNight && !p.moveTarget && p.workAt <= game.tick) {
    const h = p.houseState;
    const repair = h.durability < h.maxDurability;
    if (Math.hypot(p.x-h.door.x, p.y-h.door.y) < 0.1 &&
        (repair ? has("wood") : !h.reinforced && has("wood") >= HOUSING.reinforceCost)) {
      game.interact(p,h.door.x,h.door.y);
    }
  }
  if (p.thirst <= 60 && craft("bottle_water")) use("bottle_water");
  else if (p.hunger <= 65) {
    if (has("canned_food") || (has("scrap") > 2 && craft("canned_food"))) use("canned_food");
    else if (craft("dried_meat")) use("dried_meat");
    else if (has("berries")) use("berries");
  }
}

test("six survivors can provision and defend their own lots through a full era cycle", () => {
  const game = start(6);
  const players = [...game.players.values()];
  assert.equal(new Set(players.map(p => p.house.houseId)).size, 4);
  const expected = ["normal", "normal", "normal", "frozen", "frozen", "scorching", "scorching"];
  for (const [i, era] of expected.entries()) {
    assert.equal(game.day, i + 1);
    assert.equal(game.minorIndex, i % eras.minor.length);
    assert.equal(eras.major[game.majorIndex].id, era);
    assert.equal(game.majorDaysLeft, [3,2,1,2,1,2,1][i]);
    const reserved = new Set();
    const routes = players.map(p => supplyRun(game, p, reserved));
    for (const p of players) {
      while (p.statPoints.strength && p.stats.strength < STAT_LIMITS.strength) {
        game.handle(p.id, {type:"skill",stat:"strength"});
      }
      for (const item of [...p.inventory]) {
        const recipe = itemById[item.itemId].unlock;
        if (recipe && !p.recipes.includes(recipe)) game.useItem(p,item.uid);
      }
    }
    for (let step = 0; step < ticks(360); step++) {
      if (step % ticks(0.2) === 0) {
        for (const [index,p] of players.entries()) {
          if (!game.isNight) gather(game, p, routes[index]);
          if (step % perSecond !== 0) continue;
          maintain(game, p);
          const weapon = itemById[p.equipment.mainHand?.itemId];
          const target = attackTarget(p, game.monsters, weapon, game.visionOf(p), game.tile);
          if (target) game.interact(p,target.x,target.y,target.id);
        }
      }
      game.update();
      if (step % perSecond === perSecond - 1) {
        for (const p of players) {
          assert.ok(p.alive && p.hunger > 0 && p.thirst > 0, [p.identityId, i+1, step, p.lastDamage].join(" "));
        }
      }
      if (step === ticks(300) - 1) {
        assert.equal(game.minorIndex, i % eras.minor.length);
        assert.ok(game.isNight && routes.every(route => !route.length));
        assert.ok(players.every(p => game.inSafeZone(p)));
      }
    }
    assert.ok(!game.isNight && !game.monsters.some(m => m.night));
    assert.ok(players.every(p => p.survivedNights === i+1 && p.houseState.durability > 0));
  }
  assert.equal(game.day, 8);
  assert.equal(game.majorIndex, 0);
  assert.equal(game.majorDaysLeft, 3);
  assert.ok(players.every(p => p.kills >= 31 && p.recipes.length > 0));
});

test("a spectator cannot earn later dawns or keep a trade and team alive", () => {
  const game = start(3);
  const [a,b,c] = game.players.values();
  game.tick = ticks(360) - 1;
  const invite = (action, data = {}) => game.handle(a.id, {type:"social",action,target:b.id,...data});
  invite("team");
  game.handle(b.id, {type:"social",action:"accept",id:game.offers[0].id});
  game.handle(b.id, {type:"social",action:"team",target:c.id});
  invite("trade", {give:a.inventory[0].uid, want:b.inventory[0].uid});
  assert.equal(game.offers.length, 2);
  game.isNight = true;
  game.timeOfDay = ticks(60)-1;
  game.monsters = [];
  a.hp = 1;
  a.hunger = 0;
  const total = p => Object.values(p.statPoints).reduce((x,y)=>x+y);
  const points = [total(a),total(b)];
  game.update();
  assert.equal(game.phase, "playing");
  assert.equal(game.day, 2);
  assert.equal(a.alive, false);
  assert.equal(a.team, null);
  assert.equal(b.team, null);
  assert.deepEqual(game.offers, []);
  assert.deepEqual([total(a),total(b)], [points[0],points[1]+1]);
  assert.deepEqual(game.snapshot().payload.players.map(p => p.survivedNights), [0,1,1]);
});
