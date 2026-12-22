// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {grade} from './region.mjs'
import {inset} from './site-inset.mjs'
import {landmarkModel} from './region-mesh.mjs'
import {railcar,stops} from './railway.mjs'

// 无 WebGL 的排线稿复用构件顶点与相机。按面中心深度由远及近着色，
// 不要求用户下载另一张底图。外轮廓很小时增加半像素描边，避免拼片产生白缝。
const inks=[
  ['#475259','#7d8991','#a4b0b8','#c1cbd0'],
  ['#10171b','#222a2e','#31383c','#434b50'],
  ['#daac0d','#eac80b','#f9db12','#ffec18'],
  ['#899398','#bdc7ca','#e1e5e5','#fafafa'],
  ['#0f1820','#172833','#1e343f','#253d48']
]
function prepare(part,rise=.379,span=1){
  const {vertices:v,indices}=part
  const triangles=[]
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*4,b=indices[i+1]*4,c=indices[i+2]*4
    const ux=v[b]-v[a],uy=(v[b+1]-v[a+1])*rise,uz=(v[b+2]-v[a+2])*span
    const vx=v[c]-v[a],vy=(v[c+1]-v[a+1])*rise,vz=(v[c+2]-v[a+2])*span
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
    const d=Math.hypot(x,y,z)||1
    const shade=Math.abs(y)/d>.8?3:Math.abs(-.72*x-.39*z)/d>.58?1:0
    triangles.push({a,b,c,ink:inks[v[a+3]-2][shade],depth:0})
  }
  const points=new Float32Array(v.length)
  return {triangles,points,part}
}
let sources,sea
function seaStrokes(){
  if(sea)return sea
  sea=[]
  // 海面和硬件版同向排线。沿每条斜线找实际海岸交点，细分两端，避免岸线呈阶梯。
  const wet=(x,z)=>x*x+z*z*2.62<.96&&grade(x,z)<.08
  for(let k=-89;k<=89;k++){
    let start=null
    const shift=k/56
    for(let j=-140;j<=140;j++){
      const u=j/128,on=wet(u,u+shift)
      if(on===(start!==null))continue
      let a=u-1/128,b=u
      for(let step=0;step<7;step++){
        const x=(a+b)*.5
        if(wet(x,x+shift)===on)b=x
        else a=x
      }
      const edge=(a+b)*.5
      if(on)start=edge
      else{sea.push([start,edge,shift]);start=null}
    }
  }
  return sea
}
export function bay(ctx,w,h,cam,dial){
  ctx.strokeStyle=dial?'#344753':'#8dafbe'
  ctx.lineCap='butt'
  const scale=Math.abs(cam.view[2]*w)
  const rows=seaStrokes()
  const lines=rows.map(([x,u,k])=>[cam.project(x,x+k,.065),cam.project(u,u+k,.065)])
  // 宽笔给出水色，窄笔保留斜向的印刷纹。
  for(const fine of [false,true]){
    ctx.globalAlpha=(dial?.16:.36)*(fine?.69:1)
    ctx.lineWidth=Math.max(.65,scale/(fine?385:72))
    ctx.beginPath()
    for(const [a,b] of lines){
      ctx.moveTo(a.x*w,a.y*h);ctx.lineTo(b.x*w,b.y*h)
    }
    ctx.stroke()
  }
  ctx.lineCap='round';ctx.globalAlpha=1
}
export function plotLandmarks(ctx,w,h,params,cam){
  if(!sources)sources=[prepare(landmarkModel()),prepare(railcar())]
  const order=[]
  for(const {part,points,triangles} of sources){
    part.update?.(params.train??stops[params.site])
    const v=part.vertices
    for(let i=0;i<v.length;i+=4){
      const p=cam.project(v[i],v[i+2],v[i+1])
      points[i]=p.x*w;points[i+1]=p.y*h;points[i+2]=p.depth
    }
    for(const t of triangles){
      t.depth=points[t.a+2]+points[t.b+2]+points[t.c+2]
      t.world=points;order.push(t)
    }
  }
  order.sort((a,b)=>a.depth-b.depth)
  ctx.lineWidth=.59*(params.stroke||1)
  for(const {world:p,a,b,c,ink} of order){
    ctx.beginPath()
    ctx.moveTo(p[a],p[a+1]);ctx.lineTo(p[b],p[b+1]);ctx.lineTo(p[c],p[c+1])
    ctx.closePath();ctx.fillStyle=ctx.strokeStyle=ink
    ctx.fill();ctx.stroke()
  }
}

const sections=[]
// 线稿模式仍从同一片三角网投影。先在世界坐标切开跨越剖线的面片，
// 再投影交点，斜视时不把后半段的高架桥错误连到前端。
export function plotInset(ctx,w,h,site,cam,edge){
  const source=sections[site]??=prepare(inset(site),cam.rise,cam.span)
  const {part:{vertices:v},points,triangles}=source
  const order=[]
  const point=(x,y,z)=>{
    const p=cam.project(x,z,y)
    return [p.x*w,p.y*h,p.depth]
  }
  for(let i=0;i<v.length;i+=4){
    if(v[i+2]>edge||v[i+2]<-1)continue
    const p=cam.project(v[i],v[i+2],v[i+1])
    points[i]=p.x*w;points[i+1]=p.y*h;points[i+2]=p.depth
  }
  const slice=(j,k,z)=>{
    const f=(z-v[j+2])/(v[k+2]-v[j+2])
    return point(v[j]+f*(v[k]-v[j]),v[j+1]+f*(v[k+1]-v[j+1]),z)
  }
  for(const t of triangles){
    const {a,b,c}=t
    const near=Math.max(v[a+2],v[b+2],v[c+2]),far=Math.min(v[a+2],v[b+2],v[c+2])
    if(near< -1||far>edge)continue
    if(near<=edge&&far>=-1){
      t.depth=(points[a+2]+points[b+2]+points[c+2])/3;t.border=null
    }else{
      const z=near>edge?edge:-1
      const keep=j=>z===edge?v[j+2]<=edge:v[j+2]>=-1
      const border=[],ends=[]
      let last=c
      for(const j of [a,b,c]){
        if(keep(last)!==keep(j)){
          const p=slice(last,j,z)
          border.push(p);if(z===edge)ends.push(p)
        }
        if(keep(j))border.push([points[j],points[j+1],points[j+2]])
        last=j
      }
      if(border.length<3)continue
      t.depth=border.reduce((s,p)=>s+p[2],0)/border.length
      t.border=border;t.ends=ends
    }
    order.push(t)
  }
  order.sort((a,b)=>a.depth-b.depth)
  for(const {a,b,c,border,ink,ends} of order){
    ctx.lineWidth=.55;ctx.fillStyle=ctx.strokeStyle=ink
    ctx.beginPath()
    if(border)for(const p of border)ctx.lineTo(p[0],p[1])
    else{
      ctx.moveTo(points[a],points[a+1]);ctx.lineTo(points[b],points[b+1]);ctx.lineTo(points[c],points[c+1])
    }
    ctx.closePath();ctx.fill();ctx.stroke()
    if(border&&ends.length===2){
      ctx.lineWidth=1.7;ctx.strokeStyle='#ffd500';ctx.beginPath()
      ctx.moveTo(ends[0][0],ends[0][1]);ctx.lineTo(ends[1][0],ends[1][1]);ctx.stroke()
    }
  }
}
