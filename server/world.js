import { LIMIT, TILE, inBounds, terrainAt } from "../shared/terrain.js";
import { houseById } from "./data.js";

export { TILE, inBounds };

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function tileAt(world, x, y) {
  const key = `${x},${y}`;
  const known = world.tiles[key] ?? world.terrain.get(key);
  if (known !== undefined) return known;
  const tile = terrainAt(world.seed, x, y);
  if (world.terrain.size >= 32768) world.terrain.clear();
  world.terrain.set(key, tile);
  return tile;
}

export function setTile(world, x, y, tile) {
  if (!inBounds(x, y)) return;
  const key = `${x},${y}`;
  const base = terrainAt(world.seed, x, y);
  if (tile === base) delete world.tiles[key];
  else world.tiles[key] = tile;
  world.changes[key] = tile;
}

export function deplete(world, x, y, day) {
  const key = `${x},${y}`;
  const tile = tileAt(world, x, y);
  const delay = { [TILE.BERRIES]: 2, [TILE.FOREST]: 3, [TILE.STONE]: 4 }[tile];
  if (!delay) return;
  delete world.resources[key];
  world.regrowth.set(key, { x, y, tile, day: day + delay });
  setTile(world, x, y, TILE.GRASS);
}

export function regrow(world, day) {
  for (const [key, node] of world.regrowth) {
    if (node.day > day) continue;
    world.regrowth.delete(key);
    if (tileAt(world, node.x, node.y) === TILE.GRASS) setTile(world, node.x, node.y, node.tile);
  }
}

function walkable(tile) {
  return tile !== TILE.WATER && tile !== TILE.WALL && tile !== TILE.HOUSE;
}

export function isWalkable(world, x, y) {
  return walkable(tileAt(world, x, y));
}

export function tileIndex(value) {
  return Math.max(-LIMIT, Math.min(LIMIT, Math.round(value)));
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

export function chebyshev(ax, ay, bx, by) {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

export function canStand(world, x, y, radius = 0.28) {
  if (Math.max(Math.abs(x), Math.abs(y)) + radius > LIMIT + 0.5) return false;
  const minX = Math.floor(x - radius + 0.5);
  const maxX = Math.floor(x + radius + 0.5);
  const minY = Math.floor(y - radius + 0.5);
  const maxY = Math.floor(y + radius + 0.5);
  for (let ty = minY; ty <= maxY; ty += 1) {
    for (let tx = minX; tx <= maxX; tx += 1) {
      if (isWalkable(world, tx, ty)) continue;
      const nearestX = Math.max(tx - 0.5, Math.min(tx + 0.5, x));
      const nearestY = Math.max(ty - 0.5, Math.min(ty + 0.5, y));
      if (Math.hypot(x - nearestX, y - nearestY) < radius) return false;
    }
  }
  return true;
}

export function slideMove(world, x, y, dx, dy, radius = 0.28) {
  let nx = x;
  let ny = y;
  if (canStand(world, x + dx, y, radius)) nx = x + dx;
  if (canStand(world, nx, y + dy, radius)) ny = y + dy;
  return { x: nx, y: ny };
}

export function houseAt(world, x, y) {
  return world.houses.find((house) => house.tiles.some((tile) => tile.x === x && tile.y === y)) || null;
}

export function safeHouseAt(world, x, y) {
  return (
    world.houses.find((house) => house.durability > 0 && chebyshev(x, y, house.cx, house.cy) <= house.safeRadius) ||
    null
  );
}

export function isSafeTile(world, x, y) {
  return Boolean(safeHouseAt(world, x, y));
}

export function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Walk the actual paths from the door. A lake behind an impassable shore
// does not count as a local supply. Keep the paths linking the six lots dry.
function stockLot(world, door, random) {
  const queue = [{ ...door, steps: 0 }], seen = new Set([`${door.x},${door.y}`]);
  const count = new Map();
  let water = false;
  for (let i = 0; i < queue.length; i++) {
    const { x, y, steps } = queue[i];
    const tile = tileAt(world, x, y);
    if (steps <= 9) count.set(tile, (count.get(tile) || 0) + 1);
    if (steps >= 16) continue;
    for (const next of neighbors(x, y)) {
      const key = `${next.x},${next.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (tileAt(world, next.x, next.y) === TILE.WATER) water = true;
      else if (isWalkable(world, next.x, next.y)) queue.push({ ...next, steps: steps + 1 });
    }
  }
  const pick = list => list[Math.floor(random() * list.length)];
  if (!water) {
    const suitable = ({x, y}) =>
      Math.abs(y) > 2 && Math.min(Math.abs(x), Math.abs(Math.abs(x) - 24)) > 2 &&
      world.houses.every(h => chebyshev(x, y, h.cx, h.cy) > 7 &&
        Math.abs(x - h.door.x) + Math.abs(y - h.door.y) > 9);
    const origin = pick(queue.filter(p => p.steps >= 11 && p.steps <= 15 && suitable(p)));
    if (origin) {
      const size = 5 + Math.floor(random() * 9);
      const pool = [origin];
      setTile(world, origin.x, origin.y, TILE.WATER);
      for (let n = 1; n < size; n++) {
        const edge = pool.flatMap(p => neighbors(p.x, p.y)).filter(p =>
          suitable(p) && dist(p.x, p.y, origin.x, origin.y) <= 3 &&
          tileAt(world, p.x, p.y) !== TILE.WATER);
        if (!edge.length) break;
        const next = pick(edge);
        setTile(world, next.x, next.y, TILE.WATER);
        pool.push(next);
      }
    }
  }
  const near = queue.filter(p => p.steps >= 4 && p.steps <= 9);
  const grass = near.filter(p => tileAt(world, p.x, p.y) === TILE.GRASS);
  // In a dense forest, open small clearings for resources as needed.
  const trees = near.filter(p => tileAt(world, p.x, p.y) === TILE.FOREST);
  for (const [tile, min] of [[TILE.FOREST, 6], [TILE.BERRIES, 2], [TILE.STONE, 2]]) {
    for (let n = count.get(tile) || 0; n < min; n++) {
      const free = grass.length ? grass : trees;
      if (!free.length) break;
      const [p] = free.splice(Math.floor(random() * free.length), 1);
      setTile(world, p.x, p.y, tile);
    }
  }
}

function occupyHouse(world, house) {
  const half = Math.floor((house.size - 1) / 2);
  const left = house.cx - half, top = house.cy - half;
  for (let y = top; y < top + house.size; y++) {
    for (let x = left; x < left + house.size; x++) {
      setTile(world, x, y, TILE.HOUSE);
      house.tiles.push({ x, y });
    }
  }
  // The spawn, repair point and siege target are on the path in front of the wall.
  const x = house.cx, y = top + house.size;
  house.door = { x, y };
  setTile(world, x, y, TILE.DOOR);
  for (const dx of [-1, 1]) {
    setTile(world, x + dx, y, TILE.GRASS);
    setTile(world, x + 2 * dx, y, TILE.FOREST);
  }
  setTile(world, x, y + 1, TILE.GRASS);
}

export function createWorld(players, seed = Date.now()) {
  const rng = mulberry32(seed);
  const world = {
    seed,
    size: LIMIT * 2 + 1,
    tiles: {},
    terrain: new Map(),
    changes: {},
    houses: [],
    resources: {},
    regrowth: new Map(),
    walls: [],
  };

  // Six separated lots share a raised starting ridge. Assign them without
  // replacement so even six large shelters have independent safe zones.
  const lots = [-12, 12].flatMap(y => [-24, 0, 24].map(x => ({x, y})));
  for (const player of players) {
    const spec = houseById[player.house.houseId];
    const [lot] = lots.splice(Math.floor(rng() * lots.length), 1);
    const house = {
      id: `house-${player.id}`,
      ownerId: player.id,
      houseId: spec.id,
      name: spec.name,
      cx: lot.x,
      cy: lot.y + Math.floor(rng() * 9) - 4,
      size: spec.size,
      defense: spec.defense,
      safeRadius: spec.safeRadius,
      durability: spec.maxDurability,
      maxDurability: spec.maxDurability,
      color: spec.color,
      tiles: [],
      door: null,
    };
    occupyHouse(world, house);
    world.houses.push(house);
    player.houseState = house;
    player.x = house.door.x;
    player.y = house.door.y;
  }
  for (const house of world.houses) stockLot(world, house.door, rng);
  return world;
}

// Manhattan A* on a four-way grid. On equal scores, prefer nodes nearer
// the destination so an open plain takes linear work rather than a flood fill.
function earlier(a, b) {
  return a.score < b.score || (a.score === b.score && a.remaining < b.remaining);
}

function push(heap, node) {
  let i = heap.length;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!earlier(node, heap[parent])) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = node;
}

function pop(heap) {
  const first = heap[0], last = heap.pop();
  if (heap.length) {
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && earlier(heap[child + 1], heap[child])) child++;
      if (!earlier(heap[child], last)) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
  }
  return first;
}

function route(node) {
  const path = [];
  for (; node.prev; node = node.prev) path.push([node.x, node.y]);
  return path.reverse();
}

export function findPath(world, sx, sy, tx, ty, options = {}) {
  sx = tileIndex(sx);
  sy = tileIndex(sy);
  tx = tileIndex(tx);
  ty = tileIndex(ty);
  if ((sx === tx && sy === ty) || !isWalkable(world, tx, ty)) return [];
  const key = (x, y) => (x + LIMIT) * (LIMIT * 2 + 1) + y + LIMIT;
  const distance = (x, y) => Math.abs(tx - x) + Math.abs(ty - y);
  const initial = distance(sx, sy);
  let best = {x:sx, y:sy, steps:0, remaining:initial, score:initial};
  const open = [best];
  const costs = new Map([[key(sx, sy), 0]]);
  let budget = options.budget ?? (options.partial ? 2048 : 1024);
  while (open.length && budget-- > 0) {
    const current = pop(open);
    if (!current.remaining) return route(current);
    if (current.steps > costs.get(key(current.x, current.y))) continue;
    if (current.remaining < best.remaining) best = current;
    if (options.partial && initial - best.remaining >= 96) return route(best);

    for (const [dx, dy] of DIRS) {
      const x = current.x + dx, y = current.y + dy;
      const id = key(x, y);
      const tile = tileAt(world, x, y);
      const breach = options.breach && tile === TILE.WALL;
      const steps = current.steps + (breach ? 5 : 1);
      if (costs.get(id) <= steps) continue;
      if ((!walkable(tile) && !breach) || (options.forestOnly && tile !== TILE.FOREST)) continue;
      if (options.avoidSafe && isSafeTile(world, x, y)) continue;
      costs.set(id, steps);
      const remaining = distance(x, y);
      push(open, {x, y, steps, remaining, score:steps + remaining, prev:current});
    }
  }
  return options.partial ? route(best) : [];
}

export function neighbors(x, y) {
  return DIRS.map(([dx, dy]) => ({ x: x + dx, y: y + dy })).filter((pos) => inBounds(pos.x, pos.y));
}

// Settle newcomers on an untouched lot. Never regenerate an existing base.
export function settle(world, player, people, monsters, drops) {
  const spec = houseById[player.house.houseId];
  const occupied = [...people, ...monsters, ...drops, ...world.houses.map(h=>h.door)];
  for (let n=0; n<10000; n++) {
    const x = (n%3-1)*24;
    const y = (n%2 ? -1 : 1)*(12+24*Math.floor(n/6));
    if (occupied.some(p=>chebyshev(x,y,p.x,p.y)<10)) continue;
    let free = true;
    for (let j=y-2;j<=y+3;j++) for (let i=x-2;i<=x+2;i++) {
      const k=i+","+j;
      if (k in world.tiles || world.regrowth.has(k) || world.resources[k]) free=false;
    }
    if (!free) continue;
    const house = {...spec, id:"house-"+player.id, ownerId:player.id, houseId:spec.id,
      cx:x, cy:y, tiles:[], durability:spec.maxDurability};
    occupyHouse(world,house);
    world.houses.push(house);
    player.houseState=house;
    Object.assign(player,house.door);
    return;
  }
  throw new Error("暂无可用地块");
}
