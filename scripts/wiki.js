import { items, itemById } from "../server/data.js";
import { effects, rarities } from "../shared/items.js";
import { readFileSync, writeFileSync } from "node:fs";
const lines = [
  "# 物品、装备及制作配方", "", "[返回手册](Home.md)", "",
  "本表由游戏数据生成。材料按斤计，其他物品按件计。背包共 20 格，装备有四个防具位及主、副手。双击图纸学习后再制作。", "",
  "| 物品 | 品质 | 效果 | 耐久或堆叠 | 制作材料或获取方式 |",
  "|---|---|---|---|---|"
];
const sources = {berries:"果丛、松树",raw_meat:"伐木",dirty_water:"水边",stone:"石堆、游荡者",wood:"伐木、游荡者",scrap:"击杀怪物"};
for (const i of items) {
  const cost=i.recipe ? Object.entries(i.recipe).map(([key,n])=>itemById[key].name+" ×"+n).join("、")+
    (i.basic?"":"（需图纸）") : i.unlock?"击杀怪物，使用后解锁"+itemById[i.unlock].name:sources[i.id] || "开局物资";
  lines.push("| "+[i.name,rarities[i.rarity].name,effects(i).join("，") || "学习配方",
    i.durability ? "耐久 "+i.durability:"堆叠 "+(i.stack||1),cost].join(" | ")+" |");
}
writeFileSync("docs/wiki/Items.md",lines.join("\n")+"\n");
writeFileSync("docs/wiki/Updates.md",readFileSync("CHANGELOG.md","utf8"));
