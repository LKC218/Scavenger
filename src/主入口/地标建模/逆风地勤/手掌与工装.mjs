import { Batch, TAU, oval } from './放样.mjs';
import { SPEC, SURFACE as M } from './规格.mjs';

const green = 0xb5be88;
const vest = 0xf67b26;
const blue = 0x435067;
const { sin, cos } = Math;


function tunic(g) {
  g.mark('衬衫');
  // 门襟在喉结下方自然合拢，转到背后仍是完整的立领。
  const collar = ([x,y,z]) => {
    const v = z>0 ? Math.max(0,1-Math.abs(x)/32) * Math.min(1,z/26) : 0;
    return [x,y+v*Math.max(0,446-y)*.79,z];
  };
  g.sweep([[0,393,4,31,29],[0,404,2,48,38],[0,422,0,79,50],[0,454,2,88,55],
    [0,498,0,87,59],[0,545,0,84,61],[0,596,0,97,67],[0,623,0,99,67],[0,627,0,94,61]],
    24,blue,M.textile,{power:0.8,warp:collar});
  g.sweep([[0,345,12,33],[0,370,9,31],[0,396,7,30],[0,421,11,33],[0,441,12,34]],18,green,M.skin);
  g.sweep([[0,385,5,30],[0,388,5,36],[0,402,5,38],[0,418,5,42]],24,0x405167,M.textile,
    {warp:collar,cap:false});
  // 双翻领采用有厚度的渐消截面。上缘在颈后相接，领尖压过门襟。
  for (const s of [-1,1]) {
    g.sweep([[s*27,393,24,7,3],[s*27,408,41,15,4],[s*23,430,55,15,4],[s*30,450,58,2,2]],
      8,0x525e73,M.textile,{power:0.47});
  }
  g.sweep([[0,425,51,8,3],[0,458,57,8,3],[0,518,60,8,3],[0,610,67,8,3]],8,0x485c75,M.textile);
  for(const [y,z] of [[463,61],[504,64],[545,67],[589,70]]) {
    g.ball([0,y,z],[5,5,2.6],0x353339,M.foam,9,5);
    g.ball([0,y,z+1.7],[3.8,3.8,1.6],0x827362,M.metal,8,4);
  }
  g.mark('反光背心');
  const rows = [
    [399,45,38,0.65],[405,60,47,0.65],[423,83,55,0.56],[453,92,62,0.43],
    [493,94,65,0.31],[542,94,68,0.2],[550,95,69,0.18],
    [586,102,73,0.15],[616,107,74,0.13],[626,106,74,0.13],[630,101,70,0.13],
    [625,88,55,0.13],
  ];
  const at = ([y,rx,rz,opening],u,offset=0)=>{
    const t = opening + (TAU - 2*opening)*u;
    return [(rx+offset)*oval(sin(t),0.78),y,(rz+offset)*oval(cos(t),0.78)];
  };
  g.loft(rows,28,vest,M.vest,(r,u)=>at(r,u),{closed:false});
  g.loft([[464,93,63,.398],[492,94,65,.31]],28,0xe6cba7,M.textile,(r,u)=>at(r,u,1.45),{closed:false});
  g.loft([[551,95,69,0.18],[584,102,73,0.15]],28,0xfce6be,M.textile,(r,u)=>at(r,u,1.2),{closed:false});
  for (const u of [0,1]) {
    g.sweep(rows.map(r=>[...at(r,u),2.7]),6,0xd75e18,M.textile);
  }
  g.ball([55,525,60],[19,18,4],0xe86c1f,M.textile,10,6,0.36);
  g.ball([55,511,64],[19,4,3],0xff963a,M.textile,10,5,0.44);
}

export function shoulders() {
  const g = new Batch();
  tunic(g);
  g.mark('袖口');
  for(const s of [-1,1]) {
    const right = s < 0;
    const section = (x,y,z,r)=>[s*x,y,right?z:z*0.2,r];
    g.sweep([section(54,448,0,26),section(80,450,2,39),section(100,462,16,39),
      section(120,482,33,35),section(138,500,44,31)],15,blue,M.textile);
    g.sweep([section(117,483,33,36),section(121,487,36,37),section(136,500,44,35),
      section(139,503,45,31)],15,0x728199,M.textile);
  }
  g.tube([[122,489,8,25],[145,537,13,26],[154,580,24,22],[156,616,29,21]],7,12,green,M.skin);
  g.mark('右臂');
  const [x,y,z] = SPEC.palm;
  const start = g.pos.length/3;
  g.tube([[-118,484,36,25],[-148,523,66,28],[-176,545,96,30],[-202,540,142,32],
    [-229,501,172,30],[x,454,z-4,24],[x,y+66,z,24]],16,15,green,M.forearm);
  // 前臂的红通道存放沿臂轴的权重，整圈共用，弯曲时腕带不会剪断手腕。
  const rings = 16;
  for(let i=start;i<g.pos.length/3;i++) {
    const j=i-start;
    const ring = j<=15 ? 0 : Math.min(rings,Math.floor((j-1)/15));
    g.channels[4*i] = Math.round(255*ring/rings);
  }
  return g;
}
