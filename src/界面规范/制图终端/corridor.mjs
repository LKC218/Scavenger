// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 全线模型的坐标。站点是轨道上的里程原点，建筑在站台后侧。
// 图面横向、纵向等比，地面标高在相机内乘一次 gain。
import {limit,mix} from './kinetics.mjs'
import {harbor,harborPads} from './architecture/viaduct.mjs'

export const stations=[
  {name:'雪线观测站',short:'雪线',code:'01',en:'OBSERVATORY',x:-.528,z:-.09,level:.28},
  {name:'海岸环线',short:'海岸',code:'02',en:'COASTLINE',x:0,z:.145,level:.065},
  {name:'赤沙机场',short:'赤沙',code:'03',en:'ARRAY',x:.528,z:-.134,level:.277}
]
export const lift=.379,ocean=stations[1].level
export const strait={deck:.259,end:.13,piers:[-.091,-.039,.029,.089],scale:.01412,line:stations[1].z,gate:.069}
// 取完整海岸的四座临海塔。在长卷上压缩引桥，保留海门标高和塔间比例。
export const shoal=harborPads.slice(0,4).map(p=>({
  x:strait.gate+p.x*strait.scale,z:strait.line+p.z*strait.scale,k:p.k*strait.scale,
  y:strait.deck+(p.y-harbor.deck)*strait.scale/lift
}))
export const waypoints=[
  [shoal[0].x+.029,shoal[0].y+.044,shoal[0].z+.03],
  [.082,.294,.03],[.068,.281,.06],[.019,.281,.103]
]
const ballast=.012
const sCurve=v=>{
  const t=limit(v,0,1)
  return t*t*t*(10+t*(6*t-15))
}
// 桥面和两站站台都是直线。两端的一、二阶导数归零，车头和车尾转动时没有折角。
export function railZ(x){
  const u=Math.abs(x),side=x<0?stations[0]:stations[2]
  if(u<=strait.end)return strait.line
  if(u>=.492){
    if(u<=.634)return side.z
    return side.z-(x<0?.138:.09)*sCurve((u-.634)/.251)
  }
  return mix(strait.line,side.z,sCurve((u-strait.end)/(.492-strait.end)))
}
export function heading(x){
  const d=.0001
  return Math.atan2(railZ(x+d)-railZ(x-d),2*d)
}
export function trackHeight(x){
  const u=Math.abs(x),level=x<0?stations[0].level:stations[2].level
  return mix(strait.deck,level+ballast,sCurve((u-strait.end)/.362))
}
export function linePoint(x,offset=0,y=0){
  const a=heading(x)
  return [x-offset*Math.sin(a),trackHeight(x)+y,railZ(x)+offset*Math.cos(a)]
}

// 山顶站与投影台共享一条升降井，五台天线前二后三。
// 压缩纵向距离后保留安全的盘面间距和一条通往车站的检修支路。
const snow=stations[0]
export const lookout={
  x:snow.x-.008,z:snow.z-.101,top:trackHeight(snow.x)+.281,k:.026
}
const desert=stations[2]
export const plain=desert.level+.082
export const dishes=[
  {x:.541,z:-.236,k:.0214},
  {x:.391,z:-.29,k:.0149},
  {x:.319,z:-.46,k:.0094},
  {x:.477,z:-.484,k:.0099},
  {x:.703,z:-.446,k:.01}
]
const stair=p=>[p.x+p.k*2.614,p.z+p.k*.815]
const yard=stair(dishes[1])[0],front=-.185,north=-.392
export const inspection=[
  [[.631,-.16],[.631,front],[yard+.027,front],[yard+.009,front-.008],[yard,front-.025],[yard,north]],
  [[stair(dishes[0])[0],front],stair(dishes[0])],
  [[stair(dishes[2])[0],north],[stair(dishes[4])[0],north]],
  ...dishes.slice(2).map(p=>[[stair(p)[0],north],stair(p)])
]
// 里程停止点取自站台，不与站名或微缩楼房的中心混用。
// 海岸停留在跨海的观测画幅，线路两端停在升降井、检修道旁的直线段。
const shaft=lookout.x+1.791*lookout.k
const landing=inspection[0][0][0]
export const platforms=[
  {start:-.641,end:shaft+.012,axis:shaft,berth:shaft-.0466,shelter:-.5411},
  {start:-.061,end:.061,axis:0,berth:0},
  {start:landing-.108,end:landing+.017,axis:landing,berth:landing-.043}
]
export const massif=.899
// 展台的七道收边由地形经过的位置定。直切水口，后沿在阵列背后退让一段。
// 与剖面底纸一样，切口是实体，观察角度改变时位置不变。
export const edge=[
  [-massif,-.332,.051],[-.818,-.411,.151],[-.724,-.459,.151],
  [-.471,-.502,.208],[-.282,-.456,.206],[-.124,-.406,.343],
  [.092,-.421,.343],[.297,-.506,.197],[.409,-.566,.197],
  [.662,-.566,.242],[.79,-.461,.119],[massif,-.306,.071]
]
export function margin(x){
  let i=0
  while(i<edge.length-2&&edge[i+1][0]<x)i++
  const [a,n,s]=edge[i],[b,u,v]=edge[i+1]
  const t=limit((x-a)/(b-a),0,1)
  return [mix(n,u,t),mix(s,v,t)]
}
