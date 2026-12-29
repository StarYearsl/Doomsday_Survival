import { test } from "node:test";
import assert from "node:assert/strict";
import { blueprints, eras, houses, identities, itemById, items, monsterById } from "../server/data.js";
import { monsterStats, nightWaves } from "../server/encounters.js";
import { rollSupply } from "../server/loot.js";
import { metabolism, spendStat } from "../server/survival.js";
import { TILE, createWorld, isWalkable, mulberry32, neighbors, regrow, setTile, tileAt } from "../server/world.js";
import { STAT_LIMITS, SURVIVAL, blueprintChance, damageTaken, fitsCraft, survivalCost, ticks, totalCount } from "../shared/balance.js";
import { attackTarget, clearLine } from "../shared/combat.js";
import { attack } from "../shared/items.js";
import { CAPACITY } from "../shared/protocol.js";
import { findAction, supplyAdvice } from "../public/guidance.js";

// These isolated combat fixtures use shortened days even if a developer runs
// their own local server with shortened phases.
process.env.DAY_SECONDS = "120";
process.env.NIGHT_SECONDS = "60";
const { Game } = await import("../server/game.js");

function match(role = "student", houseId = "tent", seed = 71) {
  const game = new Game(() => {}, { seed, random: mulberry32(seed) });
  const p = game.addPlayer("p", "幸存者");
  game.selectIdentity(p, role);
  p.house = { houseId };
  p.supplies = [];
  game.startMatch();
  game.monsters = [];
  return { game, p, home: p.houseState, world: game.world };
}

function advance(game, seconds) {
  for (let i = 0; i < ticks(seconds); i++) game.update();
}

test("every class has provisions, with no duplicate gear slots or chest blueprints", () => {
  const random = mulberry32(112);
  for (const role of identities) {
    for (let i = 0; i < 500; i++) {
      const supply = rollSupply(role, random);
      const drawn = supply.map(row => itemById[row.itemId]);
      const all = drawn.concat(role.startItems.map(id => itemById[id]));
      for (const kind of ["food","drink"]) assert.ok(all.some(row => row.kind === kind));
      assert.ok(!all.some(row => row.kind === "blueprint" || row.requiresBlueprint));
      const slots = drawn.map(row => row.slot).filter(Boolean);
      assert.equal(slots.length, new Set(slots).size);
    }
  }
});

test("changing back to a class does not reroll either chest or duplicate starter points", () => {
  const game = new Game(() => {}, { random: mulberry32(43) });
  const p = game.addPlayer("a", "A");
  const roll = id => {
    game.selectIdentity(p, id);
    game.openChest(p, "house");
    game.openChest(p, "supply");
    return { house: p.house, items: p.supplies, points: p.statPoints };
  };
  const initial = roll("student");
  assert.deepEqual(roll("doctor").points,{strength:1,agility:1,vision:0});
  assert.deepEqual(roll("student"), initial);
  assert.deepEqual(p.statPoints,{strength:1,agility:1,vision:1});
});

test("six-player starts have reachable water, food, timber and stone", () => {
  for (let i = 0; i < 40; i++) {
    const players = Array.from({length:6}, (_, id) => ({ id, house:{houseId:houses[(i+id)%houses.length].id} }));
    const world = createWorld(players, i * 71503 + 1313);
    for (const p of players) {
      const queue = [{ x:p.x, y:p.y, steps:0 }], seen = new Set([p.x+","+p.y]);
      const counts = {};
      let shore = false;
      for (const {x, y, steps} of queue) {
        if (steps <= 9) {
          const tile = tileAt(world, x, y);
          counts[tile] = (counts[tile] || 0) + 1;
        }
        if (steps >= 16) continue;
        for (const n of neighbors(x, y)) {
          const key = n.x+","+n.y;
          if (seen.has(key)) continue;
          seen.add(key);
          if (tileAt(world,n.x,n.y) === TILE.WATER) shore = true;
          else if (isWalkable(world,n.x,n.y)) queue.push({...n, steps:steps+1});
        }
      }
      assert.ok(shore && counts[TILE.FOREST]>=6 && counts[TILE.BERRIES]>=2 && counts[TILE.STONE]>=2,
        "seed " + world.seed + ", lot " + p.id);
    }
  }
});

test("180 seconds cost 54 food and 64.8 water, heat stresses hydration and cold stresses food", () => {
  for (const [index, major] of eras.major.entries()) {
    const { game, p } = match();
    game.majorIndex = index;
    for (let i = 0; i < 180; i++) metabolism(game, p);
    assert.ok(Math.abs(p.hunger - (100 - 54 * major.hungerMul)) < 0.001);
    assert.ok(Math.abs(p.thirst - Math.max(0, 100 - 64.8 * major.thirstMul)) < 0.001);
    assert.equal(p.alive, true);
  }
});

test("era recovery stays distinct and fractional health survives damage and healing", () => {
  for (const [index, major] of eras.major.entries()) {
    const {game, p} = match();
    game.majorIndex = index;
    p.hp = 40;
    advance(game, 50);
    assert.equal(p.hp, 40 + SURVIVAL.recovery * 50 * major.regenMul);
    advance(game, 1);
    const expected = Math.round((40 + 51 * SURVIVAL.recovery * major.regenMul) * 100) / 100;
    assert.equal(p.hp, expected);
    game.hitPlayer({damage:8, name:"野怪"}, p);
    game.addItem(p, "bandage", 1);
    game.useItem(p, game.findItem(p, "bandage").uid);
    assert.equal(p.hp, Math.round((expected + 12) * 100) / 100);
  }
});

test("dusk supply guidance counts ready food and water without assuming harmful raw supplies are safe", () => {
  const {game, p} = match();
  const s = game.snapshot().payload;
  const advice = (time=60) => supplyAdvice(p, s, time, id => itemById[id]);
  p.inventory = [];
  s.major = eras.major.find(e => e.id === "scorching");
  assert.deepEqual(survivalCost(s.major, 120), {hunger:39.6, thirst:66.96});
  p.thirst = 34.96;
  assert.equal(advice(61), undefined);
  assert.equal(advice(20), undefined);
  assert.match(advice(), /2 瓶水.*取水/);
  game.addItem(p, "dirty_water", 2);
  assert.match(advice(), /伐木/);
  game.addItem(p, "wood", 2);
  assert.match(advice(), /净化/);
  game.craft(p, "bottle_water");
  assert.match(advice(), /1 瓶水/);
  game.addItem(p, "berries", 1);
  assert.equal(advice(), undefined);
  s.major = eras.major.find(e => e.id === "frozen");
  p.hunger = 35;
  assert.match(advice(), /摘浆果/);
  game.addItem(p, "raw_meat", 1);
  assert.match(advice(), /肉干/);
  game.craft(p, "dried_meat");
  assert.equal(advice(), undefined);
  s.isNight = true;
  p.inventory = [];
  assert.equal(advice(), undefined);
});

test("lethal hunger on the final tick of night does not advance a finished match", () => {
  const {game,p} = match();
  game.isNight = true;
  game.timeOfDay = ticks(60) - 1;
  game.tick = ticks(180) - 1;
  p.hunger = 0;
  p.hp = 1;
  game.update();
  assert.ok(p.downUntil);
  advance(game,45);
  assert.equal(game.phase, "ended");
  assert.equal(game.day, 1);
  assert.equal(p.survivedNights, 0);
  assert.equal(p.lastDamage, "饥饿");
  assert.deepEqual(p.statPoints,{strength:1,agility:1,vision:1});
});

test("storms prevent regeneration, fatal damage cannot be healed on the same tick", () => {
  const { game, p, home } = match();
  game.minorIndex = eras.minor.findIndex(m => m.id === "storm");
  p.x = home.cx + 6;
  p.hp = 70;
  advance(game, 2);
  assert.equal(p.hp, 69);
  p.x = home.door.x;
  advance(game, SURVIVAL.recoveryWait - 1);
  assert.equal(p.hp, 69);
  advance(game, 1);
  assert.ok(p.hp > 69);
  p.hp = 0.5;
  p.x += 6;
  advance(game, 1);
  assert.equal(p.hp, 0);
  assert.ok(p.downUntil);
  advance(game,45);
  assert.equal(game.phase, "ended");
});

test("gathering water does not restore thirst, and crafting clean water spends the recipe once", () => {
  const { game, p, world } = match();
  p.inventory = [];
  p.thirst = 40;
  setTile(world,p.x+1,p.y,TILE.WATER);
  game.interact(p,p.x+1,p.y);
  assert.equal(p.thirst,40);
  assert.throws(() => game.craft(p,"bottle_water"));
  assert.equal(totalCount(p.inventory,"dirty_water"),1);
  game.addItem(p,"wood",1);
  game.craft(p,"bottle_water");
  game.useItem(p,game.findItem(p,"bottle_water").uid);
  assert.equal(p.thirst,72);
  assert.equal(p.inventory.length,0);
});

test("consumables protect full and critical stats, doctor healing and cooldown are honored", () => {
  const { game, p } = match("doctor");
  const bandage = game.findItem(p,"bandage");
  assert.equal(bandage.count,2);
  assert.throws(() => game.useItem(p,bandage.uid));
  p.hp = 40;
  game.useItem(p,bandage.uid);
  assert.equal(p.hp,65);
  assert.throws(() => game.useItem(p,bandage.uid));
  assert.equal(bandage.count,1);
  advance(game,SURVIVAL.consumeDelay);
  game.addItem(p,"raw_meat",1);
  p.hp=3; p.hunger=5;
  assert.throws(() => game.useItem(p,game.findItem(p,"raw_meat").uid));
  assert.ok(p.alive && p.hp===3 && p.hunger===5);
});

test("resource cooldown and regrowth preserve buildings and partial stacks", () => {
  const {game,p,world} = match();
  p.inventory = [];
  game.addItem(p,"wood",18);
  game.addItem(p,"torch",CAPACITY-1);
  const x=p.x+1,y=p.y;
  setTile(world,x,y,TILE.FOREST);
  game.interact(p,x,y);
  game.interact(p,x,y);
  assert.equal(totalCount(p.inventory,"wood"),19);
  advance(game,SURVIVAL.gatherDelay);
  game.interact(p,x,y);
  advance(game,SURVIVAL.gatherDelay);
  assert.throws(() => game.interact(p,x,y));
  assert.equal(world.resources[x+","+y].left,1);
  p.inventory=[];
  game.interact(p,x,y);
  assert.equal(tileAt(world,x,y),TILE.GRASS);
  regrow(world,3);
  assert.equal(tileAt(world,x,y),TILE.GRASS);
  setTile(world,x,y,TILE.WALL);
  regrow(world,4);
  assert.equal(tileAt(world,x,y),TILE.WALL);
  assert.equal(world.regrowth.size,0);
});

test("crafting, salvaging and multi-stack payments are atomic even at capacity", () => {
  const {game,p,home} = match();
  p.inventory=[];
  game.addItem(p,"wood",3);
  game.addItem(p,"torch",19);
  assert.equal(fitsCraft(p.inventory,itemById.wood_club),false);
  assert.throws(() => game.craft(p,"wood_club"));
  assert.equal(totalCount(p.inventory,"wood"),3);
  game.findItem(p,"wood").count=2;
  assert.ok(fitsCraft(p.inventory,itemById.wood_club));
  game.craft(p,"wood_club");
  const club=game.findItem(p,"wood_club");
  assert.throws(() => game.recycle(p,{...club,count:8}));
  game.recycle(p,club);
  assert.equal(totalCount(p.inventory,"wood"),1);
  assert.throws(() => game.recycle(p,club));
  p.inventory=[];
  game.addItem(p,"wood",22);
  game.findItem(p,"wood").count=1;
  game.interact(p,home.door.x,home.door.y);
  assert.ok(home.reinforced && !p.inventory.length);
  game.addItem(p,"machete",1);
  game.addItem(p,"wood_club",19);
  const copy=structuredClone(p.inventory);
  assert.throws(() => game.recycle(p,game.findItem(p,"machete")));
  assert.deepEqual(p.inventory,copy);
});

test("a late small stack can free a crafting cell without disturbing the full stack", () => {
  const {game,p} = match();
  p.inventory = [];
  game.addItem(p, "wood", 22);
  game.addItem(p, "torch", CAPACITY - 2);
  const [full, small] = p.inventory;
  assert.equal(fitsCraft(p.inventory, itemById.wood_club), true);
  game.craft(p, "wood_club");
  assert.equal(p.inventory.length, CAPACITY);
  assert.deepEqual(game.findItem(p, "wood"), full);
  assert.equal(game.findItem(p, "wood_club").cell, small.cell);
  assert.equal(fitsCraft(p.inventory, itemById.wood_club), false);
  assert.throws(() => game.craft(p, "wood_club"), /背包已满/);
  assert.deepEqual(game.findItem(p, "wood"), full);
});

test("five sets improve monotonically and armor never grants immunity", () => {
  let prev = Infinity;
  for (const tier of ["grass","cloth","stone","iron","steel"]) {
    const armor = ["helmet","armor","legs","boots"].reduce((n,slot)=>n+itemById[tier+"_"+slot].armor,0);
    const hit = damageTaken(13,armor);
    assert.ok(hit < prev && hit > 1);
    prev = hit;
  }
  assert.equal(damageTaken(8,0),8);
  assert.ok(damageTaken(8,27)>3);
  assert.equal(attack(5,itemById.pipe,2),17);
  assert.equal(attack(5,itemById.bow,2),18);
  for (const spec of items.filter(i=>i.recipe)) {
    const plan=blueprints.find(i=>i.unlock===spec.id);
    assert.equal(Boolean(plan),!spec.basic);
    if (plan) assert.equal(spec.rarity,plan.rarity);
  }
});

test("only matching dedicated points are spent, and a capped skill cannot consume points", () => {
  const {p,game} = match();
  p.statPoints.strength=1;
  spendStat(p,"strength");
  assert.equal("points" in p,false);
  assert.equal(p.statPoints.strength,0);
  p.stats.strength=STAT_LIMITS.strength;
  assert.throws(() => spendStat(p,"strength"));
  assert.equal("points" in p,false);
  game.random=()=>0;
  game.rewardKill(p,{type:"brute"});
  assert.equal(p.statPoints.strength,0);
  assert.equal(p.statPoints.agility,2);
});

test("unseen and obstructed enemies cannot be hit using either input, misses do not wear weapons", () => {
  const {game,p,world}=match("hunter");
  game.equipItem(p,game.findItem(p,"bow").uid);
  const bow=p.equipment.mainHand;
  const enemy=game.makeMonster("shambler",p.x+4,p.y,false);
  game.monsters.push(enemy);
  setTile(world,p.x+2,p.y,TILE.WALL);
  game.swing(p,0);
  assert.equal(enemy.hp,enemy.maxHp);
  assert.equal(bow.durability,bow.maxDurability);
  p.attackCd=0;
  game.interact(p,enemy.x,enemy.y,enemy.id);
  assert.equal(enemy.hp,enemy.maxHp);
  setTile(world,p.x+2,p.y,TILE.GRASS);
  p.stats.vision=3;
  game.interact(p,enemy.x,enemy.y,enemy.id);
  assert.equal(enemy.hp,enemy.maxHp);
  p.stats.vision=6;
  game.swing(p,0);
  game.swing(p,0);
  assert.equal(bow.durability,bow.maxDurability-1);
  assert.equal(enemy.hp,enemy.maxHp-18);
  assert.equal(p.attackCd,ticks(itemById.bow.interval));
  assert.equal(clearLine((x,y)=>x===-2&&y===-1?TILE.HOUSE:TILE.GRASS,{x:-.5,y:-1},{x:-3,y:-1}),false);
});

test("ordinary monsters cannot strike inside safety at night or off forest by day", () => {
  const {game,p,home,world}=match();
  p.x=home.cx+3;
  const m=game.makeMonster("shambler",p.x+.7,p.y,false);
  game.monsters.push(m);
  setTile(world,p.x+1,p.y,TILE.FOREST);
  setTile(world,p.x,p.y,TILE.GRASS);
  game.updateMonsters();
  assert.equal(m.targetId,null);
  game.isNight=true;
  p.x=home.cx+2.6;
  m.x=p.x+.35;
  game.updateMonsters();
  assert.ok(m.strike);
  p.x=home.cx+2.45;
  advance(game,1);
  assert.equal(p.hp,p.maxHp);
  assert.equal(m.targetId,null);
  assert.ok(!game.inSafeZone(m));
});

test("moving out of the impact circle avoids damage without cancelling the house strike", () => {
  const {game,p,home}=match();
  const brute=game.makeMonster("brute",p.x+1,p.y,true,home.id);
  game.isNight=true;
  game.monsters.push(brute);
  game.updateMonsters();
  assert.ok(brute.strike.radius>0);
  p.x-=1.2;
  advance(game,.8);
  assert.equal(p.hp,p.maxHp);
  assert.ok(home.durability<home.maxDurability);
  p.x=home.door.x;
  advance(game,2.25);
  assert.equal(p.hp,p.maxHp-6.5);
});

test("multiple wall layers delay siege enemies while leaving a route through breakable walls", () => {
  const {game,p,home,world}=match();
  for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++){
    if(!dx && dy<=0)continue;
    const x=p.x+dx,y=p.y+dy;
    setTile(world,x,y,TILE.WALL);
    world.walls.push({x,y,hp:45});
  }
  const initial=world.walls.length;
  game.isNight=true;
  game.spawnNightMonsters(["shambler"]);
  assert.ok(Math.hypot(game.monsters[0].x-p.x,game.monsters[0].y-p.y)>2);
  advance(game,24);
  assert.equal(home.durability,home.maxDurability);
  assert.ok(world.walls.length<initial);
  advance(game,20);
  assert.ok(home.durability<home.maxDurability);
});

test("a full bag preserves priority loot for the owner, partial pickups cannot duplicate drops", () => {
  const {game,p}=match();
  p.inventory=[];
  game.addItem(p,"torch",CAPACITY);
  game.random=()=>0;
  p.blueprintMisses=6;
  const m=game.makeMonster("brute",p.x+1,p.y,true,p.houseState.id);
  game.rewardKill(p,m);
  const drop=game.drops[0];
  assert.equal(drop.items.length,2);
  assert.equal(p.blueprintMisses,6);
  assert.throws(()=>game.pickup({...p,id:"other"},drop.id));
  assert.throws(()=>game.pickup({...p,x:p.x+5},drop.id));
  assert.throws(()=>game.pickup(p,drop.id));
  game.recycle(p,p.inventory[0]);
  const s=game.snapshot().payload;
  s.tileAt=game.tile;
  assert.equal(findAction(s.players[0],s,undefined,id=>itemById[id]).dropId,drop.id);
  game.pickup(p,drop.id);
  assert.equal(p.blueprintMisses,0);
  assert.equal(drop.items.length,1);
  assert.equal(drop.items[0].itemId,"scrap");
  const bp=p.inventory.find(i=>itemById[i.itemId].kind==="blueprint");
  game.useItem(p,bp.uid);
  game.pickup(p,drop.id);
  assert.equal(totalCount(p.inventory,"scrap"),2);
  assert.throws(()=>game.pickup(p,drop.id));
  game.giveLoot(p,"stone",1,m);
  advance(game,SURVIVAL.lootSeconds);
  assert.equal(game.drops.length,0);
  assert.throws(()=>game.pickup(p,drop.id));
});

test("normal and boss drops keep distinct roles and supply a full crafting path", () => {
  const {game,p}=match();
  const base=monsterById.shambler.loot.blueprint;
  assert.equal(blueprintChance(base,3),base);
  assert.ok(blueprintChance(base,4)>base && blueprintChance(base,100)<1);
  game.random=()=>0.999;
  for(let i=0;i<4;i++)game.rewardKill(p,{type:"brute"});
  assert.equal(totalCount(p.inventory,"scrap"),12);
  assert.equal(p.blueprintMisses,4);
  game.random=()=>0;
  for(let i=0;i<blueprints.length;i++) game.rewardKill(p,{type:"shambler"});
  for(const bp of blueprints) {
    const item=game.findItem(p,bp.id);
    assert.equal(item.count,1);
    game.useItem(p,item.uid);
  }
  assert.equal(new Set(p.recipes).size,blueprints.length);
  game.addItem(p,"stone",2);
  game.craft(p,"machete");
  assert.ok(game.findItem(p,"machete"));
});

test("first-night shelter buffer increases with tier and the weakest home rewards active defense", () => {
  function night(houseId, defend) {
    const {game,p,home} = match("student",houseId);
    advance(game,120);
    assert.ok(game.isNight && !game.monsters.length);
    let brokenAt=null;
    for(let i=0;i<ticks(60) && p.alive;i++){
      if(defend && i%ticks(1)===0){
        const m=attackTarget(p,game.monsters,undefined,game.visionOf(p),game.tile);
        if(m)game.interact(p,m.x,m.y,m.id);
      }
      game.update();
      if(!home.durability && !brokenAt) brokenAt=i;
    }
    return { brokenAt, p, home, game };
  }
  const tent=night("tent",false), wood=night("wood",false);
  assert.ok(tent.brokenAt>=ticks(25) && tent.brokenAt<ticks(45));
  assert.ok(wood.brokenAt>tent.brokenAt);
  assert.ok(night("brick",false).home.durability>0);
  const defended=night("tent",true);
  assert.ok(defended.p.alive && defended.home.durability>0);
  assert.equal(defended.p.kills,2);
  assert.equal(defended.game.day,2);
  assert.ok(Object.values(defended.p.statPoints).reduce((a,b)=>a+b)>=4);
  assert.equal(defended.p.hunger,46);
  assert.equal(defended.p.thirst,35.2);
});

test("late-night pressure is bounded, and six players have independent sieges", () => {
  for(const day of [1,2,3,4,5,6,7,10,1000]){
    const waves=nightWaves(day,ticks(60));
    assert.ok(waves.flatMap(w=>w.types).length<=6);
    assert.ok(waves.at(-1).at<=ticks(45));
    assert.ok(waves.every((w,i)=>i===0||w.at>waves[i-1].at));
  }
  for(const type of ["shambler","brute"]) {
    assert.deepEqual(monsterStats(type,10,true),monsterStats(type,1000,true));
  }
  const game=new Game(()=>{},{random:mulberry32(126),seed:555});
  for(let i=0;i<6;i++){
    const p=game.addPlayer("q"+i,"Q");
    game.selectIdentity(p,identities[i%5].id);
    game.openChest(p,"house");
    game.openChest(p,"supply");
  }
  game.startMatch();
  assert.ok(game.monsters.length<=8 && game.monsters.every(m=>game.inWildForest(m)));
  advance(game,125);
  assert.equal(new Set(game.monsters.filter(m=>m.night).map(m=>m.houseId)).size,6);
  for (const p of game.players.values()) assert.ok(p.alive && game.inSafeZone(p));
});

test("rescue requires proximity and a clear path, supports a disconnected casualty, and cannot repeat", () => {
  const {game,p}=match();
  const target={...p,id:"b",x:p.x+4,hp:1,hunger:0};
  game.players.set("b",target);
  metabolism(game,target);
  const revive=()=>game.handle(p.id,{type:"revive",targetId:"b"});
  assert.throws(revive);
  assert.throws(()=>game.handle("b",{type:"move",vx:1,vy:0}));
  target.x=p.x+1;
  setTile(game.world,target.x,target.y,TILE.WALL);
  assert.throws(revive);
  setTile(game.world,target.x,target.y,TILE.GRASS);
  game.removePlayer("b");
  revive();
  assert.equal(target.downUntil,0);
  assert.equal(target.hp,30);
  assert.ok(target.sleeping && !target.alive);
  assert.throws(revive);
});

test("building cannot hide attacks, and return warnings account for route length and speed", async () => {
  const {objective}=await import("../public/guidance.js");
  const {game,home}=match();
  const s=game.snapshot().payload, me=s.players[0];
  const tip=()=>objective(me,s,home,40,"wall",null,id=>itemById[id]);
  assert.equal(tip().urgent,false);
  me.x+=60;me.homeSteps=90;me.speed=3;
  assert.match(tip().text,/90 格.*30 秒/);
  me.speed=5;
  assert.equal(tip().urgent,false);
  s.monsters=[{x:me.x,y:me.y,strike:{x:me.x,y:me.y,radius:1}}];
  assert.match(tip().text,/红圈/);
});

test("only successful gathering generates a timed animation",()=>{
  const {game,p}=match();
  setTile(game.world,p.x,p.y,TILE.FOREST);
  game.interact(p,p.x,p.y,null,TILE.STONE);
  assert.equal(p.work,null);
  game.interact(p,p.x,p.y,null,TILE.FOREST);
  assert.equal(game.snapshot().payload.players[0].work.kind,TILE.FOREST);
  advance(game,1);
  assert.equal(game.snapshot().payload.players[0].work,null);
});
