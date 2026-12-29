import { randomUUID } from "node:crypto";
import { BUILD } from "../shared/protocol.js";
import { HOUSING, ticks, totalCount, upgradeCost } from "../shared/balance.js";
import { TILE, dist, inBounds, tileAt, setTile, houseAt } from "./world.js";
import { houseById } from "./data.js";

function online(game,id) {
  const p = game.players.get(id);
  return p?.alive && p.connected ? p : null;
}

function exact(player, expected) {
  return player.inventory.findIndex(item=>item.uid===expected.uid &&
    item.count===expected.count && item.durability===expected.durability);
}

export function cleanOffers(game) {
  // Resolve disbanded teams before checking invitations that reference them.
  for (const p of game.players.values()) {
    if (p.team && (!online(game,p.id) || ![...game.players.values()].some(q=>q!==p && q.team===p.team && online(game,q.id)))) p.team=null;
  }
  game.offers = game.offers.filter(o=>{
    const a = online(game,o.from), b = online(game,o.to);
    if (!a || !b || game.tick >= o.until) return false;
    if (o.kind==="team") return !b.team && a.team===o.team;
    return exact(a,o.give)>=0 && exact(b,o.want)>=0;
  });
}

export function cooperate(game,p,msg) {
  cleanOffers(game);
  if (msg.action==="leave") {
    p.team=null;
    cleanOffers(game);
    return;
  }
  if (["accept","cancel"].includes(msg.action)) {
    const o=game.offers.find(o=>o.id===msg.id);
    if (!o || (p.id!==o.to && !(msg.action==="cancel" && p.id===o.from))) throw new Error("邀请已失效");
    game.offers=game.offers.filter(row=>row!==o);
    if (msg.action==="cancel") return;
    const a=online(game,o.from);
    if (o.kind==="team") {
      a.team=p.team=a.team || randomUUID();
    } else {
      // Revalidate both exact stacks before exchanging, even when both bags are full.
      const i=exact(a,o.give), j=exact(p,o.want);
      if (i<0 || j<0) throw new Error("物品已改变，请重新交易");
      const mine=a.inventory[i],theirs=p.inventory[j];
      [mine.cell,theirs.cell]=[theirs.cell,mine.cell];
      [a.inventory[i],p.inventory[j]]=[theirs,mine];
    }
    cleanOffers(game);
    return;
  }
  const other=online(game,msg.target);
  if (!other || other===p) throw new Error("请选择在线的其他幸存者");
  const offer={id:randomUUID(),kind:msg.action,from:p.id,to:other.id,until:game.tick+ticks(60)};
  if (msg.action==="team") {
    if (other.team) throw new Error("对方已有队伍");
    offer.team=p.team;
  } else if (msg.action==="trade") {
    const give=p.inventory.find(i=>i.uid===msg.give), want=other.inventory.find(i=>i.uid===msg.want);
    if (!give || !want) throw new Error("双方都需选择物品");
    offer.give={...give};
    offer.want={...want};
  } else throw new Error("未知操作");
  game.offers=game.offers.filter(o=>o.from!==p.id || o.to!==other.id || o.kind!==offer.kind);
  game.offers.push(offer);
}

export function construct(game,p,{x,y,kind}) {
  if (!Object.hasOwn(BUILD,kind) || !Number.isInteger(x) || !Number.isInteger(y) ||
      !inBounds(x,y) || dist(p.x,p.y,x,y)>3.5) throw new Error("请点选身边 3 格内的地块");
  const world=game.world;
  const house=houseAt(world,x,y) || world.houses.find(h=>h.door.x===x && h.door.y===y);
  const wall=world.walls.find(w=>w.x===x && w.y===y);
  if (kind==="upgrade") {
    if (!house || house.ownerId!==p.id || !house.durability) throw new Error("请选择自己的完好住所");
    if ((house.level||1)>=HOUSING.levelCap) throw new Error("住所已满级");
    const {wood,stone}=upgradeCost(house.level);
    if (totalCount(p.inventory,"wood")<wood || totalCount(p.inventory,"stone")<stone) {
      throw new Error("升级需要"+wood+"斤木材"+(stone?"、"+stone+"斤石料":""));
    }
    game.spend(p,"wood",wood);
    if (stone) game.spend(p,"stone",stone);
    house.level=(house.level||1)+1;
    house.safeRadius++;
    house.defense++;
    house.maxDurability+=HOUSING.upgradeHp;
    house.durability+=HOUSING.upgradeHp;
    return;
  }
  if (kind==="remove") {
    if (wall?.ownerId===p.id) {
      world.walls.splice(world.walls.indexOf(wall),1);
      setTile(world,x,y,TILE.GRASS);
    } else if (house?.built && house.ownerId===p.id) {
      world.houses.splice(world.houses.indexOf(house),1);
      setTile(world,house.cx,house.cy,TILE.GRASS);
      setTile(world,house.door.x,house.door.y,TILE.GRASS);
      game.monsters=game.monsters.filter(m=>m.houseId!==house.id);
    } else throw new Error("只能拆除自己建的木墙或营地帐篷");
    game.giveLoot(p,"wood",1);
    return;
  }
  const clear=(x,y)=>inBounds(x,y) && tileAt(world,x,y)===TILE.GRASS &&
    !world.houses.some(h=>h.tiles.some(t=>t.x===x && t.y===y) || (h.door.x===x && h.door.y===y));
  const overlaps=(a,x,y,radius)=>{
    const nearestX=Math.max(x-.5,Math.min(x+.5,a.x));
    const nearestY=Math.max(y-.5,Math.min(y+.5,a.y));
    return Math.hypot(a.x-nearestX,a.y-nearestY)<radius;
  };
  const occupied=(x,y)=>[...game.players.values()].some(a=>(a.alive || a.downUntil) && overlaps(a,x,y,.28)) ||
    game.monsters.some(a=>a.alive!==false && overlaps(a,x,y,.3));
  if (!clear(x,y) || occupied(x,y)) throw new Error("请选无人占用的草地");
  if (game.drops.some(d=>Math.round(d.x)===x && Math.round(d.y)===y)) throw new Error("地上有战利品，暂时不能建造");
  if (world.houses.some(h=>h.ownerId!==p.id && dist(x,y,h.door.x,h.door.y)<3)) throw new Error("请远离其他玩家的家门");
  if (kind==="wall") {
    game.spend(p,"wood",BUILD.wall.cost);
    setTile(world,x,y,TILE.WALL);
    world.walls.push({x,y,ownerId:p.id,hp:HOUSING.wallHp});
    return;
  }
  if (game.isNight || !clear(x,y+1) || world.houses.some(h=>dist(x,y,h.cx,h.cy)<4)) throw new Error("白天选离住所至少 4 格的草地，下方留一格做门");
  game.spend(p,"wood",BUILD.tent.cost);
  const spec=houseById.tent;
  world.houses.push({...spec,id:randomUUID(),houseId:"tent",ownerId:p.id,built:true,cx:x,cy:y,
    door:{x,y:y+1},tiles:[{x,y}],durability:spec.maxDurability});
  setTile(world,x,y,TILE.HOUSE);
  setTile(world,x,y+1,TILE.DOOR);
}
