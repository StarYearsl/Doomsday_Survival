import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"));
}

export const identities = readJson("identities.json");
export const houses = readJson("houses.json");
export const items = readJson("items.json");
const recipes = readJson("recipes.json");
export const blueprints = [];
for (const spec of items) {
  if (!recipes[spec.id]) continue;
  spec.recipe = recipes[spec.id];
  spec.basic = !spec.requiresBlueprint;
  if (!spec.basic) blueprints.push({
    id: "bp_"+spec.id, name: spec.name+"图纸", kind:"blueprint", rarity:spec.rarity, unlock:spec.id, stack:5
  });
}
items.push(...blueprints);
export const loot = readJson("loot.json");
export const eras = readJson("eras.json");
export const monsters = readJson("monsters.json");

export const identityById = Object.fromEntries(identities.map((row) => [row.id, row]));
export const houseById = Object.fromEntries(houses.map((row) => [row.id, row]));
export const itemById = Object.fromEntries(items.map((row) => [row.id, row]));
for (const [id,recipe] of Object.entries(recipes)) {
  if (!itemById[id]?.recipe || !Object.keys(recipe).length) throw new Error("无效配方 "+id);
  for (const [key,n] of Object.entries(recipe)) {
    if (!itemById[key] || !Number.isInteger(n) || n<1) throw new Error("无效原料 "+id+" / "+key);
  }
}
export const monsterById = Object.fromEntries(monsters.map((row) => [row.id, row]));
