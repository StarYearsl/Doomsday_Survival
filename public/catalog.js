import { icon } from "./pixel.js";
import { itemDetails,rarities } from "/shared/items.js";

const dialog = document.getElementById("catalogDialog");
const filters = document.getElementById("catalogFilters");
const grid = document.getElementById("catalogGrid");
const status = document.getElementById("catalogStatus");
const categories = [
  ["all", "全部"], ["food", "食物"], ["drink", "饮品"],
  ["heal", "医疗"], ["material", "材料"], ["equip", "装备"], ["blueprint", "图纸"]
];
let items = null;
let monsters = [];
let selected = "all";
let sub = "全部";
const sidebar=document.getElementById("catalogSub");
const slots={helmet:"帽子",armor:"护甲",legs:"护腿",boots:"鞋子",mainHand:"武器",offHand:"盾牌"};
const groups={raw_meat:"生鲜",berries:"生鲜",canned_food:"加工食品",dried_meat:"加工食品",
  bottle_water:"净水",dirty_water:"原水",bandage:"包扎",medkit:"急救",wood:"木料",stone:"石料",scrap:"金属",torch:"照明"};
function subgroup(item){
  if(selected==="all") return categories.find(([key])=>key===item.kind)[1];
  const base=item.unlock?items.find(i=>i.id===item.unlock):item;
  return groups[base.id] || slots[base.slot] || "其他";
}

function render() {
  filters.replaceChildren();
  for (const [value, label] of categories) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(value === selected));
    button.addEventListener("click", () => { selected = value; sub="全部"; render(); });
    filters.append(button);
  }
  const pool=items.filter(item=>selected==="all" || item.kind===selected);
  const options=[...new Set(pool.map(subgroup))];
  const order=[...Object.values(slots),"照明"];
  if(selected==="equip" || selected==="blueprint")options.sort((a,b)=>order.indexOf(a)-order.indexOf(b));
  sidebar.replaceChildren();
  for(const label of ["全部",...options]){
    const b=document.createElement("button");
    b.type="button";
    b.textContent=label;
    b.setAttribute("aria-pressed",String(label===sub));
    b.onclick=()=>{sub=label;render();};
    sidebar.append(b);
  }
  const tiers=Object.keys(rarities);
  const shown=pool.filter(i=>sub==="全部" || subgroup(i)===sub)
    .sort((a,b)=>tiers.indexOf(a.rarity)-tiers.indexOf(b.rarity));
  status.textContent = shown.length ? `收录 ${shown.length} 件物品` : "该分类暂无物品。";
  grid.replaceChildren();
  for (const item of shown) {
    const card = document.createElement("article");
    card.className = "catalog-card";
    const tier=rarities[item.rarity];
    card.style.setProperty("--tier",tier.color);
    const image = document.createElement("div");
    image.className = "catalog-icon";
    image.append(icon(item.id, item.slot));
    const info = document.createElement("div");
    info.className = "catalog-info";
    const category = document.createElement("small");
    category.textContent = categories.find(([value]) => value === item.kind)?.[1] || "物品";
    category.textContent+=" · "+tier.name;
    const name = document.createElement("h3");
    name.textContent = item.name;
    const details = document.createElement("ul");
    for (const detail of itemDetails(item, items, monsters)) {
      const line = document.createElement("li");
      line.textContent = detail;
      details.append(line);
    }
    info.append(category, name, details);
    card.append(image, info);
    grid.append(card);
  }
}

async function load() {
  status.textContent = "正在读取物资档案…";
  try {
    const response = await fetch("/api/catalog");
    if (!response.ok) throw new Error("catalog request failed");
    const catalog = await response.json();
    if (!Array.isArray(catalog.items)) throw new Error("invalid catalog");
    items = catalog.items;
    monsters = catalog.monsters;
    render();
  } catch {
    status.textContent = "物资档案加载失败，请关闭后重试。";
  }
}
document.getElementById("catalogOpen").addEventListener("click", () => {
  dialog.showModal();
  if (!items) load();
});
document.getElementById("catalogClose").addEventListener("click", () => dialog.close());
