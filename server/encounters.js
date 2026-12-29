import { ticks, clamp } from "../shared/balance.js";
import { monsterById } from "./data.js";
import { chebyshev, dist, isWalkable } from "./world.js";

// The last wave leaves time for combat before dawn. Scale the schedule with
// the configured night length, including deliberately shortened local games.
export function nightWaves(day, duration) {
  const s = "shambler", b = "brute";
  const groups = day === 1 ? [[s], [b]]
    : day === 2 ? [[s], [s], [b]]
    : day === 3 ? [[s], [s, b], [s]]
    : day <= 5 ? [[s, s], [b], [s, b]]
    : day === 6 ? [[s, b], [s, s], [s, b]]
    : [[s, b], [s, b], [s, b]];
  const times = day === 1 ? [0.07, 0.52] : [0.05, 0.38, 0.72];
  return groups.map((types, i) => ({ at: Math.floor(times[i] * duration), types }));
}

export function monsterStats(type, day, night) {
  const spec = monsterById[type];
  const rank = clamp(day - 1, 0, 9);
  const hp = Math.round(spec.hp * (1 + 0.065 * rank));
  return {
    type, name: spec.name,
    hp, maxHp: hp,
    damage: Math.round(spec.damage * (1 + 0.06 * rank)),
    houseDamage: spec.houseDamage + Math.floor(rank / 3),
    speed: spec.speed + rank * 0.035 + (night ? 0.15 : 0),
    aggro: spec.aggro, windup: ticks(spec.windup), interval: ticks(spec.interval),
  };
}

export function siegeSpot(game, house, index) {
  const { x, y } = house.door;
  const side = index % 2 ? -1 : 1;
  const offsets = [[2, 1], [1, 2], [3, 0], [2, 2], [0, 3], [-2, 1], [-1, 2], [-3, 0]];
  const edge = game.world.walls.reduce((r, wall) => {
    const d = chebyshev(x, y, wall.x, wall.y);
    return d <= 6 && wall.y >= y - 1 ? Math.max(r, d) : r;
  }, 0);
  const candidates = offsets.map(([dx, dy]) => ({ x: x + dx * side, y: y + dy }))
    .filter(p => chebyshev(x, y, p.x, p.y) > edge);
  // If the door has been walled in, spawn outside the fortifications.
  for (let r = Math.max(3, edge + 1); r <= 10; r++) {
    for (let i = 0; i <= r; i++) {
      for (const sign of [side, -side]) {
        candidates.push({ x: x + r * sign, y: y + i }, { x: x + i * sign, y: y + r });
      }
    }
  }
  const actors = [...game.players.values(), ...game.monsters].filter(a => a.hp > 0);
  const walkable = p => isWalkable(game.world, p.x, p.y);
  return candidates.find(p => walkable(p) && !actors.some(a => dist(a.x, a.y, p.x, p.y) < 1.3))
    || candidates.find(walkable);
}
