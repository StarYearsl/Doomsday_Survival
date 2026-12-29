import { terrainAt } from "./terrain.js";
import { CHAT_HISTORY } from "./protocol.js";

export function withChat(snapshot, entry) {
  if (!snapshot) return snapshot;
  const chat = [...snapshot.chat, entry].slice(-CHAT_HISTORY);
  return { ...snapshot, chat };
}

// A row with an id replaces the slot (spawn or roster change). A row without
// one patches the previous occupant. Null means the row did not change.
function mergeRows(previous, updates) {
  if (!updates) return previous;
  return updates.map((row, index) => {
    if (!row) return previous[index];
    return row.id !== undefined ? row : { ...previous[index], ...row };
  });
}

export function applyDelta(previous, delta) {
  const { baseTick, players, monsters, ...fields } = delta;
  if (!previous || previous.tick !== baseTick) return null;
  return {
    ...previous,
    ...fields,
    players: mergeRows(previous.players, players),
    monsters: mergeRows(previous.monsters, monsters),
  };
}

// Both sides sample the same terrain from the seed. A recovery snapshot
// replaces all overrides, including cells that have regrown since the gap.
export function localTerrain({seed, tiles}) {
  const cache = new Map();
  let overrides = new Map(Object.entries(tiles));
  function tileAt(x, y) {
    const key = x + "," + y;
    if (cache.has(key)) return cache.get(key);
    const tile = overrides.get(key) ?? terrainAt(seed, x, y);
    if (cache.size >= 32768) cache.clear();
    cache.set(key, tile);
    return tile;
  }
  function applyTerrain(changes, replacement) {
    if (replacement) {
      overrides = new Map(Object.entries(replacement));
      cache.clear();
      return true;
    }
    let changed = false;
    for (const [key, tile] of Object.entries(changes)) {
      const [x, y] = key.split(",").map(Number);
      if (tile === terrainAt(seed, x, y)) overrides.delete(key);
      else overrides.set(key, tile);
      cache.delete(key);
      changed = true;
    }
    return changed;
  }
  return { tileAt, applyTerrain };
}
