import { STAT_LIMITS, SURVIVAL, clamp, healing, survivalCost, ticks } from "../shared/balance.js";
import { identityById, eras } from "./data.js";

// Preserve hundredths through healing and damage. Rounding each second to
// tenths would turn both frozen (0.42) and scorching (0.36) into 0.4.
function changeHealth(player, delta) {
  player.hp = clamp(Math.round((player.hp + delta) * 100) / 100, 0, player.maxHp);
}

export function dealDamage(player, amount, cause, tick) {
  if (amount <= 0 || !player.alive) return;
  changeHealth(player, -amount);
  player.lastDamageAt = tick;
  player.lastDamage = cause;
  if (player.hp === 0) {
    player.alive = false;
    player.vx = player.vy = 0;
    player.path = [];
    player.moveTarget = null;
  }
}

export function spendStat(player, stat) {
  if (typeof stat !== "string" || !Object.hasOwn(STAT_LIMITS, stat)) throw new Error("无效属性");
  if (player.stats[stat] >= STAT_LIMITS[stat]) throw new Error("该属性已达到上限");
  if (player.statPoints[stat]) player.statPoints[stat]--;
  else if (player.points) player.points--;
  else throw new Error("没有可用技能点");
  player.stats[stat]++;
}

export function availableStats(player) {
  const left = stat => STAT_LIMITS[stat] - player.stats[stat] - player.statPoints[stat];
  const stats = Object.keys(STAT_LIMITS).filter(stat => left(stat) > 0);
  return stats.reduce((n, s) => n + left(s), 0) > player.points ? stats : [];
}

export function consume(player, spec, tick) {
  if (tick < player.consumeAt) throw new Error("使用物品过快");
  const hp = healing(spec, identityById[player.identityId]);
  const useful = (spec.hunger > 0 && player.hunger < 100) ||
    (spec.thirst > 0 && player.thirst < 100) || (hp > 0 && player.hp < player.maxHp);
  if (!useful) throw new Error("状态已满，已保留物品");
  if (hp < 0 && player.hp <= -hp) throw new Error("生命过低，请先加工或治疗");
  player.hunger = clamp(player.hunger + (spec.hunger || 0), 0, 100);
  player.thirst = clamp(player.thirst + (spec.thirst || 0), 0, 100);
  if (hp < 0) dealDamage(player, -hp, spec.name, tick);
  else changeHealth(player, hp);
  player.consumeAt = tick + ticks(SURVIVAL.consumeDelay);
}

// Called once per second. Keep the fractional weather cost without allowing
// round-off near zero to push starvation into the next second.
export function metabolism(game, player) {
  const major = eras.major[game.majorIndex], minor = eras.minor[game.minorIndex];
  const drain = (value, rate) => Math.max(0, Math.round((value - rate) * 1000) / 1000);
  const cost = survivalCost(major);
  player.hunger = drain(player.hunger, cost.hunger);
  player.thirst = drain(player.thirst, cost.thirst);
  if (!player.hunger) dealDamage(player, SURVIVAL.starvation, "饥饿", game.tick);
  if (!player.thirst) dealDamage(player, SURVIVAL.dehydration, "缺水", game.tick);
  if (minor.outdoorDamage && !game.inSafeZone(player)) {
    dealDamage(player, minor.outdoorDamage, minor.name, game.tick);
  }
  if (!player.alive || player.hp >= player.maxHp) return;
  if (game.tick - player.lastDamageAt < ticks(SURVIVAL.recoveryWait)) return;
  if (Math.min(player.hunger, player.thirst) < SURVIVAL.recoveryThreshold) return;
  changeHealth(player, SURVIVAL.recovery * major.regenMul);
}
