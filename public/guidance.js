import { BUILD, CAPACITY, STATS, TICK_MS } from "../shared/protocol.js";
import { RESOURCE_NAMES, inBounds, TILE } from "../shared/terrain.js";
import { HOUSING, SURVIVAL, survivalCost, totalCount, upgradeCost } from "../shared/balance.js";
import { attackTarget, clearLine } from "../shared/combat.js";

function atHouse(h, x, y) {
  return (h.door.x === x && h.door.y === y) || h.tiles.some(t => t.x === x && t.y === y);
}

export function findAction(me, s, weapon, spec) {
  if (!me.alive) return;
  const fallen = s.players.find(p=>p.downUntil > s.tick &&
    Math.hypot(me.x-p.x,me.y-p.y)<=SURVIVAL.reach && clearLine(s.tileAt,me,p));
  if (fallen) return {revive:fallen.id,label:"救援 "+fallen.name};
  const enemy = attackTarget(me, s.monsters, weapon, me.vision, s.tileAt);
  if (enemy) return { targetId: enemy.id, x: enemy.x, y: enemy.y, label: "攻击 " + enemy.name };
  const distance = (x, y) => Math.hypot(me.x - x, me.y - y);
  const nearby = s.drops.filter(d => d.ownerId === me.id && distance(d.x,d.y) <= SURVIVAL.reach &&
    clearLine(s.tileAt, me, d)).sort((a,b) => a.until-b.until);
  const drop = nearby.find(d => me.inventory.length < CAPACITY || d.items.some(item =>
    me.inventory.some(i => i.itemId === item.itemId && i.count < spec?.(i.itemId)?.stack)));
  if (drop) return { dropId:drop.id, label:"拾取战利品" };
  const wood = totalCount(me.inventory, "wood");
  const options = [];
  for (let x = Math.round(me.x) - 1; x <= Math.round(me.x) + 1; x++) {
    for (let y = Math.round(me.y) - 1; y <= Math.round(me.y) + 1; y++) {
      const d = distance(x, y);
      if (!inBounds(x, y) || d > SURVIVAL.reach) continue;
      const tile = s.tileAt(x, y);
      if (RESOURCE_NAMES[tile]) {
        options.push({ x, y, label: RESOURCE_NAMES[tile], resource: tile, d });
        continue;
      }
      if (tile !== TILE.DOOR && tile !== TILE.HOUSE) continue;
      const home = s.houses.find(h => atHouse(h, x, y));
      if (!home) continue;
      const mine = home.ownerId === me.id;
      const allied = me.team && s.players.some(p => p.id === home.ownerId && p.team === me.team);
      if (!mine && !allied) continue;
      if (home.durability < home.maxDurability) {
        const have = wood || totalCount(me.inventory, "scrap");
        options.push({ x, y, label: "修理住所", d: have ? -1 : 2 });
      } else if (mine && !home.reinforced && wood >= HOUSING.reinforceCost) {
        options.push({ x, y, label: "加固 · " + HOUSING.reinforceCost + "斤木材", d });
      }
    }
  }
  return options.sort((a, b) => a.d - b.d)[0] || (nearby.length ? { full:true, label:"整理背包" } : null);
}

export function clockText(s) {
  const seconds = Math.ceil((s.isNight ? s.nightSeconds : s.daySeconds) - s.timeOfDay * TICK_MS / 1000);
  const effect = s.minor.outdoorDamage ? "区外每秒 −" + s.minor.outdoorDamage + " 生命"
    : s.minor.visionDelta ? "目光 " + s.minor.visionDelta : "";
  const era = [s.major.name, s.minor.name, effect].filter(Boolean).join(" · ");
  const time = "第 " + s.day + " 天 · " + (s.isNight ? "夜晚" : "白天") + "　" +
    seconds + " 秒后" + (s.isNight ? "天亮" : "入夜");
  let wave = "";
  if (s.isNight) {
    const next = s.nextWaveAt == null ? 0 : Math.ceil((s.nextWaveAt - s.timeOfDay) * TICK_MS / 1000);
    wave = next ? "夜袭 " + (s.wave + 1) + " / " + s.waves + "　" + next + " 秒后抵达" : "最后一波已抵达";
  } else if (s.major.id !== "normal") {
    wave = "饱食消耗 +" + Math.round((s.major.hungerMul - 1) * 100) +
      "%　饮水消耗 +" + Math.round((s.major.thirstMul - 1) * 100) + "%";
  }
  return { seconds, time, wave, era };
}

// During the last minute of daylight there is still time for a supply run.
// Include berries in both totals. Raw meat and dirty water need processing
// before they can be eaten or drunk without taking damage.
export function supplyAdvice(me, s, seconds, itemSpec) {
  if (s.isNight || seconds > 60 || seconds <= 20) return;
  const cost = survivalCost(s.major, seconds + s.nightSeconds);
  let hunger = me.hunger, thirst = me.thirst;
  for (const item of me.inventory) {
    const spec = itemSpec(item.itemId);
    if (!spec || spec.hp < 0) continue;
    hunger += (spec.hunger || 0) * item.count;
    thirst += (spec.thirst || 0) * item.count;
  }
  const deficit = Math.round((cost.thirst - thirst) * 1000);
  if (deficit >= 0) {
    const water = itemSpec("bottle_water");
    if (!water?.thirst) return;
    const bottles = 1 + Math.floor(deficit / (water.thirst * 1000));
    const raw = totalCount(me.inventory, "dirty_water");
    const wood = totalCount(me.inventory, "wood");
    const action = raw < bottles ? "到水边按 E 取水" : wood < bottles ? "先伐木净水" : "按 Tab 净化浑水";
    return "过夜还需 " + bottles + " 瓶水 · " + action;
  }
  if (Math.round((cost.hunger - hunger) * 1000) >= 0) {
    return totalCount(me.inventory, "raw_meat") ? "过夜口粮不足 · 用木材把生肉做成肉干" :
      "过夜口粮不足 · 入夜前去摘浆果";
  }
}

export function objective(me, s, home, seconds, build, hover, itemSpec) {
  const wood = totalCount(me.inventory, "wood");
  const safe = s.houses.some(h => h.durability > 0 &&
    Math.max(Math.abs(Math.round(me.x) - h.cx), Math.abs(Math.round(me.y) - h.cy)) <= h.safeRadius);
  const warn = text => ({ text, urgent: true });
  const tip = text => ({ text: (safe ? "安全区　" : "") + text, urgent: false });
  if (me.downUntil) return warn("倒地 · "+Math.ceil((me.downUntil-s.tick)*TICK_MS/1000)+" 秒内请同伴靠近按 E 救援");
  if (!me.alive) return warn("你已倒下 · " + (me.lastDamage || "重伤") + "　等待本局结束");
  const nearby = s.monsters.filter(m => Math.hypot(me.x - m.x, me.y - m.y) <= me.vision);
  if (nearby.some(m => m.strike?.radius && Math.hypot(me.x - m.strike.x, me.y - m.strike.y) <= m.strike.radius)) {
    return warn("即将受击 · 走出红圈");
  }
  if (me.thirst <= SURVIVAL.low && me.thirst <= me.hunger) {
    if (totalCount(me.inventory, "bottle_water")) return warn("饮水偏低 · 用瓶装水补充");
    if (totalCount(me.inventory, "dirty_water")) return warn("饮水偏低 · 用 1 斤木材净化浑水");
    return warn("饮水偏低 · 到水边按 E 取水，Tab 打开制作");
  }
  if (me.hunger <= SURVIVAL.low) return warn("饱食偏低 · 补充食物或到红果丛旁按 E");
  if (me.hp <= me.maxHp * 0.3) return warn("生命垂危 · 用绷带或医疗包治疗");
  if (s.minor.outdoorDamage && !safe) return warn("雷雨伤害 · 退回青色安全区避雨");
  if (s.isNight && s.monsters.some(m => m.houseId === home.id)) {
    return warn(home.durability ? "家门遇袭 · 左键攻击，避开红圈" : "住所失守 · 击退敌人后按 E 修理");
  }
  const fallen = s.players.find(p=>p.downUntil>s.tick);
  if (fallen) return warn(fallen.name+" 倒地 · "+Math.ceil((fallen.downUntil-s.tick)*TICK_MS/1000)+" 秒 · 沿红点靠近按 E 救援");
  if (!s.isNight) {
    const direct = Math.hypot(me.x-home.door.x,me.y-home.door.y);
    const distance = Math.ceil(Math.max(direct,me.homeSteps || direct*1.3));
    const eta = Math.ceil(distance/me.speed);
    if (direct > 2 && seconds <= eta+15)
      return warn("返家约 "+distance+" 格 · 预计 "+eta+" 秒 · 沿金标返回");
  }
  const advice = supplyAdvice(me, s, seconds, itemSpec);
  if (advice) return warn(advice);
  if (build) {
    if (build === "upgrade") {
      const hovered = hover && s.houses.find(h => h.ownerId === me.id && atHouse(h, hover.tileX, hover.tileY));
      const target = hovered || home;
      if (target.level >= HOUSING.levelCap) return tip(target.name + "已满级");
      const cost = upgradeCost(target.level);
      return tip(target.name + "升至 " + (target.level + 1) + " 级 · 木材 " + wood + "/" + cost.wood + "斤" +
        (cost.stone ? "　石料 " + totalCount(me.inventory, "stone") + "/" + cost.stone + "斤" : ""));
    }
    return tip(BUILD[build].name + (build === "remove" ? " · 点选自己的木墙或营地帐篷" : " · 点选附近草地　木材 " + wood + "斤"));
  }
  if (home.durability < home.maxDurability) return tip("回家按 E 修理 · 每次 1 斤木材或废铁");
  if (!me.equipment.mainHand) {
    const weapon = me.inventory.find(i => itemSpec(i.itemId)?.slot === "mainHand");
    if (weapon) return tip(weapon.cell < 5 ? "按 " + (weapon.cell + 1) + " 选中武器，再按 F 装备" : "按 Tab 在背包里装备武器");
    if (wood >= 2) return tip("按 Tab 进入制作 · 用 2 斤木材做木棒");
    return tip("靠近松树按住 E 伐木　" + wood + " / 2斤");
  }
  if (s.isNight) {
    if (s.nextWaveAt == null) return tip("夜袭结束 · 天亮前整理补给和装备");
    return tip("守住家门 · 红圈内会受伤，侧移躲避");
  }
  if (!home.reinforced) {
    return tip(wood >= HOUSING.reinforceCost ? "回家按 E 加固 · 耐久上限 +" + HOUSING.reinforceHp + "，防护 +1" :
      "靠近松树按住 E 伐木　" + wood + " / " + HOUSING.reinforceCost + "斤");
  }
  if (me.inventory.some(i => itemSpec(i.itemId)?.unlock && !me.recipes.includes(itemSpec(i.itemId).unlock))) {
    return tip("有新图纸 · 按 Tab 在制作页学习");
  }
  if (s.majorDaysLeft === 1 && s.major.id === "normal") return tip("明天进入冰封时代 · 提前储备食物");
  if (s.majorDaysLeft === 1 && s.major.id === "frozen") return tip("明天进入炙热时代 · 提前储备瓶装水");
  return tip("红果丛可摘浆果 · 石堆可采石 · 水边可取浑水");
}

export function inventoryNotice(me, before, itemSpec) {
  const gains = [];
  if (me.inventory === before.inventory && me.equipment === before.equipment &&
      me.statPoints === before.statPoints && me.recipes === before.recipes &&
      me.missedLoot === before.missedLoot) return gains;
  // Compare bag and gear together so unequipping never appears as a drop.
  const gear = p => [...p.inventory, ...Object.values(p.equipment).filter(Boolean)];
  const totals = new Map();
  for (const item of gear(before)) totals.set(item.itemId, (totals.get(item.itemId) || 0) - item.count);
  for (const item of gear(me)) totals.set(item.itemId, (totals.get(item.itemId) || 0) + item.count);
  for (const [id, n] of totals) {
    if (n <= 0) continue;
    const spec = itemSpec(id);
    gains.push((spec?.name || id) + " +" + n + (spec?.kind === "material" ? "斤" : ""));
  }
  for (const [stat, label] of Object.entries(STATS)) {
    const n = me.statPoints[stat] - before.statPoints[stat];
    if (n > 0) gains.push(label + "专属点 +" + n);
  }
  if (me.missedLoot > before.missedLoot) gains.push("背包已满，部分掉落未拾取");
  if (me.recipes.length > before.recipes.length) gains.push("本局已解锁 " + itemSpec(me.recipes.at(-1))?.name);
  for (const item of Object.values(before.equipment)) {
    if (item && !gear(me).some(i => i.uid === item.uid)) gains.push(itemSpec(item.itemId)?.name + "已损坏");
  }
  return gains;
}
