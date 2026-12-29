import {workPose,drawWork} from "./work.js";
import {surface,brush,survivor,pine,shelter,icon,berryBush,stonePile} from "./pixel.js";
import {TICK_MS} from "/shared/protocol.js";
import {TILE,inBounds} from "/shared/terrain.js";
import {HOUSING, clamp, roundHp} from "/shared/balance.js";

function nightLight(s) {
  const duration=s.isNight?s.nightSeconds:s.daySeconds;
  const half=Math.min(6,s.daySeconds/2,s.nightSeconds/2);
  const elapsed=s.timeOfDay*TICK_MS/1000;
  // Both sides of dawn and dusk meet at the same brightness.
  const edge=Math.min(elapsed,duration-elapsed);
  const u=Math.max(0,Math.min(1,.5+(s.isNight?1:-1)*edge/(2*half)));
  return u*u*(3-2*u);
}

const X=28,Y=21;
const hash=(x,y)=>Math.abs(Math.imul(x+11,374761393)^Math.imul(y+49,668265263))>>>0;
const cache=new Map();
function sprite(key,create) {
  if (!cache.has(key)) {
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(key,create());
  }
  return cache.get(key);
}
function beast(brute,step){
  const canvas=surface(26,26),p=brush(canvas.getContext("2d"));
  const skin=brute?"#9c4853":"#59816a";
  for(const i of [0,1]){
    p("#1e2133",6+10*i,18+(i?step:-step),5,7);
    p(skin,2+18*i,10,4,10);
  }
  p("#1c2131",4,6,18,15);p(skin,5,7,16,11);p("#394050",5,16,16,4);
  p("#192332",5,3,16,11);p(skin,6,4,14,7);
  for(const x of [7,15]){p("#ff422c",x,8,4,3);p("#ffec61",x,9,3);p("#f4e3ba",x+1,13,2,2);}
  if(brute){p("#ecd29c",4,0,3,7);p("#ecd29c",19,0,3,7);}
  return canvas;
}

export class WorldView {
  constructor(canvas) {
    this.canvas=canvas;
    this.ctx=canvas.getContext("2d");
    this.actors=new Map();
    this.numbers=[];
    this.zoom=1;
    this.resize();
    window.addEventListener("resize",()=>this.resize());
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();
      this.zoom=Math.min(1.7,Math.max(.65,this.zoom-Math.sign(e.deltaY)*.1));
      this.resize();
    },{passive:false});
    canvas.addEventListener("pointermove",e=>this.hover=this.pickGround(e));
  }
  resize(){
    const scale=Math.max(1.35,Math.min(3,innerWidth/440))*this.zoom;
    this.canvas.width=Math.ceil(innerWidth/scale);
    this.canvas.height=Math.ceil(innerHeight/scale);
    this.ctx.imageSmoothingEnabled=false;
  }
  clearActors(){this.actors.clear();this.numbers=[];this.snapshot=null;this.light=null;this.focus=null;}
  syncActors(s,id){
    const now=performance.now();
    if(s.tick!==this.snapshot?.tick)this.tickTime=now;
    this.snapshot=s; this.id=id;
    const next=new Map();
    for (const row of [...s.players.filter(p=>p.alive || p.downUntil),...s.monsters]){
      const a=this.actors.get(row.id)||{x:row.x,y:row.y};
      if(row.x!==a.row?.x && Math.abs(row.x-a.x)>.02)a.flip=row.x<a.x;
      if(a.row && row.hp<a.row.hp){
        a.flash=now+135;
        if(row.id===id)this.numbers.push({x:row.x,y:row.y,at:now,text:"−"+roundHp(a.row.hp-row.hp),color:"#ff8264"});
      }
      if(row.swing && row.swing.tick!==a.row?.swing?.tick){
        a.swingStart=now;
        a.flip=Math.cos(row.swing.angle)<0;
        const hit=row.swing.hit;
        if(row.id===id && hit)this.numbers.push({
          x:hit.x,y:hit.y,at:now+(row.swing.weapon==="bow"?100:30),
          text:hit.killed?"✦ "+hit.damage:String(hit.damage),color:hit.killed?"#ffce61":"#fffae3"
        });
      }
      a.row=row;
      next.set(row.id,a);
    }
    this.actors=next;
  }
  update(dt){
    if(!this.snapshot)return;
    const s=this.snapshot;
    const vision=s.players.find(q=>q.id===this.id)?.vision ?? 5;
    const night=nightLight(s);
    const light=this.light ??= {night,fog:0,rain:0,vision};
    const ease=(a,b,rate)=>a+(b-a)*(1-Math.exp(-rate*dt));
    light.night=ease(light.night,night,7);
    light.fog=ease(light.fog,Number(s.minor.id==="fog"),.85);
    light.rain=ease(light.rain,Number(s.minor.id==="storm"),1.2);
    light.vision=ease(light.vision,vision,1.2);
    for (const a of this.actors.values()){
      const alpha=1-Math.exp(-16*dt);
      a.moving=Math.hypot(a.row.x-a.x,a.row.y-a.y)>.022;
      a.x+=(a.row.x-a.x)*alpha;a.y+=(a.row.y-a.y)*alpha;
    }
    const me=this.actors.get(this.id)||this.actors.values().next().value;
    if(me){
      this.ox=Math.round(this.canvas.width/2-me.x*X);
      this.oy=Math.round(this.canvas.height/2+10-me.y*Y);
    }
  }
  aim(e){
    const rect=this.canvas.getBoundingClientRect();
    const dx=(e.clientX-rect.left)/rect.width-.5,dy=(e.clientY-rect.top)/rect.height-.5;
    return Math.atan2(dy*this.canvas.height/Y,dx*this.canvas.width/X);
  }
  pickGround(e){
    const rect=this.canvas.getBoundingClientRect();
    const x=((e.clientX-rect.left)*this.canvas.width/rect.width-this.ox)/X;
    const y=((e.clientY-rect.top)*this.canvas.height/rect.height-this.oy)/Y;
    const tileX=Math.round(x),tileY=Math.round(y);
    if(!inBounds(tileX,tileY))return null;
    return {x,y,tileX,tileY};
  }
  render(){
    const s=this.snapshot;
    if(!s || !Number.isFinite(this.ox))return;
    const c=this.ctx,p=brush(c),w=this.canvas.width,h=this.canvas.height;
    const t=performance.now(),snow=s.major.id==="frozen",hot=s.major.id==="scorching";
    const me=s.players.find(q=>q.id===this.id);
    const sx=x=>Math.round(x*X+this.ox),sy=y=>Math.round(y*Y+this.oy);
    const scene=[];
    p("#192b38",0,0,w,h);
    const ground=snow?["#adced6","#c3dfe0","#95b6ca"]:hot?["#bc9950","#d8b25e","#94763d"]:["#759d4d","#90b655","#648945"];
    for(let y=Math.floor(-this.oy/Y)-1;y<=Math.ceil((h+48-this.oy)/Y);y++){
      for(let x=Math.floor(-this.ox/X)-1;x<=Math.ceil((w-this.ox)/X)+1;x++){
        if(!inBounds(x,y))continue;
        const a=sx(x),b=sy(y),k=s.tileAt(x,y),v=hash(x,y);
        p(ground[0],a-14,b-10,X,Y);
        for(let i=0;i<10;i++){
          const f=hash(v,i),l=a-13+f%24,m=b-9+(f>>9)%17;
          p(ground[1+i%2],l,m,2+f%3);
          if(i%3===0)p(ground[1],l+1,m-2,1,2);
        }
        if(k===2){
          p("#276282",a-14,b-10,X,Y);
          if(s.tileAt(x,y-1)!==2){p("#674634",a-14,b-10,X,4);p("#83ced1",a-14,b-6,X,2);}
          if(s.tileAt(x-1,y)!==2)p("#5caebd",a-14,b-10,2,Y);
          p("#55a1b5",a-12+(v+Math.floor(t/480))%17,b+3,6);
        }else if(k===1){
          p("#263c3655",a-11,b-3,23,8);
          scene.push([b,()=>{
            if(Math.abs(me.x-x)<.7 && y-me.y<2 && y>=me.y)c.globalAlpha=.44;
            c.drawImage(sprite("tree"+snow+v%3,()=>pine(v%3,snow)),a-17,b-43);
            c.globalAlpha=1;
          }]);
        }else if(k===TILE.BERRIES || k===TILE.STONE){
          const bush=k===TILE.BERRIES;
          const img=sprite((bush?"berry":"stone")+snow,()=>bush?berryBush(snow):stonePile(snow));
          scene.push([b,()=>c.drawImage(img,a-12,b+5-img.height)]);
        }else if(k===6){
          p("#362733",a-14,b-13,X,20);
          for(let i=-13;i<14;i+=7){p("#ab633b",a+i,b-15,5,20);p("#ffc072",a+i,b-15,5,2);}
          p("#683730",a-14,b-6,28,3);
        }else if(k===4 || k===5){
          p("#aa8450",a-14,b-10,X,Y);
          for(let i=0;i<4;i++)p("#835839",a-14,b-9+i*5,X,1);
        }else if(v%7===0){
          p("#45733e",a,b,2,4);p(v%2?"#ffcf5f":"#fff6e1",a-1,b-1,4,2);
        }
      }
    }
    if(this.build)for(const wall of s.walls) {
      p("#402f39",sx(wall.x)-10,sy(wall.y)-18,20,2);
      p("#ffcb67",sx(wall.x)-10,sy(wall.y)-18,Math.ceil(20*wall.hp/HOUSING.wallHp),2);
    }
    for(const home of s.houses) {
      const r=home.safeRadius+.5;
      if(sx(home.cx+r)<0 || sy(home.cy+r)<0 || sx(home.cx-r)>w || sy(home.cy-r)>h+96)continue;
      if(home.durability>0){
        c.strokeStyle="#8ef5d5";c.setLineDash([4,3]);
        c.strokeRect(sx(home.cx-r)+.5,sy(home.cy-r)+.5,r*2*X,r*2*Y);c.setLineDash([]);
      }
      const tiles=(home.tiles || []).filter(tile=>inBounds(tile.x,tile.y) &&
        !(home.door && tile.x===home.door.x && tile.y===home.door.y));
      if(!tiles.length)continue;
      const minX=Math.min(...tiles.map(tile=>tile.x)),maxX=Math.max(...tiles.map(tile=>tile.x));
      const minY=Math.min(...tiles.map(tile=>tile.y)),maxY=Math.max(...tiles.map(tile=>tile.y));
      const left=sx(minX)-X/2,top=sy(minY)-Y/2;
      const width=(maxX-minX+1)*X,depth=(maxY-minY+1)*Y;
      for(const tile of tiles){
        const x=sx(tile.x)-X/2,y=sy(tile.y)-Y/2;
        p("#72543c",x,y,X,Y);p("#a77b4d",x+1,y+1,X-2,Y-2);
        for(let i=4;i<Y;i+=5)p("#795735",x+1,y+i,X-2,1);
      }
      const height=depth+Math.max(12,Math.round(width*.45));
      const bottom=top+depth;
      scene.push([bottom,()=>{
        c.save();
        // Clip the building to its occupied columns, including the roof above them.
        c.beginPath();
        for(const tile of tiles){
          c.rect(sx(tile.x)-X/2,top-height,X,height);
          c.rect(sx(tile.x)-X/2,sy(tile.y)-Y/2,X,Y);
        }
        c.clip();
        if(home.durability<=0)c.globalAlpha=.7;
        c.drawImage(sprite(home.houseId+home.level,()=>shelter(home.houseId,home.level)),left,bottom-height,width,height);
        if(home.durability<=0){
          c.globalAlpha=1;
          c.strokeStyle="#302a2b";c.lineWidth=2;
          c.beginPath();c.moveTo(left+width*.3,bottom-height*.55);c.lineTo(left+width*.42,bottom-height*.4);c.lineTo(left+width*.36,bottom-height*.27);c.stroke();
        }
        c.restore();
        const a=left+width/2;
        p("#2b2333",a-16,bottom-height-5,32,3);
        const ratio=home.durability/home.maxDurability;
        p(ratio<.3?"#fe705e":"#ffc261",a-16,bottom-height-5,Math.round(32*ratio),2);
        if(home.ownerId===me.id && (this.build || home.durability<home.maxDurability || s.isNight)){
          const text=home.durability?home.durability+"/"+home.maxDurability:"待修复";
          c.save();c.textAlign="center";c.font="bold 8px monospace";
          const half=Math.ceil(c.measureText(text).width/2)+2;
          p("#1b1b30e6",a-half,bottom-height-16,half*2,10);
          c.fillStyle=ratio<.3?"#ff9885":"#ffe1a3";c.fillText(text,a,bottom-height-8);
          c.restore();
        }
      }]);
    }
    if(this.build){
      for(let y=Math.round(me.y)-3;y<=Math.round(me.y)+3;y++)for(let x=Math.round(me.x)-3;x<=Math.round(me.x)+3;x++){
        if(!inBounds(x,y)||Math.hypot(x-me.x,y-me.y)>3.5)continue;
        c.strokeStyle="#ffffff66";c.strokeRect(sx(x)-13.5,sy(y)-9.5,27,20);
        if(this.hover?.tileX===x && this.hover.tileY===y)p("#ffdb6977",sx(x)-13,sy(y)-9,27,20);
      }
    }
    const labels=[];
    const frameTick=s.tick+clamp((t-this.tickTime)/TICK_MS,0,1);
    for (const a of this.actors.values()){
      const row=a.row,x=sx(a.x),y=sy(a.y),player=!!row.equipment;
      if(x < -52 || x > w+52 || y < -40 || y > h+64)continue;
      if(!player && Math.hypot(row.x-me.x,row.y-me.y)>me.vision)continue;
      const strike=row.strike;
      if(strike){
        const fraction=clamp((frameTick-strike.start)/(strike.at-strike.start),0,1);
        const tx=sx(strike.x),ty=sy(strike.y),radius=strike.radius||.49;
        const color=strike.radius?"#ff654b":"#ffd670";
        c.save();
        c.beginPath();c.ellipse(tx,ty,radius*X,radius*Y,0,0,Math.PI*2);
        c.fillStyle=color;c.globalAlpha=.15+fraction*.24;c.fill();
        c.strokeStyle=color;c.globalAlpha=.93;c.lineWidth=1;c.stroke();
        c.beginPath();c.lineWidth=2;
        c.ellipse(tx,ty,radius*X,radius*Y,0,-Math.PI/2,-Math.PI/2+Math.PI*2*fraction);c.stroke();
        c.restore();
      }
      const step=a.moving?Math.floor(t/110)%2?1:-1:0;
      const progress=(t-a.swingStart)/320;
      const swinging=!!row.swing && progress<1;
      const pose=player && !swinging && workPose(row,frameTick);
      if (pose) a.flip=pose.side<0;
      const busy=!!pose || swinging || !!row.downUntil;
      const key=player?[row.identityId,...Object.values(row.equipment).map(i=>i?.itemId),step,a.flip,busy].join("|"):row.type+step;
      const img=sprite(key,()=>player?survivor(row,step,a.flip,busy):beast(row.type==="brute",step));
      const size=player?28:row.type==="brute"?32:23;
      scene.push([y,()=>{
        p("#15233166",x-9,y-3,18,6);
        if(a.flash>t)c.globalAlpha=.55;
        c.save();
        c.translate(x,y);
        if (row.downUntil) {
          c.translate(-12,-5);c.rotate(Math.PI/2);
        } else if (pose) {
          c.translate(0,3*pose.reach);
          c.rotate(pose.side*(.08*pose.reach+.19*pose.blow));
        }
        c.drawImage(img,-(size>>1),-size+2,size,size);
        c.restore();
        if (pose) drawWork(c,x,y,sx(row.work.x),sy(row.work.y),pose);
        if (row.downUntil) {
          const cy=y-21+Math.round(2*Math.sin(t/155));
          p("#702638",x-6,cy-6,13,13);
          p("#fff4dd",x-1,cy-4,3,9);p("#fff4dd",x-4,cy-1,9,3);
        }
        c.globalAlpha=1;
        if(row.night){
          p("#472438",x-4,y-size-10,9,5);p("#ffbe67",x-3,y-size-10,7,2);
          p("#ff7959",x-2,y-size-8,5,2);p("#ff7959",x-1,y-size-6,3,1);
        }
        if(swinging){
          const {angle,weapon}=row.swing;
          const bow=weapon==="bow",reach=Math.sin(progress*Math.PI);
          if(bow){
            const stop=row.swing.hit;
            const endX=stop?sx(stop.x):x+Math.cos(angle)*X*row.swing.range;
            const endY=stop?sy(stop.y):y+Math.sin(angle)*Y*row.swing.range;
            const u=Math.min(1,progress*2.5);
            c.save();c.globalAlpha=1-progress;
            c.translate(x+(endX-x)*u,y-10+(endY-y)*u);
            c.rotate(Math.atan2(endY-y,endX-x));
            p("#fbe7ae",-10,0,10,1);p("#ffad57",-11,-1,3,3);p("#fff9da",-1,-1,3,3);
            c.restore();
          }
          c.save();c.translate(x,y-10);
          c.rotate(Math.atan2(Y*Math.sin(angle),X*Math.cos(angle)));
          if(!bow){
            c.rotate((progress-.5)*2.3);
            c.strokeStyle="rgba(255,235,178,"+reach+")";c.lineWidth=2;
            c.beginPath();c.arc(0,0,weapon?23:15,-.72,0);c.stroke();
          }
          c.translate(8+reach*5,0);
          c.fillStyle="#ffbf86";c.fillRect(-3,-2,6,5);
          if(weapon){
            c.rotate(bow?Math.PI:Math.PI/4);
            c.drawImage(sprite("swing:"+weapon,()=>icon(weapon,"mainHand")),bow?-8:-3,bow?-8:-13,16,16);
          }
          c.restore();
        }
        if(!player || row.hp<row.maxHp){
          p("#282035",x-10,y-size-3,20,3);p(player?"#a6e87e":"#ff6861",x-10,y-size-3,Math.ceil(20*row.hp/row.maxHp),2);
        }
        if(row.id===this.id && row.swing){
          const cooldown=clamp((frameTick-row.swing.tick)/row.swing.duration,0,1);
          p("#21182c",x-9,y+5,18,3);p("#ffd174",x-8,y+6,Math.round(16*cooldown));
        }
        if(player && row.id!==this.id)labels.push([row,x,y-size-6]);
      }]);
    }
    scene.sort((a,b)=>a[0]-b[0]);
    for(const [,draw] of scene)draw();
    const {night,fog,rain,vision}=this.light;
    c.save();
    const twilight=4*night*(1-night);
    if(twilight>.001){
      c.globalAlpha=twilight*.22;
      p("#ff995b",0,0,w,h);
    }
    const veil=(opacity,color)=>{
      if(opacity<.001)return;
      c.globalAlpha=opacity;
      const g=c.createRadialGradient(w/2,h/2,14,w/2,h/2,Math.max(65,vision*X));
      g.addColorStop(0,"#26194010");g.addColorStop(1,color);
      p(g,0,0,w,h);
    };
    veil(night,"#101432d9");
    veil(fog*(1-.68*night),"#b5cbcaa6");
    if(rain>.001){
      c.globalAlpha=rain;
      p("#152c4a55",0,0,w,h);
      for(let i=0;i<120;i++)p("#b6e3ff99",hash(i,5)%w,(hash(3,i)+Math.floor(t/6))%h,1,4);
    }
    c.restore();
    for(const drop of s.drops) {
      if(drop.ownerId!==me.id || Math.hypot(drop.x-me.x,drop.y-me.y)>me.vision)continue;
      const x=sx(drop.x),y=sy(drop.y);
      const seconds=Math.ceil((drop.until-s.tick)*TICK_MS/1000);
      p("#261c30",x-6,y-8,13,11);p("#ad633b",x-5,y-6,11,8);
      p("#f7bf63",x-5,y-4,11,2);p("#fff0b0",x-1,y-4,3,4);
      p("#261c30",x-9,y-18,19,10);
      c.save();c.font="bold 8px monospace";c.textAlign="center";
      c.fillStyle=seconds<=10?"#ff8566":"#ffe69a";c.fillText(seconds+"s",x,y-10);c.restore();
    }
    if(this.focus && !this.build && this.focus.resource){
      const a=sx(this.focus.x),b=sy(this.focus.y)-12-Math.round(Math.sin(t*.008)*2);
      p("#282138",a-4,b-6,9,4);p("#282138",a-2,b-2,5,2);
      p("#ffdb78",a-3,b-5,7,2);p("#ffdb78",a-1,b-3,3,2);
    }
    this.numbers=this.numbers.filter(n=>t-n.at<650);
    c.save();c.textAlign="center";c.font="bold 10px monospace";
    for(const n of this.numbers){
      if(t<n.at)continue;
      const u=(t-n.at)/650,x=sx(n.x),y=sy(n.y)-26-Math.round(16*Math.sqrt(u));
      c.globalAlpha=Math.min(1,3-3*u);c.lineWidth=2;c.strokeStyle="#24182d";
      c.strokeText(n.text,x,y);c.fillStyle=n.color;c.fillText(n.text,x,y);
    }
    c.restore();
    c.textAlign="center";c.font="bold 9px sans-serif";
    for(const [row,x,y] of labels){
      c.fillStyle=row.team && row.team===me.team?"#75ffff":"white";c.fillText(row.name,x,y);
    }
  }
}
