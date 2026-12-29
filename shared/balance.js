import { BUILD, CAPACITY, TICK_MS } from "./protocol.js";

// Times are in seconds. Keep calculations shared between simulation and UI.
export const ticks = seconds => Math.round(seconds * 1000 / TICK_MS);
export const perSecond = ticks(1);
export const roundHp = value => Math.round(value * 10) / 10;
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export const SURVIVAL = {
  hunger: 0.30, thirst: 0.36,
  starvation: 1, dehydration: 1.5,
  recovery: 0.6, recoveryThreshold: 45, recoveryWait: 6,
  low: 25, consumeDelay: 0.8, gatherDelay: 0.55, repairDelay: 0.75,
  reach: 1.45, lootSeconds: 60,
};

// Match the server's per-second drain in thousandths, including fractional
// era modifiers. A reserve exactly equal to the cost runs out at dawn.
export function survivalCost(major, seconds = 1) {
  const cost = (base, multiplier) => Math.round(base * multiplier * 1000) * seconds / 1000;
  return {
    hunger: cost(SURVIVAL.hunger, major.hungerMul),
    thirst: cost(SURVIVAL.thirst, major.thirstMul),
  };
}

export const HOUSING = {
  repair: 12, reinforceCost: 3, reinforceHp: 30,
  levelCap: 4, upgradeHp: 40, wallHp: 45,
};

export const STAT_LIMITS = { strength: 18, agility: 16, vision: 16 };

export const BLUEPRINT = { after: 4, step: 0.06, maxBonus: 0.42 };
export function blueprintChance(base, misses) {
  const extra = Math.max(0, misses - BLUEPRINT.after + 1) * BLUEPRINT.step;
  return Math.min(0.9, base + Math.min(extra, BLUEPRINT.maxBonus));
}

export function upgradeCost(level = 1) {
  const extra = (level - 1) * 2;
  return { wood: BUILD.upgrade.cost + extra, stone: extra };
}

export function moveSpeed(agility, major) {
  return (2.6 + Math.min(agility, STAT_LIMITS.agility) * 0.18) * major.moveMul;
}

export function sight(vision, minor, night, light = 0) {
  const base = Math.min(vision, STAT_LIMITS.vision) + minor.visionDelta - (night ? 2 : 0);
  // A torch should still help when fog and night have hit the minimum sight.
  return Math.max(3, base) + light;
}

export const ARMOR_SCALE = 20;
export function reduction(armor) {
  return armor / (ARMOR_SCALE + armor);
}

export function damageTaken(power, armor) {
  return Math.max(1, roundHp(power * (1 - reduction(armor))));
}

export function reach(weapon) {
  return weapon?.range ?? 1.35;
}

export function attackDelay(weapon) {
  return weapon?.interval ?? 0.6;
}

export function healing(spec, identity) {
  if (spec.kind !== "heal") return spec.hp || 0;
  return Math.round(spec.hp * (identity?.healingMul || 1));
}

export function totalCount(inventory, itemId) {
  return inventory.reduce((n, row) => n + (row.itemId === itemId ? row.count : 0), 0);
}

// A full inventory can still craft if the output stacks, or spending the
// ingredients clears at least one cell in the same transaction.
export function fitsCraft(inventory, spec) {
  if (inventory.length < CAPACITY) return true;
  if (spec.stack && inventory.some(i => i.itemId === spec.id && i.count < spec.stack)) return true;
  return Object.entries(spec.recipe).some(([id, cost]) =>
    inventory.some(i => i.itemId === id && i.count <= cost));
}

// Recover only part of the original material cost. Consumables never come back.
export function salvageYield(spec, item) {
  const result = {};
  if (spec.kind !== "equip" || !spec.recipe || !item.maxDurability) return result;
  const fraction = clamp(item.durability / item.maxDurability, 0, 1);
  for (const [id, n] of Object.entries(spec.recipe)) {
    if (!["wood", "stone", "scrap"].includes(id)) continue;
    const recovered = Math.floor(n * fraction / 2);
    if (recovered > 0) result[id] = recovered;
  }
  return result;
}
