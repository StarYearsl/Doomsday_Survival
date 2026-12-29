import { houses, itemById, loot } from "./data.js";

function pickWeighted(rows, weightOf, random) {
  const total = rows.reduce((sum, row) => sum + weightOf(row), 0);
  let roll = random() * total;
  for (const row of rows) {
    roll -= weightOf(row);
    if (roll <= 0) return row;
  }
  return rows[rows.length - 1];
}

export function rollHouse(random = Math.random) {
  const house = pickWeighted(houses, (row) => row.weight, random);
  return {
    houseId: house.id,
    name: house.name,
    defense: house.defense,
    safeRadius: house.safeRadius,
    maxDurability: house.maxDurability,
  };
}

export function rollSupply(identity, random = Math.random) {
  const luck = identity?.weaponLuck || 1;
  const bag = [];
  const starter = identity?.startItems || [];
  const missing = ["food", "drink"].filter(kind => !starter.some(id => itemById[id].kind === kind));
  const drawnSlots = new Set();
  for (let i = 0; i < loot.supplyRolls; i += 1) {
    const pool = loot.entries.filter(({id}) => {
      const spec = itemById[id];
      if (missing[i]) return spec.kind === missing[i];
      return !spec.slot || (!starter.includes(id) && !drawnSlots.has(spec.slot));
    });
    const entry = pickWeighted(pool, row => row.weight * (row.weapon ? luck : 1), random);
    const count = entry.min + Math.floor(random() * (entry.max - entry.min + 1));
    const slot = itemById[entry.id].slot;
    if (slot) drawnSlots.add(slot);
    bag.push({ itemId: entry.id, count, name: itemById[entry.id].name });
  }
  return bag;
}

// Same rolls on reopening a chest after changing class. The new class can
// change the supply pool, but switching back cannot reroll the rewards.
export function chestRolls(player, kind, random) {
  const rolls = player.chestRolls[kind];
  let index = 0;
  return () => rolls[index++] ??= random();
}
