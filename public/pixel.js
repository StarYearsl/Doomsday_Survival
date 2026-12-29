// The same small sprites are used in the world, equipment preview and inventory.
export function surface(w,h=w) {
  const c=document.createElement("canvas");
  c.width=w;c.height=h;
  return c;
}
export function brush(c) {
  return (color,x,y,w=1,h=1)=>{
    c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),w,h);
  };
}
const ink="#1a2031", white="#fff3d4", steel="#95bec9", rust="#a85a3a", gold="#ffc560";
const palette={student:"#75b7ef",doctor:"#f5f1dd",warrior:"#e16b52",worker:"#ffb83f",hunter:"#78c581"};
const colors={grass:"#a4ae53",cloth:"#c18b66",stone:"#878294",iron:"#96a5ae",steel:"#b0dcf6",wood:rust};
const gear=id=>colors[id.split("_")[0]]||steel;
export function icon(id,slot) {
  const canvas=surface(16),c=canvas.getContext("2d"),p=brush(c);
  const box=(x,y,w,h,color)=>{
    p(ink,x,y,w,h);p(color,x+1,y+1,w-2,h-2);p("#ffffff55",x+1,y+1,w-2);
  };
  const color=gear(id);
  if (id.startsWith("bp_")) {
    box(2,1,12,14,"#4c89a8");
    p("#d2eef0",4,4,8);p("#d2eef0",4,6,5);p("#d2eef0",4,8,8);
    p("#d2eef0",4,10,6);p(gold,10,11,2,2);
  } else if (id==="raw_meat"){
    box(2,5,12,8,"#bd5155");box(6,3,7,6,"#ed8180");p("#ffdcc4",4,9,6,2);
  } else if (slot==="helmet"){
    box(3,3,10,9,color);box(1,7,14,4,color);p(ink,5,10,6,3);
  } else if (slot==="armor") {
    box(1,3,14,6,color);box(4,4,8,10,color);p(ink,6,3,4,2);p(gold,7,10,2,2);
  } else if (slot==="legs") {
    box(2,2,12,6,color);for(const x of [2,9]) box(x,6,5,9,color);
    p(gold,7,3,2,2);
  } else if (slot==="boots"){
    for(const x of [1,8]){box(x,4,5,8,color);box(x,9,7,5,color);}
  } else if (id.endsWith("_shield")) {
    for(let y=2;y<15;y++){
      const r=Math.min(6,15-y);p(ink,8-r,y,r*2);p(color,9-r,y,2*r-2);
    }
    p(gold,7,3,2,9);p(gold,3,6,10,2);
  } else if (id==="bow"){
    for(let i=0;i<13;i++){const x=3+Math.round(Math.sin(i*.262)*8);p(ink,x,1+i,4,2);p(gold,x+1,i+1,2);}
    p(white,4,2,1,12);
  } else if (id==="torch" || slot==="mainHand"){
    for(let i=0;i<11;i++){
      const n=i>4 && id!=="pipe"?5:3;
      p(ink,i,11-i,n,4);
    }
    for(let i=0;i<11;i++){
      const metal=i>=4 && (id==="pipe" || id==="machete");
      p(metal?steel:rust,i+1,12-i,i>=4 && id!=="pipe"?3:1,2);
      p(metal?white:gold,i+1,12-i);
      if(id==="machete" && i===4)p(gold,3,7,5,2);
    }
    if(id==="torch"){p("#f75a36",9,2,6,5);p(gold,10,0,3,6);p(white,11,3,2,3);}
  } else if (id.endsWith("water")){
    box(3,5,10,10,id==="dirty_water"?"#ba985b":"#53bfe4");box(5,1,6,6,steel);p(white,5,7,1,4);
  } else if (id==="medkit" || id==="bandage"){
    box(1,4,14,10,id==="medkit"?"#cf5641":white);
    const cross=id==="medkit"?white:"#e0523d";p(cross,7,6,2,6);p(cross,5,8,6,2);
  } else if (id==="berries"){
    p("#87c564",6,2,6,3);for(const [x,y] of [[2,6],[6,9],[9,5]])box(x,y,6,6,"#e84968");
  } else if (id==="wood"){
    for(const [x,y] of [[1,7],[4,2],[4,9]]){box(x,y,11,6,rust);p(gold,x+1,y+1,3,4);p("#804237",x+2,y+2,1,2);}
  } else if (id==="stone" || id==="scrap"){
    box(2,7,12,7,id==="stone"?"#8b8ba0":rust);box(5,3,8,7,steel);p(ink,7,5,2,2);
  } else if (id==="dried_meat"){
    box(2,6,9,8,rust);box(6,2,8,9,"#d36641");p(white,8,5,3,2);
  } else {
    box(3,2,10,13,steel);p("#c94737",4,6,8,6);p(gold,6,7,4,3);
  }
  return canvas;
}

export function survivor(person,step=0,flip=false,swinging=false) {
  const canvas=surface(32),c=canvas.getContext("2d"),p=brush(c);
  if(flip){c.translate(32,0);c.scale(-1,1);}
  const eq=person.equipment||{},shirt=palette[person.identityId]||gold;
  const cloth=eq.armor?gear(eq.armor.itemId):shirt;
  for(const i of [0,1]) {
    const x=10+i*7,y=22+(i?step:-step);
    p(ink,x,y,6,8);p(eq.legs?gear(eq.legs.itemId):"#455371",x+1,y,4,5);
    p(ink,x,y+5,7,4);p(eq.boots?gear(eq.boots.itemId):"#764035",x+1,y+5,5,2);
  }
  const dy=step?0:1;
  c.translate(0,dy);
  p(ink,8,12,16,12);p(cloth,9,13,14,9);p("#0003",9,14,3,8);p(ink,10,21,12,2);p(gold,15,21,3,2);
  p(ink,6,14,5,8);p(cloth,7,14,3,5);p("#f6ac6b",7,19,3,2);
  p(ink,21,14,5,8);p(cloth,22,14,3,5);p("#ffd08c",22,19,3,2);
  p(ink,8,3,16,11);p(ink,10,1,12,14);p("#bf6948",10,6,12,7);p("#ffcb89",12,6,11,6);
  p(ink,14,8,2,3);p(ink,20,8,2,3);p("#fff2bb",14,8);p("#fff2bb",20,8);
  const head=eq.helmet?gear(eq.helmet.itemId):"#673731";
  p(head,9,4,14,3);p(head,11,2,10,3);p("#ffffff33",12,2,7);p(head,9,6,3,4);
  if(eq.helmet){p(ink,7,5,18,3);p(head,8,5,16,2);}
  else if(person.identityId==="doctor"){p(white,9,3,14,4);p("#d33",15,2,2,5);p("#d33",14,4,4);}
  else if(person.identityId==="worker"){p(gold,9,3,14,4);p(gold,8,6,17,2);}
  p("#9d382f",10,13,13,3);p("#ff7447",11,13,11);p("#df5038",12,15,3,4);
  if(eq.offHand)c.drawImage(icon(eq.offHand.itemId,"offHand"),0,11,13,13);
  if(eq.mainHand && !swinging)c.drawImage(icon(eq.mainHand.itemId,"mainHand"),19,9,13,13);
  return canvas;
}

export function pine(seed=0,snow=false) {
  const c=surface(34,48),p=brush(c.getContext("2d"));
  p(ink,14,29,6,18);p("#a06040",15,33,2,12);
  const shades=snow?["#28435a","#4b7987","#8bbac3","#e0f7f2"]:["#16333a","#20514a","#318055","#78ae54"];
  for(let tier=3;tier>=0;tier--){
    for(let j=0;j<15;j++){
      const width=1+Math.floor(j*(tier+2)*.21), y=2+tier*8+j;
      const left=17-width;
      p(shades[0],left,y,width*2,4);
      p(shades[1],left+1,y,width*2-2,2);
      p(shades[2],left+1,y,width,2);
      if((j+seed)%3===0)p(shades[3],left+1,y,Math.max(1,width>>1));
      if(j>9)p(shades[0],left+width+(seed+j)%4,y,2,2);
    }
  }
  return c;
}

export function berryBush(snow) {
  const c=surface(24,20),p=brush(c.getContext("2d"));
  p("#17223166",2,14,20,4);
  p("#5a382e",10,10,4,7);
  for(const [x,y] of [[1,7],[6,2],[12,5],[7,8]]){
    p("#1a383b",x+1,y,9,9);p("#1a383b",x,y+2,11,5);
    p("#337363",x+1,y+2,9,5);p("#51944f",x+2,y+1,7,4);
    p(snow?"#d0e7ec":"#96bc57",x+2,y+1,5,2);
  }
  for(const [x,y] of [[5,10],[9,5],[15,7],[12,12],[18,11]]) {
    p("#612d43",x-1,y,4,4);p("#f55952",x-1,y,3,3);p("#ffdda4",x,y);
  }
  return c;
}

export function stonePile(snow) {
  const c=surface(24,18),p=brush(c.getContext("2d"));
  p("#1b233755",1,13,22,4);
  for(const [x,y,r] of [[11,1,6],[2,7,4],[14,8,4]]) {
    p("#303347",x-1,y+2,r*2+2,r+2);p("#303347",x+1,y,r*2-2,r+5);
    p("#63657d",x,y+2,r*2,r+1);p("#989aad",x+1,y+1,r+1,r);
    p(snow?"#e0eff8":"#c8c4c1",x+1,y+1,r,2);
  }
  return c;
}

export function shelter(id,level=1) {
  const canvas=surface(64,56),p=brush(canvas.getContext("2d"));
  if(id==="tent"){
    for(let i=0;i<35;i++){
      const w=Math.round(i*.72);
      p(ink,31-w,17+i,2*w+3,3);p("#d49a45",32-w,17+i,2*w,2);p("#965132",32,17+i,w,2);
      if(i>15){const d=Math.floor((i-15)*.39);p("#342535",32-d,17+i,2*d,2);}
    }
  }else{
    const wall=id==="brick"?"#b65844":id==="shelter"?"#6b8691":"#a0653c";
    p(ink,7,16,50,38);p(wall,9,18,46,33);
    for(let y=26;y<=50;y+=4) p("#281c3255",9,y,46);
    p(ink,25,31,14,23);p("#643833",27,33,10,19);p(gold,34,42,2,2);
    for(const x of [12,41]){
      p(ink,x,31,11,12);p("#ff9d3c",x+1,32,9,9);p("#ffe392",x+2,32,7,4);
      p(ink,x+5,32,1,9);p(ink,x+1,36,9);
    }
    p(ink,45,4,8,19);p(wall,46,5,6,15);
    for(let i=0;i<22;i++){
      const w=id==="shelter"?28:17+Math.floor(i*.59);
      p(ink,31-w,4+i,w*2+2,4);p(i%5===0?"#6d8892":"#384460",33-w,4+i,w*2-2,2);
    }
    p("#c98249",6,52,52,2);
  }
  if(level>1){p(ink,31,0,2,20);p("#ee5242",33,1,11,6);p(gold,34,2,level*2,2);}
  return canvas;
}
