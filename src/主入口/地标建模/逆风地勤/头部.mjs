import { Batch, mix, TAU, oval } from './放样.mjs';
import { SPEC, SHAPES, SURFACE as M } from './规格.mjs';

const { sin, cos, exp, sqrt } = Math;
const skin = 0xaab574;
const profile = [
  [112, 8, 11, 0], [132, 81, 75, 0], [161, 108, 102, 0], [188, 119, 114, 2],
  [208, 123, 119, 4], [224, 125, 120, 5], [238, 125, 121, 5], [249, 125, 122, 5],
  [259, 125, 122, 5], [268, 125, 122, 6], [277, 125, 123, 7], [284, 125, 123, 8],
  [290, 125, 123, 9], [297, 125, 123, 10], [305, 124.5, 122.5, 11], [315, 124, 122, 12],
  [327, 123, 121, 13], [340, 117, 117, 14], [352, 110, 111, 16], [363, 98, 101, 19],
  [372, 83, 85, 22], [378, 58, 66, 25], [382, 30, 38, 28], [383, 6, 7, 30],
];
function shapeAt(y) {
  let i = 1;
  while (i + 1 < profile.length && profile[i][0] < y) i++;
  const a = profile[i - 1], b = profile[i];
  const h = (y - a[0]) / (b[0] - a[0]);
  return [mix(a[1], b[1], h), mix(a[2], b[2], h), mix(a[3], b[3], h)];
}

// 同一条闭合唇线上的横向张力、上下唇、嘴角和下巴分别控制，保留真实口腔深度。
const expressions = {
  // 中心 X、半宽、上唇、嘴角、下唇、歪斜、下颌、笑肌、挤压、齿位、舌位
  smile:  [15, 52, 317, 311, 362,  3,  0, 1,   0, 324, 352],
  sleep:  [14, 32, 325, 335, 332, -2, -5, 0,   0, 332, 354],
  notice: [19, 14, 321, 337, 351, -2,  2, .1,  0, 303, 356],
  pout:   [16, 9, 333, 331, 335,  0, -4, 0,   0, 303, 354],
  press:  [ 6, 43, 318, 312, 359,  6,  0, .9,  1, 325, 348],
  slip:   [12, 49, 303, 353, 365, -1, 15, 0,   0, 310, 354],
};

function surface(x, y, pose, back = false) {
  const [rx, rz, cz] = shapeAt(y);
  const z = rz * Math.max(0, 1 - Math.abs(x / rx) ** 2.35) ** (1 / 2.35);
  const [,,,,,,jaw,grin,press] = pose;
  const shift = jaw * Math.max(0, (y-315)/68)**2;
  if (back) return [x, y+shift, cz-z];
  let contour = 0;
  for (const e of SPEC.eyes) {
    const d = Math.hypot(x - e.x, y - e.y) / e.r;
    contour -= 19 * exp(-1.35 * d*d);
    contour += 4.3 * exp(-(((d - 1.06) * 5) ** 2));
  }
  // 两侧颧骨、鼻梁与唇弓从同一张曲面抬起。
  contour += 13 * exp(-(((Math.abs(x - 5) - 63) / 35) ** 2) - ((y - 308) / 26) ** 2);
  contour += (4+10*grin) * exp(-(((x+34)/40)**2) - ((y-292)/14)**2);
  contour -= grin * 4.3 * exp(-(((x+42)/10)**2) - ((y-316)/14)**2);
  const pad = press * exp(-(((x-74)/39)**2) - ((y-316)/31)**2);
  contour += 46*pad;
  contour += 3.7*exp(-(((x-15)/49)**2) - ((y-332)/30)**2);
  contour += 10 * exp(-(((x-6)/62)**2) - ((y-366)/20)**2);
  contour += 6 * exp(-(((x - 23) / 16) ** 2) - ((y - 273) / 24) ** 2);
  const depth = cz+z+contour*Math.min(1,z/30);
  return [x-6*pad, y+shift-7*pad, mix(depth,Math.min(157,depth),press)];
}

function buildFace(g, name = 'smile') {
  const pose = expressions[name];
  const [cx, width, topY, cornerY, bottomY, slope, jaw, grin, press, toothY, tongueY] = pose;
  g.mark('脸部');
  const seg = 56, a = 21, b = 35, top = 12, bottom = 20;
  const ids = profile.map(([y, rx], k) => Array.from({ length: seg }, (_, i) => {
    const t = (i / seg - 0.5) * TAU;
    const x = rx * oval(sin(t), 2 / 2.35);
    if (k > top && k < bottom && i > a && i < b) return -1;
    return g.vertex(surface(x, y, pose, cos(t) < 0), skin, M.cheek);
  }));
  for (let k = 1; k < ids.length; k++) {
    g.join(ids[k - 1], ids[k], true, false, i => k > top && k <= bottom && i >= a && i < b);
  }
  for (const k of [0, ids.length - 1]) {
    const id = g.vertex([0, profile[k][0], profile[k][3]], skin, M.cheek);
    for (let i = 0; i < seg; i++) g.face(ids[k][i], ids[k][(i + 1) % seg], id, !k);
  }

  // 真开孔。将面颊矩形边界与连续的口沿配对，凹入口腔，齿舌与唇线有独立深度。
  const boundary = [], border = [], rim = [];
  const edge = (n, getId, from, to, row, step) => {
    for (let i = 0; i < n; i++) {
      boundary.push(getId(i));
      border.push(profile[row+step*i][0]);
      const angle = mix(from,to,i/n)*Math.PI/180;
      const u = oval(cos(angle),name==='slip' ? .77 : .88);
      const v = sin(angle);
      const chin = name === 'slip' ? 1.12 : 1;
      // 嘟嘴和犯困时仍留一条缝，避免两侧唇缘共面闪烁。
      const h = name==='pout' || name==='sleep' || grin>.5 ? Math.abs(v) : 1;
      const y = cornerY + slope*u + (v<0 ? (cornerY-topY)*v*h : (bottomY-cornerY)*v*chin);
      rim.push([cx+u*width, y]);
    }
  };
  edge(b-a, i => ids[top][a+i], -154,-26,top,0);
  edge(bottom-top, i => ids[top+i][b], -26,32,top,1);
  edge(b-a, i => ids[bottom][b-i], 32,148,bottom,0);
  edge(bottom-top, i => ids[bottom-i][a], 148,206,bottom,-1);
  // 口角处的上下唇尖留出圆角，避免笑起来时两层唇面相叠。
  let last = boundary;
  const join = (points, color, kind) => {
    const next = points.map(p => g.vertex(p, color, kind));
    g.join(last, next);
    last = next;
  };
  for (const f of [0.29, 0.52, 0.72, 0.90, 1]) {
    const pts = rim.map(([x,y], i) => {
      const j = boundary[i] * 3;
      const p = surface(mix(g.pos[j], x, f), mix(border[i], y, f), pose);
      p[2] += (5.1 + (name==='pout' ? 10 : 0)) * exp(-(((f - 0.86) * 6) ** 2));
      return p;
    });
    join(pts, skin, M.cheek);
  }
  for (const [scale, depth, color] of [[0.965, -2, 0x917544],[0.95,-7,0x835952],[0.92,-20,0x773f38],[0.8,-38,0x682e31],[0.47,-49,0x5f2927]]) {
    join(rim.map(([x,y]) => {
      const [a,b] = surface(mix(cx,x,scale),mix((topY+bottomY)*.5,y,scale),pose);
      return [a,b,surface(x,y,pose)[2]+depth];
    }),color,M.resin);
  }
  const center = g.vertex([cx,(topY+bottomY)*.5,68], 0x512629);
  for (let i = 0; i < last.length; i++) g.face(last[i], last[(i+1)%last.length], center);

  g.mark('牙齿与舌头');
  const muted = name==='notice' || name==='pout';
  const toothZ = muted ? 108 : name==='sleep' ? 122 : 130;
  g.ball([0,0,0], [12.5,13.7,6], 0xffdfa7, M.enamel, 14, 8, 0.35,
    (x,y,z) => [x+4-y*.10-6*press, y+toothY+x*.045-.84*exp(-(((x+7)/1.9)**2))*Math.max(0,y/11), toothZ+z-.18*y]);
  g.ball([0,0,0], [9.5,12,6], 0xf5d7a7, M.enamel, 14, 8, 0.38,
    (x,y,z) => [x+37+y*.13-11*press, y+toothY+5-2.8*exp(-((x/2.1)**2))*Math.max(0,y/11),
      toothZ-4+z-.14*y-(name==='sleep'?12:0)]);
  // 闭口时舌尖缩回，避免下颌抬高后穿过下巴。
  const tucked = muted || name==='sleep';
  g.ball([0,0,0], [34,17,18], 0xa65c54, M.tongue, 18, 9, 0.94,
    (x,y,z) => [x+9, tongueY+y*.90+.08*x+(tucked?-7:jaw>5?4:5)+1.7*exp(-((x/4)**2)),
      z+(tucked?83:jaw>5?104:97)]);
}

function buildEyes(g) {
  g.mark('眼球与眼皮');
  for (const [i, e] of SPEC.eyes.entries()) {
    const { x,y,z,r } = e;
    g.ball([x,y,z],[r,r,r],0xffefd3,M.eye,24,15);
    // 以眼球横轴为铰链，弧面末端回卷形成有厚度的睑缘。角度在顶点阶段逐眼求值。
    const cap = ([angle, delta], u) => {
      const t = (u-.5)*2.96, a = angle+.105*sin(t)*(i?1:-1);
      const rad = r + delta;
      return [x+sin(t)*rad, y-cos(t)*cos(a)*rad, z+cos(t)*sin(a)*rad];
    };
    const arc = [[-1.2,1],[-.53,1.7],[.1,2],[.54,2.3],[.88,2.6],[1.21,3.4],[1.46,3.7],[1.55,2.1]];
    g.loft(arc,20,0xabb578,M.lid,cap,{closed:false});
    g.loft([[1.55,2.1],[1.585,1.5],[1.615,.16]],20,0x56442d,M.lash,cap,{closed:false});
    const lower = [[-.62,1],[.07,1.6],[.79,2.4],[1.28,3],[1.5,3.1],[1.55,1.9]];
    g.loft(lower,18,0xa3ab6b,M.lower,(row,u)=>{
      const p = cap(row,u);
      p[1]=2*y-p[1];
      return p;
    },{closed:false,reverse:true});
  }
  g.mark('鼻头');
  g.ball([26,283,142],[19.3,14.8,16],0xd2a474,M.nose,24,14,0.94,(x,y,z) => {
    const indent = exp(-(((Math.abs(x)-7.6)/4.6)**2) - ((y-6)/3.9)**2);
    return [26+x,283+y+x*0.07,142+z-6.5*indent];
  });
  for (const s of [-1,1]) {
    g.ball([26+s*7.6,289+s*0.5,150.3],[3.5,3.2,1.8],0x3d301a,M.resin,10,6);
  }
}

// 头盔、防噪耳罩、麦克风。沿帽口延长前檐，后缘延续相同的扣边。
function buildHat(g) {
  g.mark('帽壳');
  // 正面帽檐向上收，耳后下压。凸筋也用相同的弧度，避免换角度后脱离帽壳。
  const bend = (h,k) => (h-60)/120*(28-34*k*k);
  const helmet = ([r,h,brim=0], u) => {
    const t=TAU*u, k=Math.max(0,cos(t));
    return [r*sin(t), h + (r ? bend(h,k) : 0), -8+r*cos(t)+brim*k**3];
  };
  g.loft([[0,60],[32,61],[57,67],[83,79],[105,96],[121,117],[132,140],[137,161],[139,179],[137,187],[130,185],[113,168],[0,169]],
    36,0xffa508,M.shell,helmet);
  g.loft([[128,170],[141,164,20],[146,164,38],[147,167,41],[147.4,175,42],[146,181,41],[143,185,39],[131,187,20],[123,183]],
    44,0xffb125,M.shell,helmet);
  // 三道纵向凸筋沿帽顶弧线，一直连接至帽檐。
  for (const d of [-1,0,1]) {
    const section = d ? [[0,75],[29,75],[57,82],[77,93],[92,106],[107,124],[118,145],[123,163],[124,180]]
      : [[0,66],[32,61],[57,67],[83,79],[105,96],[121,117],[132,140],[137,161],[139,178]];
    const side = (sign) => section.map(([z,h])=>{
      const x=d*(53+z*.057), k=sign>0 && z ? z/Math.hypot(x,z) : 0;
      return [x,h+bend(h,k),-8+sign*z,d?7.5:18,7];
    });
    g.sweep([...side(-1).slice(1).reverse(),...side(1)],10,0xffae10,M.shell,{axis:[1,0,0],power:0.54});
  }
  g.mark('耳罩');
  const arch = Array.from({length:27},(_,i)=>{
    const a = (i/26-0.5)*3.5;
    return [141*sin(a),201-143*cos(a),-7,24,7.6];
  });
  g.sweep(arch,8,0x433e40,M.leather,{axis:[0,0,1],power:0.49});
  for (const s of [-1,1]) {
    const c = x => [s*x,266,-7];
    const drum = (rows,color,type,cap=false) => g.sweep(rows.map(([x,r])=>[...c(x),r,r*.95]),24,color,type,{axis:[0,1,0],cap});
    drum([[112,52],[118,71],[130,81],[144,79],[148,70]],0x39363a,M.leather,true);
    drum([[141,69],[146,78],[154,80],[174,78],[181,73],[187,68],[191,55],[193,39]],0x524e4e,M.foam);
    drum([[179,75.8],[184,72],[188,68],[190.4,60]],0xffbd35,M.shell);
    drum([[190.5,59],[193,55],[194,52],[194.5,30]],0x464248,M.leather,true);
    g.ball([s*143,192,-6],[15,27,28],0x514b47,M.foam,12,8,0.48);
    g.ball([s*148,198,18],[6,6,5],0x8d8a82,M.metal,8,5);
  }
  g.mark('麦克风');
  g.ball([153,305,57],[13,14,14],0x353135,M.leather,14,8);
  g.ball([154,306,66],[9,10,10],0x696367,M.metal,12,7);
  g.tube([[154,305,69,5],[155,327,93,5],[143,351,117,4.7],[120,369,141,4.4],[85,374,157,4.3]],
    18,9,0x766f6c,M.metal);
  g.ball([74,374,160],[21,14,14],0x38353b,M.foam,16,10,0.8);
}

function buildHair(g) {
  g.mark('发束');
  const tones=[0x312a29,0x443432,0x352b2c,0x423533];
  g.ball([0,245,-57],[129,111,77],0x392f2c,M.hair,24,13,0.88);
  // 发梢形状和方向逐束变化，后脑也有完整轮廓。
  for(let i=0;i<15;i++){
    const angle=1.39+i*0.242;
    const curve=11*sin(i*2.4);
    const len=332+14*cos(i*2.2)-30*Math.abs(sin(angle))**4;
    const strand = (y,r,w,d,bias) => [r*sin(angle)+bias*cos(angle),y,-9+r*cos(angle),w,d];
    g.sweep([strand(189,115,12,8,0),strand(225,129,24,12,0),strand(264,131,23,13,curve),
      strand(len-16,125,13,10,curve*1.2),strand(len,117,1.2,2,curve*1.6)],7,tones[i%4],M.hair,
    {axis:[cos(angle),0,-sin(angle)],power:0.8});
  }
  const bangs = [
    [[-80,180,76],[-99,212,95],[-129,237,73]],
    [[-63,174,79],[-85,199,110],[-115,217,75]],
    [[-19,171,98],[-36,198,129],[-57,220,122]],
    [[9,169,98],[26,193,129],[48,202,114]],
    [[45,170,86],[69,198,118],[85,229,108]],
    [[76,177,75],[106,212,89],[116,245,66]],
  ];
  bangs.forEach(([a,b,c],i) => {
    g.tube([[...a,12,7],[...b,10,8],[...c,0.61,0.58]],6,7,tones[i%4],M.hair,{power:.8});
  });
}

export function head() {
  const g = new Batch();
  buildFace(g);
  buildEyes(g);
  buildHair(g);
  buildHat(g);
  const mesh = g.finish();
  // 只重建面部前缀。头盔、麦克风和发束不参与表情，也不重复烘焙。
  for (const key of SHAPES) {
    const variant = new Batch();
    buildFace(variant,key);
    const target = variant.finish();
    if (target.index.length !== g.offsets['眼球与眼皮']*3 || !target.index.every((v,i)=>v===mesh.index[i])) {
      throw Error('表情拓扑与基准不一致');
    }
    const position = new Int16Array(mesh.positions.length);
    const normal = new Int8Array(position.length);
    for (let i=0;i<target.positions.length;i++) {
      position[i] = Math.round((target.positions[i]-mesh.positions[i])*256);
      normal[i] = Math.round((target.normals[i]-mesh.normals[i])*63.5/32767);
    }
    mesh[key+'Delta'] = position;
    mesh[key+'Normal'] = normal;
  }
  return mesh;
}
