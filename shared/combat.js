import { TILE } from "./terrain.js";
import { reach } from "./balance.js";

// Traverse every grid square crossed by a short attack segment, even on
// negative coordinates. Water and foliage do not stop a projectile.
export function clearLine(tileAt, from, to) {
  let x = Math.round(from.x), y = Math.round(from.y);
  const endX = Math.round(to.x), endY = Math.round(to.y);
  const dx = to.x - from.x, dy = to.y - from.y;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const stepX = dx ? 1 / Math.abs(dx) : Infinity;
  const stepY = dy ? 1 / Math.abs(dy) : Infinity;
  let nextX = dx ? (x + sx * 0.5 - from.x) / dx : Infinity;
  let nextY = dy ? (y + sy * 0.5 - from.y) / dy : Infinity;
  const solid = (x, y) => {
    const tile = tileAt(x, y);
    return tile === TILE.HOUSE || tile === TILE.WALL;
  };
  while (x !== endX || y !== endY) {
    if (x !== endX && y !== endY && Math.abs(nextX - nextY) < 1e-9) {
      if (solid(x + sx, y) && solid(x, y + sy)) return false;
      x += sx; nextX += stepX;
      y += sy; nextY += stepY;
    } else if (y === endY || (x !== endX && nextX < nextY)) {
      x += sx; nextX += stepX;
    } else {
      y += sy; nextY += stepY;
    }
    if (solid(x, y)) return false;
  }
  return true;
}

export function canHit(from, target, weapon, vision, tileAt) {
  const d = Math.hypot(target.x - from.x, target.y - from.y);
  return target.hp > 0 && d <= Math.min(vision, reach(weapon)) && clearLine(tileAt, from, target);
}

// Left-click uses the aiming cone. Interaction chooses the closest valid
// enemy. Both paths share the same sight, range and obstacle checks.
export function attackTarget(from, monsters, weapon, vision, tileAt, angle) {
  const aimed = Number.isFinite(angle);
  const ux = aimed ? Math.cos(angle) : 0, uy = aimed ? Math.sin(angle) : 0;
  let best = Infinity, selected = null;
  for (const m of monsters) {
    if (!canHit(from, m, weapon, vision, tileAt)) continue;
    const dx = m.x - from.x, dy = m.y - from.y, d = Math.hypot(dx, dy);
    const forward = dx * ux + dy * uy, side = Math.abs(dx * uy - dy * ux);
    if (aimed && (weapon?.ranged ? forward < 0 || side > 0.56 : forward < d * 0.4)) continue;
    const score = d + side;
    if (score < best) {
      best = score;
      selected = m;
    }
  }
  return selected;
}
