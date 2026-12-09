/* The parlor viewer. It draws the model the way a measured drawing would:
   written parts are paper white with ink edges, only open questions carry color (and dashed edges),
   cut surfaces are filled solid, and walls in front of the eye are cut down, never ghosted. */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {loadDrawings,addDrawings,labelPoint,labelText,cardHTML,cardSpot} from './drawings.js';

const $=id=>document.getElementById(id);
const {state,byId,select,clear}=window.parlor;
window.fordLoader.step(0.45);

/* ---------- numbers, as in build_parlor.py ---------- */
const IN=0.0254,FT=0.3048,ft=(f,i=0)=>(f*12+i)*IN;
const W=ft(19,6),D=ft(18,4),H=ft(10,2.75),HX=W/2,HZ=D/2,T=ft(0,6),T_PART=ft(0,4),T_NW=ft(0,5.5);
const SILL=ft(2,6.5),RAIL_TOP=ft(2,6.25),RAIL_H=ft(0,3.375),BASE_H=ft(0,6),MT_TOP=ft(4,11.75),MT_H=ft(0,6);
const BR_W=ft(6,10),BR_D=ft(1,10),OP_W=ft(4,3.5),OP_H=ft(3,1.5),BK_W=ft(2,8.5),FB_D=ft(1,5);
const HE_W=ft(5,1.5),HE_D=ft(1,10),CH=ft(0,5.75),CP=ft(0,6.5),CB_W=ft(5,4.5),CB_P=ft(1,1.5);
const SU_S=ft(0,6.25),SU_B=ft(0,2),SU_F=ft(0,8),CAS_W=ft(0,6.75),FRZ_H=ft(0,5.25),CAP_H=ft(0,4.625);
const W154={x:-HX+ft(7,7.5)-T,w:ft(3,1),h:ft(5,6.625),n:'154'},W153={x:-HX+ft(17,2)-T,w:ft(3,.5),h:ft(5,6.375),n:'153'};
const W155={z:HZ-(ft(5,1.5)-T),w:ft(3,1),h:ft(5,6.625),n:'155'},DOOR={z:HZ-ft(8,3.75),w:ft(2,10.5),h:ft(6,4)};
const NORTH=4.3*Math.PI/180;   // north arrow on sheet 5: east of the plan's vertical, read off the scan
const LOW=ft(2,10),EYE=ft(5,3);

let units=store.get('ford-units')==='m'?'m':'ft';
const ftin=m=>{
  let n=Math.round(m/IN*8);const f=Math.floor(n/96);n-=f*96;
  const i=Math.floor(n/8);let r=n-i*8,d=8;while(r&&r%2===0){r/=2;d/=2}
  const frac=r?r+'/'+d:'';
  return f?`${f}'-${i}${frac?' '+frac:''}"`:`${i||!frac?i:''}${i&&frac?' ':''}${frac}"`;
};
const len=(m,digits=2)=>units==='m'?m.toFixed(digits)+' m':ftin(m);

/* ---------- renderer ---------- */
const view=$('view'),tip=$('tip'),labels=$('labels'),cross=$('cross'),pin=$('pin'),opts=$('opts');
const fail=text=>{
  const load=$('load');if(load){load.innerHTML=`<p>${text} <a href="record.html">Read the record instead</a>.</p>`;load.hidden=false}
  document.querySelectorAll('#tools button,.zoom button').forEach(b=>{b.disabled=true});
  window.fordLoader.finish();
};
let renderer;
try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:false})}
catch(e){fail('This browser can\'t draw the model.');throw e}
renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.localClippingEnabled=true;
view.prepend(renderer.domElement);
const canvas=renderer.domElement;
canvas.tabIndex=0;canvas.setAttribute('role','application');
canvas.setAttribute('aria-label','Model of the parlor. Arrow keys turn or move it, plus and minus zoom, 0 resets.');
canvas.setAttribute('aria-describedby','roomDesc');
const scene=new THREE.Scene();
const persp=new THREE.PerspectiveCamera(32,1,0.05,200),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0.1,100);
let cam=persp;
const ctl=new OrbitControls(ortho,canvas);
ctl.screenSpacePanning=true;ctl.enableDamping=false;   /* no drift after a drag, so drawings stay square */
let dirty=true;
const draw=()=>{dirty=true};
ctl.addEventListener('change',draw);

const V3=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z),V=(x,y,z)=>V3(x,y,z).normalize();
const lineGeo=pts=>new THREE.BufferGeometry().setFromPoints(pts);

/* ---------- views ---------- */
const AXON=V(0.62,0.72,0.8),TOP=V(0,1,0.0001);
const VIEWS={
  room:{tag:'AX',title:'Room, cut open',dir:AXON},
  plan:{tag:'PL',title:'Plan',dir:TOP,cut:'level'},
  north:{tag:'N',title:'North wall elevation',dir:V3(0,0,1),cut:'north'},
  east:{tag:'E',title:'East wall elevation',dir:V3(-1,0,0),cut:'east'},
  south:{tag:'S',title:'South wall elevation',dir:V3(0,0,-1),cut:'south'},
  west:{tag:'W',title:'West wall elevation',dir:V3(1,0,0),cut:'west'},
  inside:{tag:'IN',title:'Inside, eye at 5\'-3"',dir:AXON}
};
let mode='room',perspective=false,colored=store.get('ford-color')!=='off',dimsOn=true;
const isElev=()=>['north','south','east','west'].includes(mode);
const turns=()=>mode==='room';
const fovFor=m=>m==='room'&&perspective?32:0;

/* ---------- cuts ---------- */
const noPlane=()=>new THREE.Plane(V3(0,-1,0),1000);
const cutPlane=noPlane();
const SIDES=['south','north','west','east'];
const N={south:V3(0,0,1),north:V3(0,0,-1),west:V3(-1,0,0),east:V3(1,0,0)};
const side={};for(const s of SIDES)side[s]={plane:noPlane(),h:H+0.05,low:false};
const free=noPlane();
const planesFor=s=>[s?side[s].plane:free,cutPlane];
const CUTS={
  level:{n:V3(0,-1,0),min:ft(0,2),max:H,k:v=>v},
  north:{n:V3(0,0,-1),min:ft(0,6),max:D,k:v=>-HZ+v},
  south:{n:V3(0,0,1),min:ft(0,6),max:D,k:v=>-(HZ-v)},
  east:{n:V3(1,0,0),min:ft(0,6),max:W,k:v=>-(HX-v)},
  west:{n:V3(-1,0,0),min:ft(0,6),max:W,k:v=>-HX+v}
};
const ELEV_AT={level:LOW,north:ft(4,8),south:ft(5),east:ft(5),west:ft(5)};
const AA={level:LOW,north:HZ,south:HZ,east:HX,west:HX};   /* A-A runs through the fireplace, B-B across the middle */
const cut={on:false,axis:'level',at:{...ELEV_AT}};
const cutName=()=>{
  const a=cut.axis,v=cut.at[a];
  if(a==='level')return `cut ${len(v)} above the floor`;
  if(Math.abs(v-AA[a])<0.01)return `Section ${a==='east'||a==='west'?'A-A':'B-B'}, looking ${a}`;
  return `Section looking ${a}, ${len(v)} from the ${a} wall`;
};

/* ---------- model ---------- */
const map=n=>n.startsWith('win_')?'windows':n.startsWith('fireplace')?'fireplace':n.startsWith('cornice')?'cornice':n.startsWith('chairrail')?'chairrail':n.startsWith('base_')?'base':n.startsWith('doortrim')?'doortrim':n.startsWith('surround')?'surround':n.split('__')[0];
const LETTER={s:'south',n:'north',w:'west',e:'east'};
const sideOf=n=>{
  let m=n.match(/^wall_(\w+?)__/);if(m)return m[1];
  m=n.match(/^cornice_(\d)/);if(m)return SIDES[+m[1]];
  m=n.match(/^(?:chairrail|base)_([snwe])/);if(m)return LETTER[m[1]];
  if(n.startsWith('win_s'))return'south';if(n==='win_w')return'west';
  if(n.startsWith('doortrim'))return'east';
  if(/^(surround|mantel|fireplace|chimneyback)/.test(n))return'north';
  return null;
};
let meshes=[],outlines=[];
const partBox={};
let css={};
const readColors=()=>{
  const s=getComputedStyle(document.documentElement);
  for(const k of['ink','paper','solid','mute','floor','face','poche','sel','doc','inf','sca','ass','inf-face','sca-face','ass-face','accent'])
    css[k]=new THREE.Color(s.getPropertyValue('--'+k).trim()||'#888');
  css.hex=k=>'#'+css[k].getHexString();
};
const SHORT={documented:'doc',inferred:'inf',scaled:'sca',assumed:'ass'};
const faceColor=id=>{
  const k=byId[id].evidence;
  let c=(k==='documented'||!colored?(id==='floor'?css.floor:css.face):css[SHORT[k]+'-face']).clone();
  if(id===state.sel)return css.sel.clone().lerp(css.face,0.18);
  if(id===state.hover)c.lerp(css.sel,0.32);
  else if(state.level===k)c.lerp(k==='documented'?css.accent:css[SHORT[k]],0.5);
  return c;
};

const paint=()=>{
  for(const m of meshes)m.material.color.copy(faceColor(m.userData.id));
  for(const o of outlines){
    const k=byId[o.userData.id].evidence;
    o.material.color.copy(k==='documented'?css.ink:css[SHORT[k]]);
  }
  for(const d of dims)d.line.material.color.copy(d.part===state.sel?css.sel:css[SHORT[d.l]]);
  symbols.material.color.copy(css.ink);overhead.material.color.copy(css.mute);marks.material.color.copy(css.sel);
  measureMat.color.copy(css.sel);
  for(const s of Object.values(sheets))s.mesh?.material.color.copy(css.sel);
  for(const o of drawn)o.material.uniforms.uInk.value.copy(css.ink);
  buildSelection();buildCaps();draw();
};

/* ---------- outlines: one per real edge, openings drawn as openings ---------- */
const boxPts=(a,b)=>{const p=[];const v=(i,j,k)=>V3(i?b.x:a.x,j?b.y:a.y,k?b.z:a.z);
  for(const j of[0,1])for(const k of[0,1])p.push(v(0,j,k),v(1,j,k));
  for(const i of[0,1])for(const k of[0,1])p.push(v(i,0,k),v(i,1,k));
  for(const i of[0,1])for(const j of[0,1])p.push(v(i,j,0),v(i,j,1));return p};
const DASH={inferred:[0.09,0.055],scaled:[0.045,0.035],assumed:[0.02,0.045]};
const addOutline=(pts,id,s)=>{
  const k=byId[id].evidence,d=DASH[k];
  const mat=d?new THREE.LineDashedMaterial({dashSize:d[0],gapSize:d[1],clippingPlanes:planesFor(s)}):new THREE.LineBasicMaterial({clippingPlanes:planesFor(s)});
  const l=new THREE.LineSegments(lineGeo(pts),mat);
  if(d)l.computeLineDistances();
  l.userData={id,side:s,pts};outlines.push(l);scene.add(l);
};
const buildOutlines=()=>{
  const boxes=meshes.map(m=>({m,n:m.userData.name,b:new THREE.Box3().setFromObject(m)}));
  for(const x of boxes){const id=x.m.userData.id;(partBox[id]||(partBox[id]=new THREE.Box3())).union(x.b)}
  for(const s of['south','west','east']){
    const w=boxes.filter(x=>x.n.startsWith(`wall_${s}__`)),all=w.reduce((a,x)=>a.union(x.b),new THREE.Box3());
    const pts=boxPts(all.min,all.max),top=all.max.y,axis=s==='south'?'x':'z';
    for(const head of w.filter(x=>x.b.min.y>0.1)){
      const sill=w.find(x=>x!==head&&x.b.min.y<0.01&&x.b.max.y<top-0.1&&Math.abs(x.b.min[axis]-head.b.min[axis])<0.01);
      const a=head.b.min.clone(),b=head.b.max.clone();a.y=sill?sill.b.max.y:0;b.y=head.b.min.y;
      pts.push(...boxPts(a,b));
    }
    addOutline(pts,`wall_${s}`,s);
  }
  for(const x of boxes.filter(x=>x.n.startsWith('wall_north__')))addOutline(boxPts(x.b.min,x.b.max),'wall_north','north');
  const w=OP_W/2,front=-HZ+BR_D,back=front-FB_D,bw=BK_W/2;
  addOutline(boxPts(V3(-BR_W/2,0,-HZ),V3(BR_W/2,H,front)).concat([
    [-w,0,front],[-w,OP_H,front],[-w,OP_H,front],[w,OP_H,front],[w,OP_H,front],[w,0,front],
    [-w,OP_H,front],[-bw,OP_H,back],[w,OP_H,front],[bw,OP_H,back],[-bw,OP_H,back],[bw,OP_H,back],
    [-bw,0,back],[-bw,OP_H,back],[bw,0,back],[bw,OP_H,back],[-w,0,front],[-bw,0,back],[w,0,front],[bw,0,back],[-bw,0,back],[bw,0,back]].map(p=>V3(...p))),'fireplace','north');
  addOutline(boxPts(V3(-BR_W/2,0,-HZ-T_NW),V3(BR_W/2,H,-HZ)),'fireplace','north');
  for(const x of boxes.filter(x=>!/^(wall_|fireplace)/.test(x.n)))addOutline(boxPts(x.b.min,x.b.max),x.m.userData.id,x.m.userData.side);
};

/* ---------- the selected part gets a heavy red line ---------- */
const selGroup=new THREE.Group();scene.add(selGroup);
const buildSelection=()=>{
  for(const c of selGroup.children){c.geometry.dispose();c.material.dispose()}
  selGroup.clear();
  if(!state.sel)return;
  const{w,h}=viewSize();
  for(const o of outlines.filter(o=>o.userData.id===state.sel)){
    const g=new LineSegmentsGeometry();g.setPositions(o.userData.pts.flatMap(p=>[p.x,p.y,p.z]));
    const m=new LineMaterial({color:css.sel.getHex(),linewidth:2.6,clippingPlanes:planesFor(o.userData.side),clipping:true});
    m.resolution.set(w,h);
    const l=new LineSegments2(g,m);l.renderOrder=3;selGroup.add(l);
  }
};

/* ---------- cut surfaces (poche): every block is convex, so each section is one polygon ---------- */
const capGroup=new THREE.Group();scene.add(capGroup);
const section=(tris,plane)=>{
  const pts=[],seen=new Set();
  const add=p=>{const k=`${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;if(!seen.has(k)){seen.add(k);pts.push(p)}};
  for(let i=0;i<tris.length;i+=3)for(let e=0;e<3;e++){
    const a=tris[i+e],b=tris[i+(e+1)%3],da=plane.distanceToPoint(a),db=plane.distanceToPoint(b);
    if((da<0)!==(db<0))add(a.clone().lerp(b,da/(da-db)));
  }
  if(pts.length<3)return null;
  const c=pts.reduce((s,p)=>s.add(p),V3()).multiplyScalar(1/pts.length);
  const u=Math.abs(plane.normal.y)>0.5?V3(1,0,0):V3(0,1,0),v=V3().crossVectors(plane.normal,u);
  const ang=p=>{const d=p.clone().sub(c);return Math.atan2(d.dot(v),d.dot(u))};
  return pts.sort((p,q)=>ang(p)-ang(q));
};
const shown=id=>!!byId[id]&&(id!=='ceiling'||state.ceil||state.sel==='ceiling'||isElev()||mode==='inside');
function buildCaps(){
  for(const c of capGroup.children){c.geometry.dispose();c.material.dispose()}
  capGroup.clear();
  const add=(m,plane,other)=>{
    const poly=section(m.userData.tris,plane);if(!poly)return;
    const tri=[];for(let i=1;i<poly.length-1;i++)tri.push(poly[0],poly[i],poly[i+1]);
    const id=m.userData.id,k=byId[id].evidence;
    const color=id===state.sel?css.sel:k==='documented'||!colored?css.poche:css[SHORT[k]];
    const cap=new THREE.Mesh(lineGeo(tri),new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide,clippingPlanes:[other],polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
    cap.position.copy(plane.normal).multiplyScalar(-0.002);cap.userData={id,poly};capGroup.add(cap);
  };
  for(const m of meshes){
    if(!shown(m.userData.id))continue;
    const s=m.userData.side;
    if(cut.on)add(m,cutPlane,s?side[s].plane:free);
    if(s&&side[s].h<H)add(m,side[s].plane,cutPlane);
  }
}
const applyCut=()=>{
  if(cut.on)cutPlane.set(CUTS[cut.axis].n,CUTS[cut.axis].k(cut.at[cut.axis]));
  else cutPlane.set(V3(0,-1,0),1000);
  buildCaps();titles();marksFor();draw();
};

/* ---------- drawing symbols: door swing and glazing in plan, dashed lines for what is overhead ---------- */
const symbols=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({depthTest:false}));
const overhead=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({dashSize:0.12,gapSize:0.08,depthTest:false}));
const marks=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({dashSize:0.28,gapSize:0.07,depthTest:false}));
(()=>{
  const p=[],Y=LOW,seg=(a,b,c,d)=>p.push(V3(a,Y,b),V3(c,Y,d));
  for(const w of[W154,W153])for(const z of[HZ+T*0.4,HZ+T*0.6])seg(w.x-w.w/2,z,w.x+w.w/2,z);
  for(const x of[-HX-T*0.4,-HX-T*0.6])seg(x,W155.z-W155.w/2,x,W155.z+W155.w/2);
  const hz=DOOR.z-DOOR.w/2,r=DOOR.w;                 /* hinged at the north jamb, swinging into the parlor */
  seg(HX,hz,HX-r,hz);
  for(let i=0;i<24;i++){const a=i/24*Math.PI/2,b=(i+1)/24*Math.PI/2;seg(HX-r*Math.sin(a),hz+r*Math.cos(a),HX-r*Math.sin(b),hz+r*Math.cos(b))}
  symbols.geometry=lineGeo(p);
  const q=[],o=(a,b,c,d)=>q.push(V3(a,H,b),V3(c,H,d)),i=CP,mz=-HZ+BR_D;
  o(-HX+i,HZ-i,HX-i,HZ-i);o(-HX+i,-HZ+i,-HX+i,HZ-i);o(HX-i,-HZ+i,HX-i,HZ-i);o(-HX+i,-HZ+i,-BR_W/2,-HZ+i);o(BR_W/2,-HZ+i,HX-i,-HZ+i);
  o(-BR_W/2,mz+ft(0,7.375),BR_W/2,mz+ft(0,7.375));o(-BR_W/2,mz,-BR_W/2,mz+ft(0,7.375));o(BR_W/2,mz,BR_W/2,mz+ft(0,7.375));
  overhead.geometry=lineGeo(q);overhead.computeLineDistances();
})();
for(const x of[symbols,overhead,marks]){x.renderOrder=4;x.visible=false;scene.add(x)}
/* section marks A-A and B-B, shown on the plan while the section tool is open */
const marksFor=()=>{
  const on=mode==='plan'&&panel.section;
  marks.visible=on;
  if(on){marks.geometry.dispose();marks.geometry=lineGeo([V3(0,LOW,-HZ-0.75),V3(0,LOW,HZ+0.35),V3(-HX-0.35,LOW,0),V3(HX+0.35,LOW,0)]);marks.computeLineDistances()}
};

/* ---------- dimensions: witness lines, slash ticks, figures along the line ---------- */
const dims=[],tags=[];
const dim=(views,a,b,off=[0,0,0],part=null,l='documented')=>{
  const A=V3(...a),B=V3(...b),O=V3(...off),P=A.clone().add(O),Q=B.clone().add(O);
  const along=Q.clone().sub(P).normalize();
  const flat=/plan|room/.test(views)&&Math.abs(along.y)<0.5?V3(0,1,0):/north|south/.test(views)?V3(0,0,1):/east|west/.test(views)?V3(1,0,0):V3(0,0,1);
  const slash=V3().crossVectors(along,flat).add(along).normalize().multiplyScalar(0.065);
  const pts=[P,Q,P.clone().sub(slash),P.clone().add(slash),Q.clone().sub(slash),Q.clone().add(slash)];
  if(O.lengthSq()>0){const n=O.clone().normalize();
    for(const[x,y]of[[A,P],[B,Q]])pts.push(x.clone().addScaledVector(n,0.05),y.clone().addScaledVector(n,0.07))}
  const line=new THREE.LineSegments(lineGeo(pts),new THREE.LineBasicMaterial({depthTest:false}));
  line.renderOrder=5;line.visible=false;scene.add(line);
  const el=document.createElement('span');el.className='dim';el.hidden=true;el.setAttribute('aria-hidden','true');labels.appendChild(el);
  dims.push({views:views.split(' '),a:P,b:Q,l,part,line,el,dist:A.distanceTo(B),text:''});
};
const writeDims=()=>{for(const d of dims){d.text=(d.l==='scaled'?'≈ ':'')+len(d.dist);d.el.textContent=d.text;d.el.dataset.l=d.l;d.w=0}};
/* the room view */
dim('room',[-HX,0,HZ+T],[HX,0,HZ+T],[0,0,0.55],'floor');
dim('room',[HX+T_PART,0,-HZ],[HX+T_PART,0,HZ],[0.55,0,0],'floor');
dim('room',[HX+T_PART,0,-HZ-T_NW],[HX+T_PART,H,-HZ-T_NW],[0.35,0,0],'ceiling','inferred');
/* plan */
dim('plan',[-HX,LOW,HZ-0.62],[HX,LOW,HZ-0.62],[0,0,0],'floor');
dim('plan',[-HX+0.62,LOW,-HZ],[-HX+0.62,LOW,HZ],[0,0,0],'floor');
dim('plan',[-HX-T,LOW,HZ+T],[W154.x,LOW,HZ+T],[0,0,0.42],'wall_south');
dim('plan',[W154.x,LOW,HZ+T],[W153.x,LOW,HZ+T],[0,0,0.42],'wall_south');
dim('plan',[-HX-T,LOW,W155.z],[-HX-T,LOW,HZ+T],[-0.42,0,0],'wall_west');
dim('plan',[HX+T_PART,LOW,DOOR.z],[HX+T_PART,LOW,HZ],[0.42,0,0],'wall_east');
dim('plan',[HX-1.0,LOW,DOOR.z-DOOR.w/2],[HX-1.0,LOW,DOOR.z+DOOR.w/2],[0,0,0],'wall_east');
dim('plan',[-BR_W/2,LOW,-HZ-T_NW],[BR_W/2,LOW,-HZ-T_NW],[0,0,-CB_P-0.3],'fireplace');
dim('plan',[-HX,LOW,-HZ+BR_D+0.9],[0,LOW,-HZ+BR_D+0.9],[0,0,0],'fireplace');
dim('plan',[-BR_W/2,LOW,-HZ],[-BR_W/2,LOW,-HZ+BR_D],[-0.24,0,0],'fireplace');
dim('plan',[CB_W/2,LOW,-HZ-T_NW-CB_P],[CB_W/2,LOW,-HZ-T_NW],[0.55,0,0],'chimneyback');
dim('plan',[-HE_W/2,LOW,-HZ+BR_D+HE_D],[HE_W/2,LOW,-HZ+BR_D+HE_D],[0,0,0.2],'hearth','scaled');
/* north wall */
const zf=-HZ+BR_D+0.3;
dim('north',[-HX,0,zf],[-HX,H,zf],[0.32,0,0],'ceiling','inferred');
dim('north',[-BR_W/2,0,zf],[-BR_W/2,MT_TOP,zf],[-0.22,0,0],'mantel');
dim('north',[-BR_W/2,MT_TOP,zf],[BR_W/2,MT_TOP,zf],[0,0.26,0],'fireplace');
dim('north',[-OP_W/2,0,zf],[OP_W/2,0,zf],[0,-0.24,0],'fireplace');
dim('north',[-0.35,0,zf],[-0.35,OP_H,zf],[0,0,0],'fireplace');
dim('north',[0.25,OP_H,zf],[0.25,OP_H+SU_S,zf],[0,0,0],'surround');
dim('north',[0.25,OP_H+SU_S,zf],[0.25,OP_H+SU_S+SU_B,zf],[0,0,0],'surround');
dim('north',[0.25,OP_H+SU_S+SU_B,zf],[0.25,OP_H+SU_S+SU_B+SU_F,zf],[0,0,0],'surround');
dim('north',[0.25,MT_TOP-MT_H,zf],[0.25,MT_TOP,zf],[0,0,0],'mantel');
const xr=BR_W/2+0.3;
dim('north',[xr,0,zf],[xr,BASE_H,zf],[0,0,0],'base');
dim('north',[xr,BASE_H,zf],[xr,RAIL_TOP-RAIL_H,zf],[0,0,0],'chairrail');
dim('north',[xr,RAIL_TOP-RAIL_H,zf],[xr,RAIL_TOP,zf],[0,0,0],'chairrail');
dim('north',[xr+0.35,0,zf],[xr+0.35,RAIL_TOP,zf],[0,0,0],'chairrail');
dim('north',[HX-0.4,H-CH,zf],[HX-0.4,H,zf],[0,0,0],'cornice','scaled');
/* south wall */
const zs=HZ-0.3;
dim('south',[HX,0,zs],[HX,H,zs],[-0.2,0,0],'ceiling','inferred');
for(const w of[W154,W153]){
  dim('south',[w.x-w.w/2,SILL+w.h,zs],[w.x+w.w/2,SILL+w.h,zs],[0,0.2,0],'windows');
  dim('south',[w.x+(w===W154?1:-1)*w.w/2,SILL,zs],[w.x+(w===W154?1:-1)*w.w/2,SILL+w.h,zs],[(w===W154?1:-1)*0.2,0,0],'windows');
}
dim('south',[W154.x,0,zs],[W154.x,SILL,zs],[0,0,0],'windows');
dim('south',[0,0,zs],[0,RAIL_TOP,zs],[0,0,0],'chairrail');
/* west wall */
const xw=-HX+0.3;
dim('west',[xw,0,-HZ],[xw,H,-HZ],[0,0,0.25],'ceiling','inferred');
dim('west',[xw,SILL+W155.h,W155.z-W155.w/2],[xw,SILL+W155.h,W155.z+W155.w/2],[0,0.2,0],'windows');
dim('west',[xw,SILL,W155.z-W155.w/2],[xw,SILL+W155.h,W155.z-W155.w/2],[0,0,-0.2],'windows');
dim('west',[xw,0,W155.z],[xw,SILL,W155.z],[0,0,0],'windows');
dim('west',[xw,0,-0.6],[xw,RAIL_TOP,-0.6],[0,0,0],'chairrail');
/* east wall */
const xe=HX-0.3,headTop=DOOR.h+CAS_W+FRZ_H+CAP_H,dn=DOOR.z-DOOR.w/2,ds=DOOR.z+DOOR.w/2;
dim('east',[xe,0,HZ],[xe,H,HZ],[0,0,-0.2],'ceiling','inferred');
dim('east',[xe,DOOR.h*0.28,dn],[xe,DOOR.h*0.28,ds],[0,0,0],'wall_east');
dim('east',[xe,0,DOOR.z+0.2],[xe,DOOR.h,DOOR.z+0.2],[0,0,0],'wall_east');
dim('east',[xe,0,ds+CAS_W],[xe,headTop,ds+CAS_W],[0,0,0.45],'doortrim','inferred');
const dc=dn-CAS_W-0.3;
dim('east',[xe,DOOR.h,dc],[xe,DOOR.h+CAS_W,dc],[0,0,0],'doortrim','inferred');
dim('east',[xe,DOOR.h+CAS_W,dc],[xe,DOOR.h+CAS_W+FRZ_H,dc],[0,0,0],'doortrim','inferred');
dim('east',[xe,DOOR.h+CAS_W+FRZ_H,dc],[xe,headTop,dc],[0,0,0],'doortrim','inferred');
/* names and numbers, as the plan labels them */
const tag=(views,p,text,cls)=>{const el=document.createElement('span');el.className='tag-on '+cls;el.textContent=text;el.hidden=true;el.setAttribute('aria-hidden','true');labels.appendChild(el);tags.push({views:views.split(' '),p:V3(...p),el,text,cls})};
tag('plan',[0.5,LOW,0.2],'PARLOR','room');
tag('plan',[-HX+1.0,LOW,-HZ-0.55],'OFFICE','near');
tag('plan',[HX+0.75,LOW,-HZ+0.7],'HALL','near');
for(const w of[W154,W153])tag('plan',[w.x,LOW,HZ-0.22],w.n,'num');
tag('plan',[-HX+0.24,LOW,W155.z],'155','num');
tag('plan',[HX-0.3,LOW,DOOR.z+0.25],'102','num');

/* ---------- HABS sheets laid over the model, in red ---------- */
const sheets={
  plan:{n:5,by:'W. A. McSweeney',url:byId.floor.sheet_url,file:'sheet5-plan.png',note:'I lined it up on the inside corners of the room and stretched the scan separately each way to fit, so it cannot check the room size.',
    place:()=>{const px=2*HX/978,pz=2*HZ/912,x0=-HX+(2760-2820)*px,x1=-HX+(3860-2820)*px,z0=-HZ+(2950-3017)*pz,z1=-HZ+(3990-3017)*pz;
      const g=new THREE.PlaneGeometry(x1-x0,z1-z0);g.rotateX(-Math.PI/2);g.translate((x0+x1)/2,LOW+0.01,(z0+z1)/2);return g}}
};
let sheetOn=store.get('ford-drawings')!=='off',sheetAlpha=1;
/* HABS drawings projected onto the walls (drawings.js); one switch with the plan overlay */
let drawn=[],drawLabels=[];
const hidesDims=()=>sheetOn&&(mode==='plan'||mode==='north');
const showSheets=()=>{
  const s=sheets[mode];
  if(sheetOn&&s&&!s.mesh){
    const tex=new THREE.TextureLoader().load(s.file,draw);tex.anisotropy=renderer.capabilities.getMaxAnisotropy();
    s.mesh=new THREE.Mesh(s.place(),new THREE.MeshBasicMaterial({color:css.sel,alphaMap:tex,transparent:true,depthTest:false,depthWrite:false}));
    s.mesh.renderOrder=6;scene.add(s.mesh);
  }
  for(const[k,x]of Object.entries(sheets))if(x.mesh){x.mesh.visible=sheetOn&&mode===k;x.mesh.material.opacity=sheetAlpha}
  for(const o of drawn)o.visible=sheetOn;
  draw();
};

/* ---------- camera: one description for parallel and perspective, so they blend ---------- */
const viewSize=()=>({w:view.clientWidth,h:view.clientHeight});
const boxFor=m=>{
  if(m==='plan')return new THREE.Box3(V3(-HX-0.85,LOW,-HZ-T_NW-CB_P-0.55),V3(HX+0.9,LOW,HZ+0.85));
  if(m==='north'||m==='south')return new THREE.Box3(V3(-HX-0.2,m==='north'?-0.36:-0.12,0),V3(HX+0.2,H+0.16,0));
  if(m==='east'||m==='west')return new THREE.Box3(V3(0,-0.12,-HZ-0.2),V3(0,H+0.16,HZ+0.2));
  return new THREE.Box3(V3(-HX-0.15,-0.05,-HZ-T_NW),V3(HX+0.8,H+0.05,HZ+0.75));
};
/* the part of the drawing cell that nothing sits on */
const freeRect=()=>{
  const{w,h}=viewSize(),side_=w<600?8:24,top=w<600?8:20,bottom=(w<600?52:64)+(opts.hidden||w<1000?0:opts.offsetHeight+8);
  return{x:side_,y:top,w:Math.max(160,w-2*side_),h:Math.max(160,h-top-bottom),W:w,H:h};
};
const axes=dir=>{const fwd=dir.clone().negate(),right=V3().crossVectors(fwd,V3(0,1,0)).normalize();return{fwd,right,up:V3().crossVectors(right,fwd)}};
const fitState=(m,dir,f)=>{
  const box=boxFor(m),c=box.getCenter(V3()),{fwd,right,up}=axes(dir),fov=fovFor(m);
  let hw=0,hh=0,d=0;
  const tv=Math.tan(THREE.MathUtils.degToRad(fov/2)),th=tv*(f.W/f.H)*f.w/f.W,tvf=tv*f.h/f.H;
  for(let i=0;i<8;i++){
    const p=V3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).sub(c);
    hw=Math.max(hw,Math.abs(p.dot(right)));hh=Math.max(hh,Math.abs(p.dot(up)));
    if(fov)d=Math.max(d,Math.abs(p.dot(right))/th-p.dot(fwd),Math.abs(p.dot(up))/tvf-p.dot(fwd));
  }
  return{dir:dir.clone(),target:c,size:fov?2*d*tv:Math.max(2*hh*f.H/f.h,2*hw*f.H/f.w),fov};
};
let camH=1;
const read=()=>{
  const off=cam.position.clone().sub(ctl.target);
  return{dir:off.clone().normalize(),target:ctl.target.clone(),size:cam===ortho?camH/ortho.zoom:2*off.length()*Math.tan(THREE.MathUtils.degToRad(persp.fov/2)),fov:cam===ortho?0:persp.fov};
};
const apply=s=>{
  camH=viewSize().h||1;
  if(s.fov>0.5){
    cam=persp;persp.fov=s.fov;
    const d=s.size/(2*Math.tan(THREE.MathUtils.degToRad(s.fov/2)));
    persp.near=Math.max(0.05,d-25);persp.far=d+40;persp.position.copy(s.target).addScaledVector(s.dir,d);
  }else{
    cam=ortho;ortho.zoom=camH/s.size;ortho.position.copy(s.target).addScaledVector(s.dir,30);
  }
  cam.updateProjectionMatrix();cam.lookAt(s.target);ctl.object=cam;ctl.target.copy(s.target);draw();
};
let tween=null,full={size:10};
const limits=on=>{
  const d=full.size/(2*Math.tan(THREE.MathUtils.degToRad(16))),h=viewSize().h||1;
  ctl.minDistance=on?d*0.2:0;ctl.maxDistance=on?d*2.2:Infinity;
  ctl.minZoom=on?h/full.size*0.5:0;ctl.maxZoom=on?h/full.size*14:Infinity;
};
const go=(s,ms)=>{
  if(!ms||window.calm()){tween=null;apply(s);limits(true);ctl.update();return}
  limits(false);tween={a:read(),b:s,start:performance.now(),ms};draw();
};
const setOffset=()=>{
  const f=freeRect(),ox=f.W/2-(f.x+f.w/2),oy=f.H/2-(f.y+f.h/2);
  persp.aspect=f.W/f.H;ortho.left=-f.W/2;ortho.right=f.W/2;ortho.top=f.H/2;ortho.bottom=-f.H/2;
  for(const c of[persp,ortho]){c.setViewOffset(f.W,f.H,ox,oy,f.W,f.H);c.updateProjectionMatrix()}
  return f;
};
const frame=(dir,ms)=>{const f=setOffset();full=fitState(mode,dir||VIEWS[mode].dir,f);go(full,ms)};
/* keep the visitor's zoom and pan when the cell changes size */
const refit=()=>{
  if(!meshes.length||mode==='inside')return;
  const now=tween?tween.b:read(),was=full,f=setOffset();
  full=fitState(mode,now.dir,f);
  go({dir:now.dir,target:full.target.clone().add(now.target.clone().sub(was.target)),size:now.size*full.size/was.size,fov:full.fov},0);
};

/* ---------- inside: stand in the room and look around ---------- */
const inside={x:0.55,z:HZ-0.75,yaw:0.12,pitch:-0.06,fov:68};
const applyInside=()=>{
  const{w,h}=viewSize();
  cam=persp;persp.clearViewOffset();persp.aspect=w/h;
  persp.fov=w<h?Math.min(88,inside.fov*1.25):inside.fov;persp.near=0.05;persp.far=60;
  persp.position.set(inside.x,EYE,inside.z);
  persp.rotation.set(inside.pitch,inside.yaw,0,'YXZ');persp.updateProjectionMatrix();draw();
};
const look=(dyaw,dpitch,dfov=0)=>{
  inside.yaw+=dyaw;inside.pitch=THREE.MathUtils.clamp(inside.pitch+dpitch,-1.1,1.1);
  inside.fov=THREE.MathUtils.clamp(inside.fov+dfov,30,80);applyInside();
};
const walk=p=>{inside.x=THREE.MathUtils.clamp(p.x,-HX+0.3,HX-0.3);inside.z=THREE.MathUtils.clamp(p.z,-HZ+BR_D+0.3,HZ-0.3);applyInside()};

/* ---------- toolbar state ---------- */
const panel={section:false,measure:false};
const press=(id,v)=>$(id).setAttribute('aria-pressed',v);
const hint=$('hint');
const hintText=()=>{
  const touch=matchMedia('(pointer: coarse)').matches;
  hint.textContent=mode==='inside'?(touch?'Drag to look. Tap the floor to move.':'Drag to look. Click the floor to move.')
    :turns()?(touch?'Drag to turn. Tap a part.':'Drag to turn, scroll to zoom. Click a part.')
    :(touch?'Drag to move, pinch to zoom.':'Drag to move, scroll to zoom.');
};
const syncTools=()=>{
  for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',b.dataset.view===mode);
  press('bSection',panel.section);press('bMeasure',panel.measure);press('bDims',dimsOn);press('bColor',colored);press('bPersp',perspective);
  press('bSheet',sheetOn);
  $('bSheet').title='Show the HABS drawings on the walls and over the plan';
  $('bSection').disabled=$('bMeasure').disabled=mode==='inside';
  $('bPersp').disabled=!turns();$('bCeil').disabled=!turns();
  for(const id of['bLeft','bRight'])$(id).hidden=!(turns()||mode==='inside');
  $('bUnits').textContent=units==='m'?'Units: meters':'Units: feet and inches';
  canvas.classList.toggle('measuring',panel.measure);
  hintText();
};
const setControls=()=>{
  ctl.enabled=mode!=='inside';
  ctl.enableRotate=turns();ctl.enablePan=true;ctl.zoomToCursor=!turns();
  ctl.maxPolarAngle=Math.PI*0.495;
  if(!turns())ctl.maxPolarAngle=Math.PI/2;
  ctl.mouseButtons.LEFT=turns()?THREE.MOUSE.ROTATE:THREE.MOUSE.PAN;
  ctl.touches.ONE=turns()?THREE.TOUCH.ROTATE:THREE.TOUCH.PAN;
  canvas.style.touchAction='none';
};
const setView=(name,ms=700,keep=false)=>{
  if(state.sel&&name!==mode&&!keep)clear(false);
  mode=name;measure.first=null;cross.hidden=true;pin.hidden=true;tip.hidden=true;
  cut.at={...ELEV_AT};cut.on=!!VIEWS[name].cut;if(cut.on)cut.axis=VIEWS[name].cut;
  panel.section=false;
  if(name==='inside'&&panel.measure){panel.measure=false;clearMeasures()}
  setControls();applyCut();showSheets();syncTools();options();
  symbols.visible=overhead.visible=name==='plan';
  if(name==='inside'){tween=null;applyInside()}
  else{if(cam===persp)persp.rotation.set(0,0,0);frame(VIEWS[name].dir,ms)}
  stepWalls(true);paint();
};

/* title, scale bar, north needle */
const titles=()=>{
  $('vtag').textContent=mode==='room'&&perspective?'PE':VIEWS[mode].tag;
  let name=VIEWS[mode].title;
  const elevDefault=VIEWS[mode].cut&&cut.axis===VIEWS[mode].cut&&Math.abs(cut.at[cut.axis]-ELEV_AT[cut.axis])<0.005;
  if(mode==='plan')name=`Plan, ${cutName()}`;
  else if(cut.on&&!elevDefault)name=cut.axis==='level'?`${name}, ${cutName()}`:cutName();
  if($('vname').textContent!==name)$('vname').textContent=name;
};
let scaleKey='';
const readouts=()=>{
  const{w,h}=viewSize();
  let key='none';
  if(cam===ortho){
    const steps=units==='m'?[0.2,0.5,1,2,5]:[1,2,4,8,12],unit=units==='m'?1:FT;
    let best=steps[0];for(const s of steps)if(s*unit*ortho.zoom<=(w<600?96:150))best=s;
    key=`${best}|${units}|${Math.round(best*unit*ortho.zoom)}`;
  }
  if(key!==scaleKey){
    scaleKey=key;const el=$('scale');
    if(key==='none'){el.hidden=true}
    else{const[v,u,px]=key.split('|');el.hidden=false;el.style.width=px+'px';el.innerHTML=`<i></i><span>0</span><span>${v} ${u==='m'?'m':'ft'}</span>`}
  }
  const compass=$('compass');
  compass.hidden=isElev();
  if(!compass.hidden){
    const base=mode==='inside'?V3(inside.x,0,inside.z).addScaledVector(V3(-Math.sin(inside.yaw),0,-Math.cos(inside.yaw)),2):ctl.target.clone();
    let deg;
    if(mode==='inside')deg=(NORTH+inside.yaw)*180/Math.PI;
    else{const a=base.clone().project(cam),b=base.add(V3(Math.sin(NORTH),0,-Math.cos(NORTH))).project(cam);deg=Math.atan2((b.x-a.x)*w,(b.y-a.y)*h)*180/Math.PI}
    const t=`rotate(${deg.toFixed(1)} 20 20)`;
    if($('needle').getAttribute('transform')!==t)$('needle').setAttribute('transform',t);
  }
};

/* ---------- picking and measuring ---------- */
const ray=new THREE.Raycaster(),pt=new THREE.Vector2();
const visibleAt=(p,s)=>(!cut.on||cutPlane.distanceToPoint(p)>-4e-3)&&(!s||side[s].plane.distanceToPoint(p)>-4e-3);
const cast=(x,y)=>{
  const{w,h}=viewSize();pt.set(x/w*2-1,-y/h*2+1);cam.updateMatrixWorld();ray.setFromCamera(pt,cam);
  const hits=ray.intersectObjects([...capGroup.children,...meshes.filter(m=>shown(m.userData.id)&&!(m.userData.id==='ceiling'&&mode!=='inside'&&state.sel!=='ceiling'))]);
  return hits.find(i=>i.object.parent===capGroup||visibleAt(i.point,i.object.userData.side));
};
const toScreen=p=>{const{w,h}=viewSize(),v=p.clone().project(cam);return{x:(v.x+1)/2*w,y:(1-v.y)/2*h,z:v.z}};
/* a snap target must be what the eye sees there, not something behind a wall */
const inSight=(p,s)=>{
  const hit=cast(s.x,s.y);if(!hit)return true;
  return hit.distance>p.clone().sub(ray.ray.origin).dot(ray.ray.direction)-0.03;
};
const snap=(x,y)=>{
  let verts=[],edges=[];
  const near=(p,id,sideName,list)=>{
    if(!visibleAt(p,sideName))return;
    const s=toScreen(p),d=Math.hypot(s.x-x,s.y-y);
    if(d<=12)list.push({p:p.clone(),id,d,s,corner:true});
  };
  for(const m of meshes)if(shown(m.userData.id))for(const v of m.userData.verts)near(v,m.userData.id,m.userData.side,verts);
  for(const c of capGroup.children)for(const v of c.userData.poly)near(v,c.userData.id,null,verts);
  /* several corners can project to one spot: try the one nearest the eye first */
  const nearest=list=>list.sort((a,b)=>Math.round(a.d/2)-Math.round(b.d/2)||a.s.z-b.s.z||a.d-b.d).slice(0,40).find(c=>inSight(c.p,c.s));
  let best=nearest(verts);if(best)return best;
  for(const o of outlines){
    const q=o.userData.pts;
    for(let i=0;i<q.length;i+=2){
      const a=toScreen(q[i]),b=toScreen(q[i+1]),vx=b.x-a.x,vy=b.y-a.y,l=vx*vx+vy*vy;if(l<1)continue;
      const k=THREE.MathUtils.clamp(((x-a.x)*vx+(y-a.y)*vy)/l,0,1);
      near(q[i].clone().lerp(q[i+1],k),o.userData.id,o.userData.side,edges);
    }
  }
  best=nearest(edges);if(best){best.corner=false;best.edge=true;return best}
  const hit=cast(x,y);
  if(hit)return{p:hit.point.clone(),id:hit.object.userData.id,face:true};
  if(cam===ortho){const{w,h}=viewSize(),p=V3(x/w*2-1,-y/h*2+1,0).unproject(ortho),dir=read().dir;
    p.addScaledVector(dir,ctl.target.clone().sub(p).dot(dir));return{p,id:null}}
  return null;
};
const measure={first:null,list:[],last:''};
/* plain names for the ends of a measurement */
const ON={floor:'the floor',ceiling:'the ceiling',wall_south:'the south wall',wall_west:'the west wall',windows:'a window opening',wall_east:'the east wall',wall_north:'the north wall',fireplace:'the chimney breast',chimneyback:'the chimney behind the wall',hearth:'the hearth',mantel:'the mantel shelf',surround:'the fireplace surround',cornice:'the cornice',chairrail:'the chair rail',base:'the baseboard',doortrim:'the door casing'};
const measureMat=new THREE.LineBasicMaterial({depthTest:false});
const place=(x,y,freeAngle)=>{
  const s=snap(x,y);if(!s)return;
  if(!measure.first){measure.first=s;measure.last='First point set. Choose the second.';options();draw();return}
  const a=measure.first,b=s,delta=b.p.clone().sub(a.p);
  let locked='';
  if(!turns()){
    const dir=VIEWS[mode].dir,{right,up}=mode==='plan'?{right:V3(1,0,0),up:V3(0,0,1)}:axes(dir);
    const u=delta.dot(right),v=delta.dot(up);
    if(freeAngle)delta.copy(right.clone().multiplyScalar(u).addScaledVector(up,v));
    else{const flat=Math.abs(u)>=Math.abs(v);delta.copy(flat?right:up).multiplyScalar(flat?u:v);locked=mode==='plan'?'':flat?' across':' up'}
  }
  const end=a.p.clone().add(delta),dist=delta.length();
  const line=new THREE.LineSegments(lineGeo([a.p,end]),measureMat);line.renderOrder=7;scene.add(line);
  const el=document.createElement('span');el.className='dim sel';el.textContent=len(dist);labels.appendChild(el);
  measure.list.push({mode,a:a.p,b:end,dist,line,el,text:len(dist),w:0});
  const ends=[a,b].map(e=>e.id?ON[e.id]||byId[e.id].label:'a free point');
  const shaky=[a,b].map(e=>e.id&&byId[e.id].evidence!=='documented'?byId[e.id].label:null).filter(Boolean);
  if(Math.abs(delta.y)>0.01&&[a.p,b.p].some(p=>p.y>H-0.01))shaky.push(byId.ceiling.label);
  const where=ends[0]===ends[1]?`two points on ${ends[0]}`.replace('two points on a free point','two free points'):`${ends[0]} and ${ends[1]}`;
  measure.last=`${len(dist)}${locked}. Measured on my model, between ${where}.`+
    (shaky.length?` Rests on something I did not read as written for this room: ${[...new Set(shaky)].join(', ')}.`:'');
  measure.first=null;options();draw();
};
function clearMeasures(){
  for(const m of measure.list){scene.remove(m.line);m.line.geometry.dispose();m.el.remove()}
  measure.list=[];measure.first=null;measure.last='';pin.hidden=true;options();draw();
}

/* ---------- the panel above the toolbar ---------- */
let optsOpen='false,false,false';
function options(){
  const parts=[];
  if(panel.section){
    const c=CUTS[cut.axis],v=cut.at[cut.axis];
    parts.push(`<div class="optrow" role="group" aria-label="Section cut">
      <select id="cutAxis" aria-label="Cut direction">${[['level','Horizontal'],['west','A-A, looking west'],['east','A-A, looking east'],['north','B-B, looking north'],['south','B-B, looking south']].map(([k,n])=>`<option value="${k}"${k===cut.axis?' selected':''}>${n}</option>`).join('')}</select>
      <input type="range" id="cutAt" aria-label="Cut position" aria-valuetext="${esc(cutName())}" min="${Math.round(c.min/IN)}" max="${Math.round(c.max/IN)}" step="1" value="${Math.round(v/IN)}">
      <output id="cutOut">${esc(len(v))}</output></div>`);
  }
  if(sheetOn&&sheets[mode]){
    const s=sheets[mode];
    parts.push(`<div class="optrow" role="group" aria-label="Sheet overlay">
      <b>Red: HABS sheet ${s.n}</b>
      <input type="range" id="sheetAlpha" aria-label="Overlay strength" min="10" max="100" value="${Math.round(sheetAlpha*100)}">
      <a href="${esc(s.url)}">Open sheet ${s.n}</a>
      <small>${esc(s.note)}</small></div>`);
  }
  if(panel.measure){
    parts.push(`<div class="optrow"><b>Measure</b>
      <span role="status">${esc(measure.last||'Choose two points. Corners and edges snap.')}</span>
      ${measure.list.length||measure.first?'<button type="button" id="mClear">Clear</button>':''}
      <small>On a drawing the line stays level or plumb; hold Shift for any angle. Keyboard: arrows move the cross, Enter sets a point.</small></div>`);
  }
  const keep=document.activeElement&&opts.contains(document.activeElement)?document.activeElement.id:null;
  const open=[panel.section,sheetOn&&!!sheets[mode],panel.measure].join();
  opts.innerHTML=parts.join('');opts.hidden=!parts.length;
  if(keep)$(keep)?.focus();
  /* move the drawing only when the panel opens or closes, never while someone is clicking on it */
  if(open!==optsOpen){optsOpen=open;if(viewSize().w>=1000)refit()}
}
opts.addEventListener('input',ev=>{
  if(ev.target.id==='cutAt'){
    const v=ev.target.value*IN;
    cut.at[cut.axis]=Math.abs(v-AA[cut.axis])<IN*0.6?AA[cut.axis]:v;applyCut();
    $('cutOut').textContent=len(cut.at[cut.axis]);ev.target.setAttribute('aria-valuetext',cutName());
  }
  if(ev.target.id==='sheetAlpha'){sheetAlpha=ev.target.value/100;showSheets()}
});
/* a vertical cut is seen from the side that was cut away */
const FACING={north:V(0.45,0.55,1),south:V(0.45,0.55,-1),east:V(-1,0.55,0.45),west:V(1,0.55,0.45)};
const cutTo=axis=>{
  cut.axis=axis;cut.on=true;cut.at[axis]=AA[axis];
  if(!turns()){
    const want=axis==='level'?'plan':axis;
    if(mode!==want){setView(want);panel.section=true;cut.at[axis]=AA[axis];syncTools()}
  }
  applyCut();options();
  if(turns())frame(FACING[axis]||AXON,700);
  stepWalls(true);
};
opts.addEventListener('change',ev=>{if(ev.target.id==='cutAxis')cutTo(ev.target.value)});
opts.addEventListener('click',ev=>{if(ev.target.id==='mClear')clearMeasures()});

const act={
  section(){
    if(mode==='inside')return;
    panel.section=!panel.section;
    if(panel.section){if(!VIEWS[mode].cut){cut.on=true;cut.axis='level';cut.at.level=LOW}}
    else{cut.at={...ELEV_AT};cut.on=!!VIEWS[mode].cut;if(cut.on)cut.axis=VIEWS[mode].cut}
    applyCut();syncTools();options();stepWalls(true);
  },
  measure(){
    if(mode==='inside')return;
    panel.measure=!panel.measure;cross.hidden=true;
    if(panel.measure){measure.first=null;measure.last='';if(state.sel)clear(false);options()}else clearMeasures();
    syncTools();
  },
  sheet(){sheetOn=!sheetOn;store.set('ford-drawings',sheetOn?'on':'off');showSheets();syncTools();options()},
  dims(){dimsOn=!dimsOn;syncTools();draw()},
  persp(){if(!turns())return;perspective=!perspective;syncTools();titles();frame(read().dir,700)},
  color(){colored=!colored;store.set('ford-color',colored?'on':'off');syncTools();paint()},
  units(){units=units==='m'?'ft':'m';store.set('ford-units',units);writeDims();scaleKey='';
    for(const m of measure.list){m.text=m.el.textContent=len(m.dist);m.w=0}measure.last='';titles();syncTools();options();draw()}
};
for(const[id,fn]of[['bSection','section'],['bMeasure','measure'],['bSheet','sheet'],['bDims','dims'],['bPersp','persp'],['bColor','color'],['bUnits','units']])$(id).addEventListener('click',()=>act[fn]());
for(const b of document.querySelectorAll('[data-view]'))b.addEventListener('click',()=>setView(b.dataset.view));
$('compass').addEventListener('click',()=>setView('plan'));

/* turn, move and zoom without dragging */
const nudge=(x,y,zoom)=>{
  if(mode==='inside'){look(-x*1.2,-y,zoom<1?-6:zoom>1?6:0);return}
  const now=tween?tween.b:read(),s={...now,dir:now.dir.clone(),target:now.target.clone()};
  if(turns()){
    const sp=new THREE.Spherical().setFromVector3(s.dir);
    sp.theta+=x;sp.phi=THREE.MathUtils.clamp(sp.phi+y,0.05,Math.PI*0.495);
    s.dir=V3().setFromSpherical(sp).normalize();
  }else{
    const{right,up}=axes(s.dir);s.target.addScaledVector(right,x*s.size*0.5).addScaledVector(up,-y*s.size*0.8);
  }
  s.size=THREE.MathUtils.clamp(s.size*zoom,full.size*0.1,full.size*2);
  go(s,250);
};
const reset=()=>{
  if(mode==='inside'){Object.assign(inside,{x:0.55,z:HZ-0.75,yaw:0.12,pitch:-0.06,fov:68});applyInside();return}
  cut.at={...ELEV_AT};if(VIEWS[mode].cut){cut.axis=VIEWS[mode].cut;cut.on=true}applyCut();options();frame(VIEWS[mode].dir,500);
};
$('bLeft').addEventListener('click',()=>nudge(-Math.PI/8,0,1));$('bRight').addEventListener('click',()=>nudge(Math.PI/8,0,1));
$('bIn').addEventListener('click',()=>nudge(0,0,0.8));$('bOut').addEventListener('click',()=>nudge(0,0,1.25));
$('bFit').addEventListener('click',reset);

let key={x:0,y:0};
const showCross=(x,y)=>{
  const s=snap(x,y),at=s?toScreen(s.p):{x,y};
  cross.hidden=false;cross.classList.toggle('snapped',!!s?.corner);cross.classList.toggle('edge',!!s?.edge);
  cross.style.transform=`translate(${at.x}px,${at.y}px)`;
};
const moveCross=(dx,dy)=>{
  const{w,h}=viewSize();
  if(cross.hidden){const f=freeRect();key={x:f.x+f.w/2,y:f.y+f.h/2}}
  key={x:THREE.MathUtils.clamp(key.x+dx,0,w),y:THREE.MathUtils.clamp(key.y+dy,0,h)};
  showCross(key.x,key.y);
};
canvas.addEventListener('keydown',ev=>{
  if(ev.metaKey||ev.ctrlKey||ev.altKey)return;
  const arrow={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[ev.key],k=ev.key.toLowerCase();
  if(panel.measure&&arrow){ev.preventDefault();const step=ev.shiftKey?1:10;moveCross(arrow[0]*step,arrow[1]*step);return}
  if(panel.measure&&ev.key==='Enter'&&!cross.hidden){ev.preventDefault();place(key.x,key.y,ev.shiftKey);return}
  if(arrow){ev.preventDefault();nudge(arrow[0]*0.2,arrow[1]*0.12,1);return}
  if(ev.key==='+'||ev.key==='='){nudge(0,0,0.85);return}
  if(ev.key==='-'){nudge(0,0,1.18);return}
  if(ev.key==='0'){reset();return}
  const v={r:'room',p:'plan',i:'inside',n:'north',e:'east',s:'south',w:'west'}[k];
  if(v){setView(v);return}
  const tool={x:'section',m:'measure',o:'sheet',d:'dims',u:'units'}[k];
  if(tool)act[tool]();
});
addEventListener('keydown',ev=>{
  if(ev.key==='Escape'&&panel.measure&&!document.querySelector('dialog[open]')){ev.stopPropagation();act.measure();$('bMeasure').focus({preventScroll:true})}
},true);

/* ---------- pointer: pick, hover, look, measure ---------- */
let down=null,overCanvas=null;
const local=ev=>{const r=view.getBoundingClientRect();return[ev.clientX-r.left,ev.clientY-r.top]};
const hoverPart=id=>{if(id!==overCanvas){overCanvas=id;state.hover=id;paint();canvas.style.cursor=id?'pointer':''}};
canvas.addEventListener('pointerdown',ev=>{down={x:ev.clientX,y:ev.clientY,px:ev.clientX,py:ev.clientY,moved:false};tip.hidden=true;
  if(mode==='inside')canvas.setPointerCapture(ev.pointerId)});
canvas.addEventListener('pointerup',ev=>{
  const d=down;down=null;
  if(!d||d.moved||Math.hypot(ev.clientX-d.x,ev.clientY-d.y)>6)return;
  const[x,y]=local(ev);
  if(panel.measure){key={x,y};showCross(x,y);place(x,y,ev.shiftKey);return}
  const hit=cast(x,y);
  if(mode==='inside'&&hit&&(hit.object.userData.id==='floor'||hit.object.userData.id==='hearth')){walk(hit.point);return}
  if(hit){const id=hit.object.userData.id;if(card.id===id&&state.sel===id){clear(false);return}select(id,canvas);openCard(id,hit.point)}
  else clear(false);
});
canvas.addEventListener('pointercancel',()=>{down=null});
canvas.addEventListener('pointermove',ev=>{
  if(down){
    if(Math.hypot(ev.clientX-down.x,ev.clientY-down.y)>6)down.moved=true;
    if(mode==='inside'&&down.moved){const k=persp.fov*Math.PI/180/viewSize().h;look((ev.clientX-down.px)*k,(ev.clientY-down.py)*k)}
    down.px=ev.clientX;down.py=ev.clientY;return;
  }
  if(ev.pointerType!=='mouse')return;
  const[x,y]=local(ev);
  if(panel.measure){key={x,y};showCross(x,y);tip.hidden=true;return}
  const id=cast(x,y)?.object.userData.id||null;
  hoverPart(id);
  tip.hidden=!id||id===state.sel;if(tip.hidden)return;
  tip.innerHTML=`<b>${esc(byId[id].label)}</b>${esc(LEV[byId[id].evidence].n)}`;
  tip.style.transform=`translate(${Math.max(8,Math.min(x+14,view.clientWidth-tip.offsetWidth-8))}px,${Math.min(y+14,view.clientHeight-tip.offsetHeight-8)}px)`;
});
canvas.addEventListener('pointerleave',ev=>{tip.hidden=true;if(panel.measure&&ev.pointerType==='mouse')cross.hidden=true;hoverPart(null)});
ctl.addEventListener('start',()=>{if(tween){tween=null;limits(true)}hint.classList.add('gone')});
view.addEventListener('wheel',ev=>{
  if(!ev.ctrlKey&&scrollY>4){ev.stopPropagation();return}        /* once the page has moved, the wheel scrolls the page */
  if(mode==='inside'){ev.preventDefault();look(0,0,Math.sign(ev.deltaY)*3)}
},{capture:true,passive:false});

/* ---------- save a drawing: a 17 x 11 in sheet at 200 dpi, at a stated scale ---------- */
const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
const withDpi=async blob=>{
  const src=new Uint8Array(await blob.arrayBuffer()),chunk=new Uint8Array(21),dv=new DataView(chunk.buffer);
  dv.setUint32(0,9);chunk.set([112,72,89,115],4);dv.setUint32(8,7874);dv.setUint32(12,7874);chunk[16]=1;
  let c=0xffffffff;for(let i=4;i<17;i++)c=crcTable[(c^chunk[i])&255]^(c>>>8);dv.setUint32(17,(c^0xffffffff)>>>0);
  return new Blob([src.slice(0,33),chunk,src.slice(33)],{type:'image/png'});
};
const SCALES={plan:{text:'3/8" = 1\'-0"',px:75},north:{text:'3/4" = 1\'-0"',px:150},south:{text:'3/4" = 1\'-0"',px:150},east:{text:'3/4" = 1\'-0"',px:150},west:{text:'3/4" = 1\'-0"',px:150}};
const compose=()=>{
  const PW=3400,PH=2200,BLOCK=380,AH=PH-BLOCK;
  const was={cam,state:mode==='inside'?null:read(),pr:renderer.getPixelRatio(),size:viewSize()};
  const sc=SCALES[mode];
  renderer.setPixelRatio(1);renderer.setSize(PW,AH,false);
  let c;
  if(mode==='inside'){c=persp;c.aspect=PW/AH;c.updateProjectionMatrix()}
  else{
    const dir=turns()?was.state.dir:VIEWS[mode].dir,s=fitState(mode,dir,{W:PW,H:AH,w:PW-160,h:AH-160});
    if(s.fov){c=persp;c.clearViewOffset();c.aspect=PW/AH;const d=s.size/(2*Math.tan(THREE.MathUtils.degToRad(s.fov/2)));c.position.copy(s.target).addScaledVector(s.dir,d);c.near=Math.max(0.05,d-25);c.far=d+40}
    else{c=ortho;c.clearViewOffset();c.left=-PW/2;c.right=PW/2;c.top=AH/2;c.bottom=-AH/2;c.zoom=sc?sc.px/FT:AH/s.size;c.position.copy(s.target).addScaledVector(s.dir,30)}
    c.lookAt(s.target);c.updateProjectionMatrix();
  }
  const keepSel=selGroup.children.map(l=>l.material);for(const m of keepSel){m.resolution.set(PW,AH);m.linewidth=6}
  renderer.render(scene,c);
  const out=document.createElement('canvas');out.width=PW;out.height=PH;
  const g=out.getContext('2d');
  const white=css.hex('paper'),ink=css.hex('ink'),mute=css.hex('mute');
  g.fillStyle=white;g.fillRect(0,0,PW,PH);
  g.drawImage(canvas,0,0,PW,AH,0,0,PW,AH);
  const SANS='"Source Sans 3", system-ui, sans-serif';
  const project=p=>{const v=p.clone().project(c);return{x:(v.x+1)/2*PW,y:(1-v.y)/2*AH}};
  const figure=(a,b,text,color,dash)=>{
    const A=project(a),B=project(b);let ang=Math.atan2(B.y-A.y,B.x-A.x);
    if(ang>Math.PI/2+0.01)ang-=Math.PI;if(ang<-Math.PI/2+0.01)ang+=Math.PI;
    g.save();g.translate((A.x+B.x)/2,(A.y+B.y)/2);g.rotate(ang);g.font=`600 34px ${SANS}`;g.textAlign='center';g.textBaseline='bottom';
    const tw=g.measureText(text).width,L=Math.hypot(B.x-A.x,B.y-A.y);
    if(L<tw*0.92&&Math.abs(Math.abs(ang)-Math.PI/2)<0.5){g.rotate(-ang);g.textAlign='left';g.textBaseline='middle';g.lineWidth=10;g.strokeStyle=white;g.strokeText(text,12,0);g.fillStyle=color;g.fillText(text,12,0);g.restore();return}
    g.lineWidth=10;g.strokeStyle=white;g.strokeText(text,0,-8);g.fillStyle=color;g.fillText(text,0,-8);
    if(dash){g.strokeStyle=color;g.lineWidth=3;g.setLineDash(dash);g.beginPath();g.moveTo(-tw/2,-5);g.lineTo(tw/2,-5);g.stroke()}
    g.restore();
  };
  const present=new Set(meshes.filter(m=>shown(m.userData.id)).map(m=>byId[m.userData.id].evidence));
  if(dimsOn&&!hidesDims())for(const d of dims)if(d.views.includes(mode)&&(!state.sel||d.part===state.sel))
    figure(d.a,d.b,d.text+(d.l==='inferred'?' (inferred)':''),d.l==='documented'?ink:css.hex(SHORT[d.l]),d.l==='scaled'?[4,8]:d.l==='inferred'?[18,10]:null);
  for(const m of measure.list)if(m.mode===mode)figure(m.a,m.b,m.text+' (measured on the model)',css.hex('sel'),null);
  for(const t of tags)if(t.views.includes(mode)){const p=project(t.p);g.font=`${t.cls==='room'?700:600} ${t.cls==='room'?54:32}px ${SANS}`;g.textAlign='center';g.textBaseline='middle';g.fillStyle=t.cls==='near'?mute:ink;g.fillText(t.text,p.x,p.y);
    if(t.cls==='num'){g.strokeStyle=ink;g.lineWidth=3;g.beginPath();g.arc(p.x,p.y,36,0,7);g.stroke()}}
  /* title block */
  const top=AH+20,h=BLOCK-60,x0=60,x1=PW-60,c2=1500,c3=2350;
  g.strokeStyle=ink;g.lineWidth=4;g.strokeRect(x0,top,x1-x0,h);
  g.beginPath();g.moveTo(c2,top);g.lineTo(c2,top+h);g.moveTo(c3,top);g.lineTo(c3,top+h);g.stroke();
  const text=(t,x,y,size=32,color=ink,weight=400,max)=>{g.fillStyle=color;g.textAlign='left';g.textBaseline='alphabetic';g.font=`${weight} ${size}px ${SANS}`;g.fillText(t,x,y,max)};
  const d=new Date(),today=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  text('Col. Jacob Ford Jr. House (1774), parlor',x0+36,top+62,48,ink,700,c2-x0-70);
  text('Morristown, New Jersey · from HABS NJ-32, measured January 1935',x0+36,top+112,30,mute,400,c2-x0-70);
  text($('vname').textContent,x0+36,top+178,42,ink,600,c2-x0-70);
  text('Research model by Sepehr Vaez Afshar. Not a survey drawing; readings not independently checked.',x0+36,top+238,28,mute,400,c2-x0-70);
  const s=sheetOn&&sheets[mode],onWall=sheetOn&&mode==='north';
  text(s?`Red: HABS NJ-32, sheet ${s.n} of 26, ${s.by}, del., 1935. Library of Congress.`:onWall?'On the wall: HABS NJ-32, sheet 7 of 26, Henry W. Vreeland, del., 1935. Library of Congress.':`asrecorded.sepafshar.com · saved ${today}`,x0+36,top+284,28,s?css.hex('sel'):mute,400,c2-x0-70);
  if(sc){
    text(`Scale ${sc.text} on a 17 x 11 in sheet`,c2+36,top+60,34,ink,600,c3-c2-60);
    const unit=units==='m'?1:FT,n=units==='m'?1:4,px=n*unit*c.zoom,x=c2+36,y=top+96;
    g.lineWidth=3;for(let i=0;i<4;i++){g.fillStyle=i%2?white:ink;g.fillRect(x+i*px/4,y,px/4,18);g.strokeRect(x+i*px/4,y,px/4,18)}
    text('0',x,y+56,28);text(`${n} ${units==='m'?'m':'ft'}`,x+px-20,y+56,28);
  }else text('Not to scale',c2+36,top+60,34,ink,600);
  if(!isElev()){
    const t=$('needle').getAttribute('transform'),deg=t?Number(t.slice(7).split(' ')[0]):0,x=c2+90,y=top+240;
    g.save();g.translate(x,y);g.rotate(deg*Math.PI/180);g.fillStyle=ink;g.beginPath();g.moveTo(0,-50);g.lineTo(15,18);g.lineTo(0,7);g.lineTo(-15,18);g.closePath();g.fill();g.restore();
    text('North, as drawn on sheet 5',x+55,y+8,28,mute);
  }
  Object.entries(LEV).filter(([k])=>present.has(k)).forEach(([k,l],i)=>{
    const x=c3+36,y=top+60+i*72;
    g.fillStyle=k==='documented'?css.hex('face'):css.hex(SHORT[k]+'-face');g.fillRect(x,y-30,56,40);
    g.strokeStyle=k==='documented'?ink:css.hex(SHORT[k]);g.lineWidth=4;g.setLineDash(k==='inferred'?[14,8]:k==='scaled'?[6,6]:[]);g.strokeRect(x,y-30,56,40);g.setLineDash([]);
    text(l.n,x+80,y,32,ink,400,x1-x-100);
  });
  /* put the screen back */
  renderer.setPixelRatio(was.pr);renderer.setSize(was.size.w,was.size.h,false);
  for(const m of keepSel){m.resolution.set(was.size.w,was.size.h);m.linewidth=2.6}
  if(mode==='inside')applyInside();else{setOffset();apply(was.state)}
  return out;
};
$('bSave').addEventListener('click',()=>compose().toBlob(async blob=>{
  const a=document.createElement('a');a.href=URL.createObjectURL(await withDpi(blob));a.download=`ford-parlor-${mode}.png`;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}));

/* ---------- events from the page ---------- */
addEventListener('parlor:change',()=>{paint();stepWalls(false)});
const cutAway=id=>{const b=partBox[id];if(!cut.on||!b)return false;
  for(let i=0;i<8;i++)if(cutPlane.distanceToPoint(V3(i&1?b.max.x:b.min.x,i&2?b.max.y:b.min.y,i&4?b.max.z:b.min.z))>0.001)return false;
  return true};
/* where to stand so a part on one wall is not behind a cut-down one */
const LOOK={south:V(0.55,0.72,-0.8),north:V(0.5,0.62,0.85),west:V(0.85,0.7,0.45),east:V(-0.85,0.7,0.45)};
const SIDE_OF_PART={wall_south:'south',wall_north:'north',wall_west:'west',wall_east:'east',fireplace:'north',surround:'north',mantel:'north',chimneyback:'north',doortrim:'east'};
addEventListener('parlor:focus',ev=>{
  const id=ev.detail;
  if(!id||!meshes.length)return;
  if(mode==='inside')return;
  if(!turns()){
    const overheadPart=mode==='plan'&&(id==='ceiling'||id==='cornice'||id==='mantel');
    /* the back of the chimney is hidden in every elevation, and plain in plan */
    if(id==='chimneyback'){if(mode!=='plan')setView('plan',700,true);return}
    if(overheadPart||(isElev()&&cutAway(id)))setView(SIDE_OF_PART[id]||'room',700,true);
    if(!turns())return;
  }else if(cutAway(id)){panel.section=false;cut.on=false;applyCut();syncTools();options()}
  const s=SIDE_OF_PART[id];
  if(id==='chimneyback'){frame(V3(0.5,0.8,-0.85).normalize(),800);return}
  if(s&&N[s].dot(read().dir)>0.2)frame(LOOK[s],800);
});
addEventListener('prefs',()=>{readColors();paint()});

/* ---------- walls in front of the eye are cut down to 2'-10" ---------- */
let eyeDir=V3();
function stepWalls(instant){
  if(!meshes.length)return;
  if(mode!=='inside')eyeDir.copy(tween?tween.b.dir:cam.position).sub(tween?V3():ctl.target).normalize();
  for(const name of SIDES){
    const s=side[name],d=N[name].dot(eyeDir);
    const keep=state.sel&&SIDE_OF_PART[state.sel]===name;
    s.low=turns()&&!keep&&eyeDir.y<0.97&&(s.low?d>0.14:d>0.26);
  }
  if(instant||window.calm())moveWalls(1);
  draw();
}
function moveWalls(k){
  let moved=false;
  for(const name of SIDES){
    const s=side[name],to=s.low?LOW:H+0.05;
    if(s.h===to)continue;
    s.h+=(to-s.h)*k;if(Math.abs(s.h-to)<0.01)s.h=to;
    if(s.h>H)s.plane.constant=1000;else s.plane.constant=s.h;
    moved=true;
  }
  if(moved)buildCaps();
  return moved;
}

/* ---------- load ---------- */
let born=null;
$('brand').addEventListener('click',ev=>{   /* on this page the house icon redraws the room instead of reloading */
  ev.preventDefault();clear(false);scrollTo({top:0});if(panel.measure)act.measure();setView('room');born=performance.now();draw();
});
const bytes=Uint8Array.from(atob(window.GLB_B64),c=>c.charCodeAt(0));
const shadeFor=n=>Math.abs(n.y)>0.7?1:Math.abs(n.z)>Math.abs(n.x)?0.9:0.8;
new GLTFLoader().parse(bytes.buffer,'',gltf=>{
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o=>{if(o.isMesh){
    o.geometry=o.geometry.index?o.geometry.toNonIndexed():o.geometry;o.geometry.computeVertexNormals();
    const name=o.name||o.parent.name,id=map(name);if(!byId[id])return;
    const pos=o.geometry.attributes.position,nor=o.geometry.attributes.normal,tris=[],seen=new Map(),shade=[];
    for(let i=0;i<pos.count;i++){
      const v=V3().fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld);tris.push(v);seen.set(v.toArray().map(n=>n.toFixed(4)).join(),v);
      const k=shadeFor(V3().fromBufferAttribute(nor,i));shade.push(k,k,k);
    }
    o.geometry.setAttribute('color',new THREE.Float32BufferAttribute(shade,3));
    const s=sideOf(name);
    o.userData={name,id,side:s,tris,verts:[...seen.values()]};
    o.material=new THREE.MeshBasicMaterial({vertexColors:true,clippingPlanes:planesFor(s),polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,
      transparent:id==='ceiling',opacity:id==='ceiling'?0.28:1,depthWrite:id!=='ceiling',side:id==='ceiling'?THREE.DoubleSide:THREE.FrontSide});
    meshes.push(o);
  }});
  scene.add(gltf.scene);readColors();buildOutlines();writeDims();$('load').hidden=true;
  /* Only drawings that face into the room. The viewer cuts the near walls down and shows the far walls from inside,
     so an outside face (sheets 1, 2 and the hall side of sheet 8) would only ever show as a strip. AR shows those whole. */
  loadDrawings().then(all=>{
    const layers=all.filter(L=>Math.sign(L.normal.reduce((a,b)=>a+b))*(L.depth[0]+L.depth[1])<0);
    // the model may still be growing (scale.y below 1); the drawings are placed for its final size
    const fullSize=m=>{const s=m.scale.y;m.scale.y=1;m.updateMatrixWorld(true);const M=m.matrixWorld.clone();m.scale.y=s;m.updateMatrixWorld(true);return M};
    drawn=addDrawings(gltf.scene,layers,{toModel:fullSize,clipFor:m=>m.material.clippingPlanes,ink:'#'+css.ink.getHexString()});
    for(const L of layers){
      const el=document.createElement('span');el.className='dwg-tag';el.textContent=labelText(L);el.hidden=true;labels.appendChild(el);
      drawLabels.push({el,p:labelPoint(L),n:V3(...L.normal),side:'north'});
    }
    showSheets();
  }).catch(e=>console.warn('drawings',e));
  setControls();syncTools();titles();frame(AXON,0);stepWalls(true);paint();
  window.fordLoader.finish();
  window.fordLoader.closed.then(()=>{
    born=window.calm()?null:performance.now();draw();
    const wanted=new URLSearchParams(location.search).get('part');
    if(wanted&&byId[wanted])select(wanted);
  });
},()=>fail('I couldn\'t load the model.'));

let lastW=0,lastH=0;
const sizeView=()=>{
  const{w,h}=viewSize();if(!w||!h||(w===lastW&&h===lastH))return;
  lastW=w;lastH=h;
  renderer.setSize(w,h,false);
  for(const l of selGroup.children)l.material.resolution.set(w,h);
  if(mode==='inside')applyInside();else refit();
  draw();
};
new ResizeObserver(sizeView).observe(view);
new MutationObserver(()=>{if(meshes.length){readColors();paint()}}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-contrast','data-text']});
document.fonts?.ready.then(()=>{for(const d of dims)d.w=0;draw()});

/* ---------- frame loop: draws only when something changed ---------- */
const ease=k=>k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
const label=(item,w,h,show)=>{
  const el=item.el;
  if(!show){el.hidden=true;return}
  const A=toScreen(item.a),B=toScreen(item.b),L=Math.hypot(B.x-A.x,B.y-A.y);
  el.hidden=false;
  if(!item.w)item.w=el.offsetWidth;
  let ang=Math.atan2(B.y-A.y,B.x-A.x)*180/Math.PI;
  if(ang>90.5)ang-=180;if(ang<-89.5)ang+=180;
  const x=(A.x+B.x)/2,y=(A.y+B.y)/2,fits=L>=item.w*0.92;
  /* along the line if it fits; level beside a short upright line; otherwise wait until you zoom in */
  const beside=!fits&&Math.abs(Math.abs(ang)-90)<30&&(L>=14||item.part===state.sel);
  const squeeze=!fits&&!beside&&(L>=item.w*0.6||item.part===state.sel);
  if(!(fits||beside||squeeze)||x<10||y<10||x>w-10||y>h-10||A.z>1){el.hidden=true;if(item.part!==undefined)item.line.visible=false;return}
  el.style.transform=beside?`translate(${x+5}px,${y}px) translate(0,-50%)`:`translate(${x}px,${y}px) rotate(${ang}deg) translate(-50%,-100%)`;
};
let before=performance.now();
const tick=now=>{
  const dt=Math.min(100,Math.max(0,now-before));before=now;
  if(tween){
    const k=THREE.MathUtils.clamp((now-tween.start)/tween.ms,0,1),s=ease(k),{a,b}=tween;
    if(k>=1){tween=null;apply(b);limits(true);ctl.update()}
    else{
      const q=new THREE.Quaternion().setFromUnitVectors(a.dir,b.dir);
      apply({dir:a.dir.clone().applyQuaternion(new THREE.Quaternion().slerp(q,s)),target:a.target.clone().lerp(b.target,s),
        size:THREE.MathUtils.lerp(a.size,b.size,s),fov:THREE.MathUtils.lerp(a.fov||2.5,b.fov||2.5,s)});
    }
    dirty=true;
  }
  if(!meshes.length)return;
  const walls=moveWalls(1-Math.exp(-dt/110));
  const growing=born!==null;
  if(!dirty&&!walls&&!growing)return;
  dirty=false;
  if(turns()&&!tween)stepWalls(false);
  let grow=1;
  if(growing){const k=THREE.MathUtils.clamp((now-born)/900,0,1);grow=Math.max(0.001,1-Math.pow(1-k,3));if(k>=1)born=null;dirty=true}
  for(const m of meshes){m.visible=shown(m.userData.id);m.scale.y=grow}
  for(const o of outlines){o.visible=shown(o.userData.id)&&!(o.userData.id==='ceiling'&&mode!=='inside'&&state.sel!=='ceiling'&&!state.ceil);o.scale.y=grow}
  for(const c of capGroup.children)c.visible=shown(c.userData.id)&&!growing;
  selGroup.visible=!growing;
  const{w,h}=viewSize(),overlay=hidesDims();
  cam.updateMatrixWorld();
  for(const d of dims){
    const show=!growing&&dimsOn&&!overlay&&!(turns()&&cut.on)&&d.views.includes(mode)&&(!state.sel||d.part===state.sel);
    d.line.visible=show;
    label(d,w,h,show);d.el.classList.toggle('sel',d.part===state.sel);
  }
  for(const m of measure.list){m.line.visible=m.mode===mode;label(m,w,h,m.mode===mode)}
  for(const t of tags){
    const show=t.views.includes(mode)&&!growing&&!overlay;t.el.hidden=!show;
    if(show){const p=toScreen(t.p);t.el.style.transform=`translate(${p.x}px,${p.y}px) translate(-50%,-50%)`}
  }
  const camDir=cam.getWorldDirection(V3());
  for(const l of drawLabels){
    const show=sheetOn&&!growing&&mode!=='plan'&&camDir.dot(l.n)<-0.25&&visibleAt(l.p,l.side);
    l.el.hidden=!show;if(show){const p=toScreen(l.p);l.el.style.transform=`translate(${p.x}px,${p.y}px) translate(0,-100%)`}
  }
  placeCard();
  if(measure.first){const p=toScreen(measure.first.p);pin.hidden=false;pin.style.transform=`translate(${p.x}px,${p.y}px)`}else pin.hidden=true;
  renderer.render(scene,cam);
  readouts();
};
const loop=now=>{requestAnimationFrame(loop);tick(now)};
requestAnimationFrame(loop);

/* ---------- tap a part: the drawing crop its value came from, beside it ---------- */
const card={el:document.createElement('div'),id:null,p:null};
card.el.className='evcard glass';card.el.hidden=true;card.el.setAttribute('role','dialog');card.el.setAttribute('aria-label','Where this value comes from');
view.appendChild(card.el);
function openCard(id,point){
  card.id=id;card.p=point.clone();
  card.el.innerHTML=cardHTML(id);
  card.el.querySelector('.evx').addEventListener('click',()=>clear(false));
  card.el.hidden=false;card.w=0;draw();
}
function placeCard(){
  if(card.id&&state.sel!==card.id){card.id=null;card.el.hidden=true}
  if(!card.id)return;
  const{w,h}=viewSize(),p=toScreen(card.p),[x,y]=cardSpot(card.el,p,w,h);
  card.el.style.transform=`translate(${x}px,${y}px)`;
  card.el.style.setProperty('--ax',`${p.x-x}px`);card.el.style.setProperty('--ay',`${p.y-y}px`);
}
