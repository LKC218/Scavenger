// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 相机从海面望向白塔，列车的远端从左侧山口绕出，右端在海湾回转后驶入站内。
// 横向长度按线路里程计。两端不是同一个半径，西岬的大曲线衬出近处的紧弯。
import {limit,mix,smooth} from '../kinetics.mjs'
import {fold,schist} from './faults.mjs'

const west=-29.56,east=3.54,outer=12.67,bend=5.582
const back=east+bend*Math.PI
export const harbor={
  water:-.655,deck:4.039,main:[-6.49,2.117],line:0,
  west,east,bend,outer,back,cut:[-16.77,back+3.745],
  portals:[west-outer*2.368,back+3.745],tunnel:8.643,tail:4.878,size:.878,
  buoys:[[-12.783,3.716,1.481],[.933,-2.298,3.31]]
}
const {water,portals,deck}=harbor
export function curvature(s){
  return (limit(s,portals[0],back)-limit(s,west,east))/(s<0?outer:bend)
}
export function harborRail(s,y=0,offset=0){
  const radius=s<0?outer:bend,a=curvature(s)
  const x=limit(s,west,east),delta=s-x-radius*a
  const r=radius+offset,ca=Math.cos(a),sa=Math.sin(a)
  return [x+r*sa+delta*ca,deck+y,r*ca-radius-delta*sa]
}

export const tunnels=portals.map((station,i)=>{
  const [x,,z]=harborRail(station)
  const side=i?1:-1,u=curvature(station)
  const dx=side*Math.cos(u),dz=-side*Math.sin(u)
  return {x,z,dx,dz,station,side,
    inside:(a,b)=>(a-x)*dx+(b-z)*dz,
    across:(a,b)=>Math.abs((a-x)*dz-(b-z)*dx)
  }
})

export const piers=[-58.676,-53.039,-47.402,-41.765,-36.128,-30.49,-22.49,
  -14.49,...harbor.main,7.101,11.615,16.12,20.891,23.63]
export function supportLocations(cut){
  const [a,b]=cut?harbor.cut:portals
  const mid=piers.filter(u=>u>=a+.86&&u<=b-.86)
  return cut?[...mid.filter(u=>u<b-3.1),b-1.174]:mid
}
// 用地坪而非塔尖安放每一座设施。主塔、上下两个站台和副塔共享定位基准。
export const harborPads=[
  {x:.327,z:-15.649,y:8.732,w:3.53,d:3.594,k:1},
  {x:-6.412,z:-17.875,y:6.817,w:3.17,d:3.32,k:.669},
  {x:5.765,z:-14.186,y:7.617,w:2.042,d:2.318,k:.523},
  {x:-20.013,z:-15.938,y:4.027,w:2.834,d:3.08,k:.723},
  {x:-31.784,z:-12.442,y:2.715,w:1.913,d:2.058,k:.568},
  {x:-36.962,z:-23.847,y:6.773,w:1.983,d:2.233,k:.497}
]
export const stationDeck={x:-.883,z:-11.918,y:6.912,w:6.769,d:4.116}
const plateaux=[stationDeck,...harborPads]
const rise=(t,step=1)=>smooth(t/step)
const {abs,atan2,hypot,min,max}=Math
export function distanceFromRail(x,z){
  let d=hypot(x-limit(x,west,east),z)
  const r=x< -15?outer:bend
  const t=atan2(x-(x< -15?west:east),z+r)
  const s=x< -15?max(portals[0],west+min(0,t)*r):east+limit(t< -2.776?t+2*Math.PI:t,0,Math.PI)*r
  const [a,,b]=harborRail(s)
  d=min(d,hypot(a-x,b-z))
  if(x<=east)d=min(d,hypot(max(tunnels[1].x-x,0),z+2*bend))
  return d
}
export function coastHeight(x,z){
  const rock=fold(.358*x-.146*z,.237*z+4.375)
  const grain=schist(x*.811,z*.743)
  const shore=x*.266-z-5.68+1.181*rock+.724*grain
  const valley=fold(x*.073+1.1,.099*z)
  const sea=water-.673+.12*grain
  const high=.682+.379*rise(x+27,19.77)
  // 较低的三个潮台向西逐级消失，岩缝延伸到水下。
  let shelf=shore*.163+rise(shore-1.479,.966)*1.692+rise(shore-4.256,1.443)*1.335+
    rise(shore-7.182,2.198)*1.73+rise(shore-11.416,2.169)*1.37
  const foldline=.747*grain+.477*rock+1.348*valley
  shelf=(shelf+foldline)*high
  const edge=4.085+1.62*valley+.93*rock
  let h=sea+max(0,min(9.17+.623*rock,shelf))*rise(shore+.685,2.81)*rise(x+52.17,6.737)
  h+=.714*rise(shore+.831,2.988)
  h-=2.36*rise(-x-13.956,14.65)*rise(shore,6)*rise(3.922-abs(z+edge+14.136),3.07)
  // 分开的两条玄武岩礁。潮位在最高处留下窄窄一排白边。
  for(const [a,b,u,v] of [[-12.26,8.15,2.093,.532],[13.798,6.491,1.462,.643],[-23.85,1.9,1.854,.676],[13.251,7.62,1.177,.416]]){
    const d=hypot((x-a+.317*rock)/u,(z-b+.377*grain+.173*(x-a))/v)
    const fault=max(0,1.411-d)
    h=max(h,sea+fault*(.868+.452*grain+.217*rock))
  }
  // 弯道跨越岬角时切出道床。洞口从两侧向上包覆，不让山体挡住洞内的列车。
  const track=distanceFromRail(x,z)
  if(track<4.776)h=mix(min(h,deck-1.527+.257*grain),h,rise(track-1.459,3.317))
  for(const gate of tunnels){
    const q=gate.inside(x,z),v=gate.across(x,z)
    if(q< -5.14||q>15.29||v>9.877)continue
    const cover=rise(q+.252*min(3,v)+.149*grain,1.059)
    const wing=rise(9.677-v+.562*rock,7.966)*rise(15.23-q,4.672)
    const ridge=deck+(gate.side>0?2.396+.029*min(q,6.8)+.131*grain+.068*rock:2.715+.104*min(q,6.8)+.248*grain+.15*rock)
    const nose=gate.side>0&&z> -10.341?rise(6.27-v+.41*rock,4.084):1
    h=max(h,mix(sea,ridge,cover*wing*nose))
    if(v<1.236&&q<.573)h=min(h,deck-.985)
  }
  for(const p of plateaux){
    const d=max(abs(x-p.x)-p.w/2,abs(z-p.z)-p.d/2)
    if(d>=2.882)continue
    const skirt=max(0,d-.149)*(.386*grain+.267*rock)
    h=mix(h,p.y+skirt,1-rise(d-.159,2.149+.428*valley))
  }
  // 三段潮台向东伸展到站前。让地势一直延伸到水边，保留一条见水的港汊。
  const margin=-z+.626*rock+.37*grain+.085*x
  const quay=rise(x+24.91,9.34)*rise(11.921-x,4.741)*rise(z+10.373,1.19)
  const quayHeight=sea+rise(margin-2.64,1.171)*(1.247+.143*valley)+
    rise(margin-5.043,.631)*1.181+rise(margin-6.922,.721)*1.487+rise(margin-8.231,1.141)*1.641
  h=mix(h,quayHeight,quay*rise(margin-1.22,.794))
  // 东侧站房跨过后弯。朝海的站前路堑最后开挖，屋盖保留独立的实体结构。
  if(track<1.529){
    const gate=tunnels[x< -24?0:1]
    const active=gate.across(x,z)<1.96&&gate.inside(x,z)>.111
    if(!active)h=mix(min(h,deck-1.124-.127*rock),h,rise(track-1.128,.401))
  }
  // 中段是一处矮鞍。站房只沿高程折边展开，使列车经过时从天际线前露出。
  const saddle=rise(-x-2.776,2.405)*rise(x+16.393,5.198)*rise(-z-7.793,3.779)
  const highland=6.39+.129*grain+.071*rock
  h=mix(h,min(h,highland),saddle*rise(z+16.028,2.27))
  return max(-1.944,min(10.343,h))
}
