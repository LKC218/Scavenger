// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {railZ,trackHeight,massif,platforms,lift} from './corridor.mjs'
export {trackHeight}
import {limit,mix} from './kinetics.mjs'

// 同一条轨道同时供测绘图、桥面和列车使用。用沿曲线的实际里程等距摆放两节车厢，
// 避免在东侧急弯中拉长。各站停车点贴着站台，给塔楼和天线留出可读轮廓。
export const stops=platforms.map(p=>p.berth)
const size=2048,arc=new Float64Array(size+1),dx=2*massif/size
for(let i=1;i<=size;i++){
  const x=i*dx-massif
  const dy=(trackHeight(x)-trackHeight(x-dx))*lift
  arc[i]=arc[i-1]+Math.hypot(dx,railZ(x)-railZ(x-dx),dy)
}
export function chainage(x){
  const n=limit((x+massif)/dx,0,size)
  return mix(arc[Math.floor(n)],arc[Math.ceil(n)],n%1)
}
export function trackX(length){
  let a=0,b=size
  while(b-a>1){
    const i=(a+b)>>1
    if(arc[i]>length)b=i
    else a=i
  }
  return (a+limit((length-arc[a])/(arc[b]-arc[a]),0,1))*dx-massif
}
const between=(s,dir)=>trackX(s+dir*.0117)
function carriage(s){
  const x=between(s,-1),u=between(s,1),z=railZ(x),v=railZ(u)
  const level=trackHeight(x),end=trackHeight(u)
  const length=Math.hypot(u-x,v-z)
  return {x:(x+u)/2,y:(level+end)/2,z:(z+v)/2,dx:(u-x)/length,dz:(v-z)/length,dy:(end-level)/length}
}
export function axles(x){
  const s=chainage(x)
  return [carriage(s-.02),carriage(s+.02)]
}

// 箱体的两侧和头尾有独立的窗带。所有坐标在三维空间中变换，防雪廊能遮住经过的车辆。
function shells(){
  const local=[],indices=[]
  const face=(a,b,c,d,ink)=>{
    const k=local.length/4
    for(const p of [a,b,c,d])local.push(...p,ink)
    indices.push(k,k+1,k+2,k,k+2,k+3)
  }
  function part(x,y,w,h,d,ink){
    const a=x-w/2,b=x+w/2,c=d/2
    const base=[[a,y,-c],[b,y,-c],[b,y,c],[a,y,c]]
    const top=base.map(([x,y,z])=>[x,y+h,z])
    face(...top,ink)
    for(let i=0;i<4;i++)face(base[i],base[(i+1)%4],top[(i+1)%4],top[i],ink)
  }
  for(const side of [-1,1]){
    for(const s of [-1,1])part(.0117*s,.001,.0062,.009,.0179,3)
    part(0,.008,.031,.006,.0189,3)
    part(0,.013,.034,.009,.0196,4)
    part(-.001*side,.022,.031,.015,.0193,6)
    for(const x of [-.012,-.003,.008])part(x*side,.022,.0017,.015,.01973,5)
    part(-.001*side,.037,.031,.004,.0198,5)
    part(.0005*side,.041,.0224,.003,.014,5)
    part(-.007*side,.044,.006,.002,.0108,2)
    part(-.0179*side,.012,.0042,.017,.011,3)
    part(.0156*side,.013,.0058,.008,.017,4)
    part(.015*side,.021,.0049,.011,.017,6)
    part(.0176*side,.021,.0014,.005,.013,5)
    part(.015*side,.031,.0028,.006,.016,5)
  }
  return {local:new Float32Array(local),indices}
}
export function railcar(){
  const {local,indices}=shells(),verts=local.slice()
  let position
  function update(x){
    if(x===position)return false
    position=x
    const cars=axles(x)
    for(let i=0;i<verts.length;i+=4){
      const c=cars[i<verts.length*.5?0:1]
      const a=local[i],h=local[i+1],d=local[i+2]
      verts[i]=c.x+a*c.dx-d*c.dz
      verts[i+1]=c.y+h+a*c.dy
      verts[i+2]=c.z+a*c.dz+d*c.dx
    }
    return true
  }
  update(stops[0])
  return {vertices:verts,indices,update}
}
