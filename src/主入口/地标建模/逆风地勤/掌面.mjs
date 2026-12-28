import { Batch } from './放样.mjs';
import { SPEC, SURFACE as M } from './规格.mjs';

// 正向看掌心时拇指在画面右边。指根和大小鱼际共用一个连续的隐式曲面。
const union = (a,b,k) => Math.min(a,b) - Math.max(0,k-Math.abs(a-b))**2/(4*k);
const digits = SPEC.fingers.map(([x,y,tx,ty,r],i) => {
  const dx=tx-x, dy=ty-y, dz=i===4?5:15;
  return {x,y,tx,ty,r,dx,dy,dz,inv:1/(dx*dx+dy*dy+dz*dz)};
});
function field(x,y,z) {
  const palm = (Math.sqrt((x/70)**2+((y+5)/63)**2+((z+2)/28)**2)-1)*32;
  const wrist = Math.max(y-82,Math.sqrt(x*x+1.43*z*z)-27,28-y);
  let d=union(palm,wrist,13);
  const thenar=Math.sqrt(((x-31)/1.19)**2+((y-14)/1.33)**2+((z-11)*1.32)**2)-25;
  const heel=Math.sqrt(((x+27)/1.35)**2+((y-16)/1.13)**2+((z-10)*1.45)**2)-23;
  d=union(union(d,thenar,7),heel,7);
  for(let j=0;j<digits.length;j++){
    const f=digits[j];
    const px=x-f.x,py=y-f.y,pz=z-(14-f.dz);
    const t=Math.min(1,Math.max(0,(px*f.dx+py*f.dy+pz*f.dz)*f.inv));
    const q=px-t*f.dx,w=py-t*f.dy,h=pz-t*f.dz;
    const radius=f.r*(1.29-.49*t+.30*Math.max(0,(t-.67)/.33)**2);
    const bone=Math.sqrt(q*q+w*w+h*h)-radius;
    d=union(d,bone, j===4 ? 12 : 9);
  }
  // 压到玻璃的一侧变平，指腹仍保留小圆角。
  return -union(-d,26-z,4);
}

function outward(x,y,z){
  const a=field(x+0.5,y,z)-field(x-0.5,y,z);
  const b=field(x,y+0.5,z)-field(x,y-0.5,z);
  const c=field(x,y,z+0.5)-field(x,y,z-0.5);
  const len=Math.hypot(a,b,c)||1;
  return [a/len,b/len,c/len];
}

// Surface Nets 仅在 Worker 里执行。每个跨过等值面的单元只产生一个共享顶点。
function surface(g, step) {
  const nx=Math.ceil(270/step),ny=Math.ceil(290/step),nz=Math.ceil(101/step);
  const pitch=[1,nx,nx*ny];
  const scalar=new Float32Array(nx*ny*nz);
  const nodes=new Int32Array(scalar.length).fill(-1);
  const corner=[0,1,nx,nx+1,nx*ny,nx*ny+1,nx*ny+nx,nx*ny+nx+1];
  const xyz=(x,y,z)=>[x*step-126,y*step-185,z*step-52];
  for(let z=0;z<nz;z++) for(let y=0;y<ny;y++) for(let x=0;x<nx;x++){
    scalar[x+nx*y+nx*ny*z]=field(...xyz(x,y,z));
  }
  for(let z=0;z<nz-1;z++) for(let y=0;y<ny-1;y++) for(let x=0;x<nx-1;x++){
    const id=x+nx*y+nx*ny*z;
    let mask=0;
    for(let i=0;i<8;i++) if(scalar[id+corner[i]]<0) mask|=1<<i;
    if(!mask || mask===255) continue;
    const sum=[0,0,0];
    let count=0;
    for(let i=0;i<8;i++) for(let k=0;k<3;k++){
      const axis=1<<k;
      if((i&axis) || !(((mask>>i)^(mask>>(i+axis)))&1)) continue;
      const a=scalar[id+corner[i]],b=scalar[id+corner[i+axis]];
      sum[0]+=i&1;
      sum[1]+=(i>>1)&1;
      sum[2]+=(i>>2)&1;
      sum[k]+=a/(a-b);
      count++;
    }
    const p=xyz(x+sum[0]/count,y+sum[1]/count,z+sum[2]/count);
    const n=outward(...p), distance=field(...p);
    const vertex=g.vertex(p.map((v,i)=>v-n[i]*distance),0xb8bd84,M.finger);
    nodes[id]=vertex;
    for(let k=0;k<3;k++){
      if(!((mask^(mask>>(1<<k)))&1)) continue;
      const u=pitch[(k+1)%3],v=pitch[(k+2)%3];
      const next=nodes[id-u],opposite=nodes[id-u-v],prev=nodes[id-v];
      if(Math.min(next,opposite,prev)<0) throw Error('手掌曲面越界');
      const flip=!(mask&1);
      g.face(vertex,next,opposite,flip);
      g.face(vertex,opposite,prev,flip);
    }
  }
}

export function hand() {
  const g=new Batch();
  surface(g,7.9);
  const surfaceEnd=g.pos.length;
  for(const {tx,ty,r,dx,dy} of digits) {
    const length=Math.hypot(dx,dy);
    g.ball([tx,ty,0],[r*.66,r*.70,2.7],0xc9c288,M.nail,10,6,0.76,
      (a,b,c)=>[tx-(a*dy+b*dx)/length,ty+(a*dx-b*dy)/length,15-r*1.08+c]);
  }
  // 防护腕带也属于单独检视的手模，封住手腕与前臂的装配口。
  g.sweep([[0,63,0,27,23],[0,65,0,30,26],[0,86,-1,30,26],[0,88,-1,26,23]],
    20,0x403f44,M.leather);
  g.sweep([[0,71,0,30.7,26.7],[0,76,-0.5,30.7,26.7]],20,0xffb026,M.shell,{cap:false});
  const mesh=g.finish();
  for(let i=0;i<surfaceEnd;i+=3) {
    const [x,y,z]=outward(g.pos[i],g.pos[i+1],g.pos[i+2]);
    mesh.normals[i]=x*32767;
    mesh.normals[i+1]=-y*32767;
    mesh.normals[i+2]=z*32767;
  }
  return mesh;
}
