import { TILE } from "../shared/terrain.js";
import { brush } from "./pixel.js";

// Animate only confirmed actions. Remote actors use the same server clock.
export function workPose(row,tick) {
  const w=row.work;
  if (!w || tick>=w.until || row.downUntil) return;
  const u=Math.max(0,(tick-w.start)/(w.until-w.start));
  const side=w.x<row.x?-1:1;
  const reach=Math.sin(Math.PI*u);
  const blow=u<.32 ? -.38*Math.sin(u/.32*Math.PI/2)
    : u<.56 ? -.38+1.38*((u-.32)/.24)**2 : ((1-u)/.44)**2;
  return {u,side,reach,blow,kind:w.kind};
}

export function drawWork(c,x,y,tx,ty,pose) {
  const {kind,u,side,reach,blow}=pose, p=brush(c);
  const tree=kind===TILE.FOREST, rock=kind===TILE.STONE;
  const water=kind===TILE.WATER, fruit=kind===TILE.BERRIES, aid=kind==="revive";
  const ink="#1a2031", light="#fff5ca";
  const ax=x+side*5, ay=y-13;
  c.save();
  if (water || fruit || aid) {
    const hx=ax+(tx-ax)*reach, hy=ay+(ty-ay-5)*reach;
    c.beginPath();c.moveTo(ax,ay);c.lineTo(hx,hy);
    c.lineWidth=5;c.strokeStyle=ink;c.stroke();
    c.lineWidth=3;c.strokeStyle="#fbc18c";c.stroke();
    if (water) {
      p(ink,hx-4,hy-3,9,9);p("#689aba",hx-3,hy,7,5);
      p(u<.5?"#384968":"#76ecff",hx-3,hy,7,2);
      c.beginPath();c.ellipse(tx,ty,2+10*u,1+4*u,0,0,2*Math.PI);
      c.strokeStyle="#b9faff";c.lineWidth=1;c.stroke();
    } else if (aid) {
      p("#77ffc5",tx-2,ty-13-u*16,4,12);p("#77ffc5",tx-6,ty-9-u*16,12,4);
    } else if (u>.45) {
      p("#942445",hx-3,hy-4,7,6);p("#ff7586",hx-2,hy-3,3,2);p("#c1ea68",hx,hy-6,4,2);
    }
  } else {
    c.translate(ax,ay);c.scale(side,1);
    const angle=Math.atan2(ty-(tree?10:4)-ay,Math.max(4,Math.abs(tx-ax)));
    c.rotate(-1.24+(angle+1.24)*blow);
    const len=Math.min(26,Math.max(13,Math.hypot(tx-ax,ty-ay-6)));
    p(ink,0,-2,len,5);p("#c5854a",1,-1,len-1,2);p("#ffd08c",2,-2,5,5);
    if (rock) {
      p(ink,len-3,-8,5,17);p("#b8d4ea",len-2,-7,3,15);
      p(light,len-5,-9,4,3);p(light,len-5,7,4,3);
    } else if (tree) {
      p(ink,len-5,-4,9,11);p("#89a3b5",len-4,-3,7,9);
      p(light,len-5,4,10,3);p("#f1ae54",len-2,-2,3,3);
    } else {
      p(ink,len-4,-6,8,12);p("#98b7c6",len-3,-5,6,10);p(light,len-3,3,6,2);
    }
  }
  c.restore();
  if (u<.5 || aid) return;
  const t=(u-.5)*2;
  c.save();c.globalAlpha=1-t*t;
  const colors=tree?["#f8d194","#a66335"]:rock?["#fffad3","#9aacbe"]:
    water?["#a7fcff","#51b9ff"]:fruit?["#94d95e","#cde989"]:["#ffc665",light];
  for(let i=0;i<8;i++){
    const dx=(i%2?1:-1)*(4+i*2)*t;
    const dy=-(16+(i*7)%19)*t+34*t*t;
    p(colors[i%2],tx+dx,ty-(tree?10:4)+dy,i%3+1,2);
  }
  c.restore();
}
