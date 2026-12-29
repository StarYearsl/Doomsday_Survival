import {quantity, effects, attack, rarities} from "/shared/items.js";
import {STAT_LIMITS, fitsCraft, healing, moveSpeed, reduction, salvageYield} from "/shared/balance.js";
import {icon,survivor} from "./pixel.js";
import {CAPACITY, STATS, BUILD, ClientMsg} from "/shared/protocol.js";

const $=id=>document.getElementById(id);
const slots={helmet:"头盔",armor:"护甲",legs:"护腿",boots:"鞋子",mainHand:"主武器",offHand:"副武器"};
const mitigation = armor => Math.round(reduction(armor)*100) + "%";
const statHelp = {strength:"每点增加 1 攻击",agility:"每点增加 0.18 格/秒基础移速",vision:"每点扩大 1 格基础视野"};
function button(label,fn){
  const el=document.createElement("button");
  el.textContent=label;
  el.onclick=fn;
  return el;
}
function options(el,rows){
  const previous=el.value;
  el.replaceChildren(...rows.map(([key,label])=>new Option(label,key)));
  if(rows.some(([key])=>key===previous))el.value=previous;
}

export function setupPack({state,send,selfPlayer,itemSpec,itemName,identityName,notify,stopMoving}) {
  let selected,bagKey,craftKey,partyKey,quickKey,quickInventory,tab,quickIndex=0,filter="all";
  const identity = me => state.catalog.identities.find(i=>i.id===me.identityId);
  const damage = (me,spec) => attack(me.stats.strength,spec,identity(me)?.rangedBonus);
  function preview(me,spec) {
    const lines=effects(spec.kind==="heal"?{...spec,hp:healing(spec,identity(me))}:spec);
    const current=itemSpec(me.equipment[spec.slot]?.itemId);
    if (spec.damage) {
      const before=damage(me,current),after=damage(me,spec);
      lines.push("实际攻击 "+(after===before?after:before+" → "+after));
    }
    if (spec.armor || current?.armor) {
      const armor=me.armor-(current?.armor||0)+(spec.armor||0);
      lines.push("减伤 "+(armor===me.armor?mitigation(armor):mitigation(me.armor)+" → "+mitigation(armor)));
    }
    if (spec.durability) lines.push("满耐久 "+spec.durability);
    return lines.join("　");
  }
  function selectQuick(index){
    if(!Number.isInteger(index) || index<0 || index>=5)return;
    quickIndex=index;
    for(const [i,b] of Array.from($("quick").children).entries()){
      b.classList.toggle("chosen",i===quickIndex);
      b.setAttribute("aria-pressed",String(i===quickIndex));
    }
  }
  function useQuick(){
    const me=selfPlayer();
    use(me?.inventory.find(item=>item.cell===quickIndex));
  }
  function resetQuick(){
    selected=bagKey=craftKey=partyKey=quickKey=quickInventory=null;
    filter="all";
    $("readyOnly").checked=false;
    selectQuick(0);
  }
  const action=(action,data={})=>send({type:ClientMsg.SOCIAL,action,...data});
  function build(kind){
    state.build=kind;
    if(state.view)state.view.build=kind;
    $("buildBar").classList.toggle("hidden",!kind);
    for(const el of $("buildBar").children)el.classList.toggle("chosen",el.dataset.kind===kind);
    if(kind)close();
  }
  for(const [kind,def] of Object.entries(BUILD)){
    const b=button(def.name+(kind==="upgrade"?"":def.cost?" · "+def.cost+"斤木材":""),()=>build(kind));
    b.dataset.kind=kind;
    $("buildBar").append(b);
  }
  $("buildBar").append(button("退出",()=>build(null)));
  $("buildBtn").onclick=()=>build(state.build?null:"wall");
  function close(){
    tab=null;
    $("bagPanel").classList.add("hidden");
  }
  function open(page){
    if(!selfPlayer()?.alive || !state.catalog)return;
    stopMoving();
    build(null);
    if (tab!==page) $(page+"Page").scrollTop=0;
    tab=page;
    $("bagPanel").classList.remove("hidden");
    for(const id of ["gear","craft","party"]){
      $(id+"Page").classList.toggle("hidden",id!==page);
      $(id+"Tab").classList.toggle("chosen",id===page);
    }
    if(selfPlayer())update(selfPlayer());
  }
  $("closeBag").onclick=close;
  $("gearTab").onclick=()=>open("gear");
  $("craftTab").onclick=()=>open("craft");
  $("partyTab").onclick=()=>open("party");
  $("bagBtn").onclick=()=>tab==="gear"?close():open("gear");
  $("socialBtn").onclick=()=>tab==="party"?close():open("party");
  function selectFilter(key){
    filter=key;
    craftKey=null;
    if (tab==="craft") update(selfPlayer());
  }
  for(const b of $("craftFilters").querySelectorAll("button")) b.onclick=()=>selectFilter(b.dataset.kind);
  $("readyOnly").onchange=()=>selectFilter(filter);
  function showRecipe(id){
    $("readyOnly").checked=false;
    selectFilter("all");
    open("craft");
    const row=$("recipes").querySelector('[data-recipe="'+id+'"]');
    if(row){
      row.scrollIntoView({block:"center"});
      row.classList.add("highlight");
    }
  }
  function use(item) {
    if(!item || !selfPlayer()?.alive)return;
    const spec=itemSpec(item.itemId);
    if(spec.kind==="material"){notify("材料可用于制作、建造、修理或交易");return;}
    if(spec.kind==="blueprint" && selfPlayer()?.recipes?.includes(spec.unlock)){
      notify("本局已学习该配方");return;
    }
    send({type:spec.slot?ClientMsg.EQUIP:ClientMsg.USE_ITEM,uid:item.uid});
  }
  function recycleOption(spec,item) {
    const result=Object.entries(salvageYield(spec,item))
      .map(([id,n])=>itemSpec(id).name+" "+quantity(itemSpec(id),n)).join("、");
    const b=button(result?"拆解":"丢弃整格",()=>{
      const warning=result?"拆解后获得 "+result:"整格物品将被永久丢弃";
      if (window.confirm(itemName(item)+"\n"+warning+"。确定继续？")) {
        send({type:ClientMsg.RECYCLE,uid:item.uid,count:item.count,durability:item.durability});
      }
    });
    b.className="recycle";
    b.title=result?"回收 "+result:"清空这一格，无法撤销";
    return b;
  }
  function slotButton(item,label,fn){
    const b=button("",fn);
    b.className="cell";
    const tier=item && rarities[itemSpec(item.itemId).rarity];
    const text=item?tier.name+" · "+itemName(item):"空";
    if(tier)b.style.setProperty("--rarity",tier.color);
    b.title=(label?label+" · ":"")+text;
    b.setAttribute("aria-label",b.title);
    if(item){
      const spec=itemSpec(item.itemId);
      b.append(icon(item.itemId,spec.slot));
      if(spec.kind==="material" || item.count>1){
        const count=document.createElement("b");
        count.textContent=spec.kind==="material"?quantity(spec,item.count):item.count;
        b.append(count);
      }
      if(item.maxDurability){
        const d=document.createElement("i");
        d.style.width=Math.ceil(item.durability*100/item.maxDurability)+"%";
        if(item.durability<item.maxDurability*.25)d.style.background="#ff684e";
        b.append(d);
      }
    }
    if(label){
      const span=document.createElement("span");
      span.textContent=label;
      const small=document.createElement("small");
      small.textContent=item?itemSpec(item.itemId).name:"空";
      span.append(small);b.append(span);
    }
    return b;
  }
  function detail(me){
    const item=[...me.inventory,...Object.values(me.equipment)].find(i=>i && i.uid===selected);
    const panel=$("detail");
    panel.replaceChildren();
    for(const b of document.querySelectorAll(".cell[data-uid]"))b.classList.toggle("chosen",b.dataset.uid===selected);
    if(!item){
      panel.textContent="点选物品查看属性，双击使用或穿戴。拖动换位，点空格可移动，数字 1–5 选择快捷栏，F 使用或装备。";
      return;
    }
    const spec=itemSpec(item.itemId),equipped=me.equipment[spec.slot]?.uid===item.uid;
    const desc=preview(me,spec);
    const name=document.createElement("strong");
    name.style.color=rarities[spec.rarity].color;
    name.textContent=rarities[spec.rarity].name+" · "+itemName(item);
    panel.append(name,"　"+desc);
    if(spec.kind==="blueprint"){
      const known=me.recipes?.includes(spec.unlock);
      panel.append((known?"本局已学习":"本局可解锁")+" · "+itemSpec(spec.unlock).name);
      if(!known)panel.append(button("学习图纸",()=>use(item)));
      panel.append(button("查看制作",()=>showRecipe(spec.unlock)));
    }
    else if(equipped)panel.append(button("卸下",()=>send({type:ClientMsg.UNEQUIP,slot:spec.slot})));
    else if(spec.kind!=="material")panel.append(button(spec.slot?"装备至"+slots[spec.slot]:"使用",()=>use(item)));
    if(!equipped){
      if(item.cell!==0)panel.append(button("放到首格",()=>send({type:ClientMsg.ORDER,uid:item.uid,index:0})));
      panel.append(recycleOption(spec,item));
    }
  }
  function gear(me){
    $("who").textContent=me.name+" · "+identityName(me.identityId);
    $("doll").replaceChildren(survivor(me));
    $("combat").textContent="攻击 "+damage(me,itemSpec(me.equipment.mainHand?.itemId))+"　护甲 "+me.armor+"\n野怪减伤 "+mitigation(me.armor)+
      "\n移速 "+moveSpeed(me.stats.agility,state.snapshot.major).toFixed(2)+" 格/秒　视野 "+me.vision+" 格";
    $("equipSlots").replaceChildren();$("weapons").replaceChildren();
    const select=item=>{selected=item?.uid;detail(selfPlayer());};
    for(const [key,label] of Object.entries(slots)){
      const item=me.equipment[key];
      const b=slotButton(item,label,()=>select(item));
      if(item){
        b.dataset.uid=item.uid;
        b.draggable=true;
        b.ondragstart=e=>e.dataTransfer.setData("text/plain",item.uid);
        b.ondblclick=()=>send({type:ClientMsg.UNEQUIP,slot:key});
      }
      b.ondragover=e=>e.preventDefault();
      b.ondrop=e=>{
        e.preventDefault();
        const row=me.inventory.find(i=>i.uid===e.dataTransfer.getData("text/plain"));
        if(row && itemSpec(row.itemId)?.slot===key)use(row);
        else notify("物品与装备栏不匹配");
      };
      $(key.endsWith("Hand")?"weapons":"equipSlots").append(b);
    }
    $("stats").replaceChildren("通用点 "+me.points);
    for(const [stat,label] of Object.entries(STATS)){
      const dedicated=me.statPoints?.[stat]||0;
      const capped=me.stats[stat]>=STAT_LIMITS[stat];
      const b=button(label+" "+me.stats[stat]+(capped?" 已满":dedicated?" ＋（专属 "+dedicated+"）":me.points?" ＋":""),()=>send({type:ClientMsg.SKILL,stat}));
      b.disabled=capped || (!me.points && !dedicated);
      b.title=statHelp[stat]+" · 上限 "+STAT_LIMITS[stat]+" · "+(capped?"已满":dedicated?"优先使用 1 点专属点":me.points?"使用 1 点通用点":"暂无可用点数");
      $("stats").append(b);
    }
    const total=me.inventory.reduce((sum,i)=>itemSpec(i.itemId).kind==="material"?sum+i.count:sum,0);
    $("capacity").textContent="背包 "+me.inventory.length+" / "+CAPACITY+"　材料 "+total+"斤";
    $("bagList").replaceChildren();
    for(let i=0;i<CAPACITY;i++){
      const item=me.inventory.find(row=>row.cell===i);
      const b=slotButton(item,"",()=>{
        if(!item && me.inventory.some(q=>q.uid===selected)){
          send({type:ClientMsg.ORDER,uid:selected,index:i});
        } else select(item);
      });
      if(item){
        b.dataset.uid=item.uid;
        b.draggable=true;
        b.ondragstart=e=>e.dataTransfer.setData("text/plain",item.uid);
        b.ondblclick=()=>use(item);
      }
      b.ondragover=e=>e.preventDefault();
      b.ondrop=e=>{
        e.preventDefault();
        send({type:ClientMsg.ORDER,uid:e.dataTransfer.getData("text/plain"),index:i});
      };
      if(i<5)b.dataset.number=i+1;
      $("bagList").append(b);
    }
    detail(me);
  }
  function hotbar(items){
    $("quick").replaceChildren(...items.map((item,index)=>{
      const hot=slotButton(item,"",()=>use(item));
      hot.dataset.number=index+1;
      return hot;
    }));
    selectQuick(quickIndex);
  }
  function craft(me){
    const totals=new Map(),plans=new Map();
    for(const item of me.inventory){
      totals.set(item.itemId,(totals.get(item.itemId)||0)+item.count);
      const spec=itemSpec(item.itemId);
      if(spec.kind==="blueprint")plans.set(spec.unlock,item);
    }
    const rows=[];
    const priority=spec=>spec.basic || me.recipes.includes(spec.id) ? 1 : plans.has(spec.id) ? 0 : 2;
    for(const b of $("craftFilters").querySelectorAll("button")) {
      b.classList.toggle("chosen",b.dataset.kind===filter);
      b.setAttribute("aria-pressed",String(b.dataset.kind===filter));
    }
    const group=spec=>!spec.slot?"supply":spec.slot.endsWith("Hand")?"weapon":"armor";
    const recipes=state.catalog.items.filter(spec=>spec.recipe && (filter==="all" || filter===group(spec)))
      .sort((a,b)=>priority(a)-priority(b));
    for(const spec of recipes){
      const known=spec.basic || me.recipes?.includes(spec.id);
      const plan=plans.get(spec.id);
      const row=document.createElement("div"),info=document.createElement("div");
      row.dataset.recipe=spec.id;
      const costs=document.createElement("div");
      const title=document.createElement("strong");
      title.style.color=rarities[spec.rarity].color;
      title.textContent=spec.name;
      info.append(title," · "+(spec.basic?"默认解锁":known?"已学习":"未学习"));
      const desc=preview(me,spec);
      if(desc){
        const line=document.createElement("small");
        line.textContent=desc;
        info.append(line);
      }
      let enough=true;
      for(const [id,need] of Object.entries(spec.recipe)){
        const have=totals.get(id)||0,material=itemSpec(id);
        const cost=document.createElement("span");
        cost.textContent=material.name+" "+have+"/"+need+(material.kind==="material"?"斤":"");
        if(have<need){enough=false;cost.className="missing";}
        costs.append(cost);
      }
      const room=fitsCraft(me.inventory,spec);
      if($("readyOnly").checked && (!known || !enough || !room))continue;
      info.append(costs);
      const b=known?button(!enough?"材料不足":room?"制作":"背包已满",()=>send({type:ClientMsg.CRAFT,itemId:spec.id}))
        :button(plan?"学习图纸":"需要图纸",()=>use(plan));
      b.disabled=known?!enough || !room:!plan;
      row.append(icon(spec.id,spec.slot),info,b);
      rows.push(row);
    }
    if(rows.length)$("recipes").replaceChildren(...rows);
    else $("recipes").replaceChildren("没有符合条件的配方，取消筛选可查看缺少的材料。");
  }
  function partnerChanged(){
    const partner=state.snapshot.players.find(p=>p.id===$("partner").value);
    options($("want"),(partner?.inventory||[]).map(i=>[i.uid,itemName(i)]));
    $("trade").disabled=!$("give").value || !$("want").value;
  }
  $("partner").onchange=partnerChanged;
  $("trade").onclick=()=>action("trade",{target:$("partner").value,give:$("give").value,want:$("want").value});
  function social(me,s,offers){
    const peers=s.players.filter(p=>p.id!==me.id && p.connected && p.alive);
    $("peers").replaceChildren(me.team?"已组队 · 可互修住所":"未组队");
    if(me.team)$("peers").append(button("离队",()=>action("leave")));
    if(!peers.length)$("peers").append("　暂无其他在线幸存者");
    for(const p of peers){
      const row=document.createElement("div");
      row.textContent=p.name+" · "+identityName(p.identityId);
      if(p.team)row.append(p.team===me.team?"　队友":"　已有队伍");
      else row.append(button("邀请组队",()=>action("team",{target:p.id})));
      $("peers").append(row);
    }
    $("exchange").hidden=!peers.length;
    options($("partner"),peers.map(p=>[p.id,p.name]));
    options($("give"),me.inventory.map(i=>[i.uid,itemName(i)]));
    partnerChanged();
    $("offers").replaceChildren(offers.length?"":"暂无邀请或报价");
    const name=id=>s.players.find(p=>p.id===id)?.name;
    for(const o of offers){
      const b=document.createElement("div"),incoming=o.to===me.id;
      b.textContent=(incoming?name(o.from)+" 发来":"已向 "+name(o.to)+" 发送")+
        (o.kind==="team"?"组队邀请":"报价 · 付出 "+itemName(incoming?o.want:o.give)+" 换 "+itemName(incoming?o.give:o.want));
      if(incoming)b.append(button("接受",()=>action("accept",{id:o.id})));
      b.append(button(incoming?"拒绝":"撤回",()=>action("cancel",{id:o.id})));
      $("offers").append(b);
    }
  }
  function update(me){
    const s=state.snapshot;
    const offers=s.offers.filter(o=>o.to===me.id || o.from===me.id);
    const incoming=offers.filter(o=>o.to===me.id).length;
    const label="组队交易"+(incoming?" ("+incoming+")":"");
    if($("socialBtn").textContent!==label)$("socialBtn").textContent=label;
    if(!state.catalog)return;
    if(me.inventory!==quickInventory){
      quickInventory=me.inventory;
      const bar=Array.from({length:5},(_,i)=>me.inventory.find(item=>item.cell===i));
      const barKey=JSON.stringify(bar);
      if(barKey!==quickKey){quickKey=barKey;hotbar(bar);}
    }
    if(!tab)return;
    if(tab==="gear"){
      const key=JSON.stringify([me.id,me.stats,me.vision,s.major.id,me.points,me.statPoints,me.recipes,me.inventory,me.equipment],(k,v)=>k==="durability"?Math.ceil(v):v);
      if(key!==bagKey){bagKey=key;gear(me);}
    }
    if(tab==="craft"){
      const key=JSON.stringify([me.stats,me.recipes,me.inventory,Object.values(me.equipment).map(i=>i?.itemId)]);
      if(key!==craftKey){craftKey=key;craft(me);}
    }
    if(tab==="party"){
      const k=JSON.stringify([offers,s.players.map(p=>[p.id,p.team,p.alive,p.connected,p.inventory])]);
      if(k!==partyKey){partyKey=k;social(me,s,offers);}
    }
  }
  return {update,build,close,use,selectQuick,useQuick,resetQuick,opened:()=>!!tab};
}
