// Pure coordinate sampling keeps the client and server in agreement, including
// negative coordinates. Only player-made changes need to travel over the wire.
export const LIMIT = 1_000_000;
export const TILE = {
  GRASS: 0, FOREST: 1, WATER: 2, HOUSE: 4, DOOR: 5, WALL: 6,
  BERRIES: 7, STONE: 8,
};
export const RESOURCE_NAMES = {
  [TILE.FOREST]: "伐木", [TILE.WATER]: "取浑水",
  [TILE.BERRIES]: "摘浆果", [TILE.STONE]: "拾石料",
};

export function inBounds(x, y) {
  return x >= -LIMIT && x <= LIMIT && y >= -LIMIT && y <= LIMIT;
}

function randomAt(seed, x, y) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(seed, x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = x - i, v = y - j;
  const a = randomAt(seed, i, j), b = randomAt(seed, i + 1, j);
  const c = randomAt(seed, i, j + 1), d = randomAt(seed, i + 1, j + 1);
  const top = a + (b - a) * u * u * (3 - 2 * u);
  const bottom = c + (d - c) * u * u * (3 - 2 * u);
  return top + (bottom - top) * v * v * (3 - 2 * v);
}

// A branching ridge links the six starting lots. Fade into natural relief
// beyond the doors so the protected area has no rectangular shoreline.
function startingRidge(x, y) {
  const ax = Math.abs(x), ay = Math.abs(y);
  if (ax > 38 || ay > 33) return 0;
  const spine = Math.hypot(Math.max(0, ax - 24), ay);
  const branch = Math.hypot(Math.min(ax, Math.abs(ax - 24)), Math.max(0, ay - 19));
  const t = Math.max(0, Math.min(1, (13 - Math.min(spine + 2, branch)) / 9));
  return 0.42 * t * t * (3 - 2 * t);
}

export function terrainAt(seed, x, y) {
  if (!inBounds(x, y)) return TILE.WATER;

  // Domain warp followed by rotated octaves. Sample in world coordinates
  // so adjacent views share shorelines without loading neighboring chunks.
  const u = x + 16 * (noise(seed + 11, x / 23, y / 23) - 0.5);
  const v = y + 16 * (noise(seed + 12, x / 23, y / 23) - 0.5);
  const a = 0.8 * u + 0.6 * v, b = 0.8 * v - 0.6 * u;
  const elevation =
    0.32 * noise(seed + 13, a / 51, b / 51) +
    0.40 * noise(seed + 14, u / 17, v / 17) +
    0.20 * noise(seed + 15, (a + b) / 10, (a - b) / 10) +
    0.08 * noise(seed + 16, u / 2.8, v / 2.8);
  if (elevation + startingRidge(x, y) < 0.355) return TILE.WATER;

  // Wet lowlands favor woods, with independent regional climate and gaps.
  const moisture = 0.40 * noise(seed + 21, a / 34, b / 34)
    + 0.38 * noise(seed + 22, u / 10, v / 10)
    + 0.22 * noise(seed + 23, a / 3, b / 3)
    + 0.32 * (0.5 - elevation);
  if (moisture + 0.12 * randomAt(seed + 7, x, y) > 0.655) return TILE.FOREST;
  const cover = randomAt(seed + 27, x, y);
  if (moisture > 0.43 && cover < 0.052) return TILE.BERRIES;
  if (elevation > 0.47 && cover > 0.949) return TILE.STONE;
  return TILE.GRASS;
}
