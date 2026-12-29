import { ARMOR_SCALE, BLUEPRINT, attackDelay, reach, reduction } from "./balance.js";

export const rarities = {
  white:{name:"白色",color:"#f3f3ef"}, green:{name:"绿色",color:"#79e89c"},
  blue:{name:"蓝色",color:"#79baff"}, gold:{name:"金色",color:"#ffcd50"}, red:{name:"红色",color:"#ff6565"}
};
export function quantity(spec, count) {
  return spec?.kind === "material" ? count + "斤" : "×" + count;
}
export function attack(strength, weapon, rangedBonus = 0) {
  return 3 + strength + (weapon?.damage || 0) + (weapon?.ranged ? rangedBonus : 0);
}
export function effects(spec) {
  const stats = {hp:"生命",thirst:"饮水",hunger:"饱食",damage:"攻击",armor:"护甲",vision:"目光",agility:"敏捷"};
  const lines = Object.entries(stats).filter(([key])=>spec[key])
    .map(([key,label])=>label+(spec[key]>0?"+":"")+spec[key]);
  if (spec.damage) lines.push((spec.ranged?"射程 ":"攻击距离 ")+reach(spec)+" 格", "间隔 "+attackDelay(spec)+" 秒");
  if (spec.kind === "material") lines.push({
    wood:"制作、建造、净水或修理住所",stone:"制作装备或升级住所",scrap:"制作装备或修理住所"
  }[spec.id]);
  return lines;
}
export function itemDetails(spec, catalog = [], monsters = []) {
  const lines = effects(spec);
  if (spec.slot) lines.unshift({helmet:"头盔",armor:"护甲",legs:"护腿",boots:"鞋子",mainHand:"主武器",offHand:"副武器"}[spec.slot]);
  if (spec.durability) lines.push("耐久 "+spec.durability);
  if (spec.damage) lines.push("攻击 = 3 + 力量 + 武器加成", "命中消耗 1 耐久，挥空无损耗");
  if (spec.armor) {
    lines.push("单独装备减伤 "+Math.round(reduction(spec.armor)*100)+"%");
    lines.push("野怪减伤 = 总护甲 ÷ (总护甲 + "+ARMOR_SCALE+")");
    lines.push(spec.slot==="boots"?"移动和受击会磨损鞋子":"受击消耗 1 耐久");
  }
  if (spec.kind === "blueprint") {
    lines.push("仅由怪物随机掉落", "使用后本局解锁"+catalog.find(i=>i.id===spec.unlock)?.name+"配方");
    const rates=monsters.filter(m=>m.loot?.blueprint).map(m=>m.name+" "+Math.round(m.loot.blueprint*100)+"%");
    if (rates.length) lines.push("图纸基础掉率 · "+rates.join("，"),"优先掉落未获得的图纸",
      "连续 "+BLUEPRINT.after+" 次击杀未出图纸后，每次增加 "+Math.round(BLUEPRINT.step*100)+" 个百分点，最多增加 "+Math.round(BLUEPRINT.maxBonus*100)+" 个百分点");
  }
  const source = {
    raw_meat:"森林采集获得，可制作肉干", berries:"采集红果丛或伐木获得",
    dirty_water:"靠近水边采集，可用木材净化", wood:"伐木或击杀游荡者获得",
    stone:"采集石堆或击杀游荡者获得", scrap:"砸门者必掉，游荡者有概率掉落",
    torch:"夜间每秒消耗 1 耐久，迷雾中也能照明"
  }[spec.id];
  if (source) lines.push(source);
  if (spec.recipe) {
    const ingredients = Object.entries(spec.recipe).map(([id, count]) => {
      const ingredient = catalog.find(item => item.id === id);
      return (ingredient?.name || id) + " " + quantity(ingredient, count);
    });
    lines.push("制作所需 " + ingredients.join("、"));
    lines.push(spec.basic ? "默认解锁" : "需先学习对应图纸");
  }
  if (spec.stack) lines.push("每格最多 "+quantity(spec,spec.stack));
  return lines;
}
