// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {Miniature,metal,dark,yellow,white,glass,observatoryMini,spireMini,pierMini,dishMini} from './miniature.mjs'
import {harborPads,supportLocations,stationDeck} from './architecture/viaduct.mjs'
import {clips,altitude} from './altitude.mjs'
import {snow,harbor,harborRail,flats,serviceRoad,coachLength,join,axlePosition} from './architecture/landmarks.mjs'

const library=new Map()

// 只有不做剖切的海报保留一列车。取车站入口和主跨上相同编组的两个时刻，
// 小图上用实心的明暗色带分清窗、腰线和白色车顶。
function imprintTrain(sheet,x,y,z,k){
  for(const side of [-1,1]){
    const mid=x+side*k*(coachLength+join)*.5
    const coach=new Miniature((u,h,v)=>sheet.place(mid+side*u*k,y+h*k,z+v*k),sheet.vertices,sheet.indices)
    for(const i of [-1,1])coach.block(i*axlePosition,0,0,.827,.238,.608,dark)
    coach.block(0,.212,0,coachLength,.247,.85,yellow)
    coach.block(-.03,.459,0,coachLength-.06,.352,.85,glass)
    coach.block(-.147,.811,0,coachLength-.294,.151,.85,white)
    coach.block(-.928,.281,0,.216,.591,.872,white)
    coach.block(.962,.281,0,.187,.591,.872,white)
    coach.face(glass,[1.378,.964,-.426],[1.378,.964,.426],[1.671,.54,.416],[1.671,.54,-.416])
  }
}
export function inset(site,frame=clips[site]){
  if(library.has(frame))return library.get(frame)
  const {x,z,w,d,low,span}=frame
  const kit=new Miniature((a,b,c)=>[(a-x)/w,(b-low)/span,(c-z)/d])
  // 纸面上的极小建筑按水平比例降低，保留落地面和各段设施的标高。
  function atGrade(value,ratio){
    return new Miniature((a,b,c)=>kit.place(a,value+(b-value)*ratio,c),kit.vertices,kit.indices)
  }
  if(site===0){
    const {peak,shaft,rail,line,portal,span:width,bays}=snow
    const house=new Miniature((a,b,c)=>kit.place(a,peak+.064+b*.89,c),kit.vertices,kit.indices)
    observatoryMini(house)
    const p=snow.mast
    const stem=new Miniature((u,v,w)=>kit.place(p.x+.411*u,peak+.094+p.scale*.879*v,p.z+.411*w),kit.vertices,kit.indices)
    spireMini(stem,0,0,0)
    kit.beam([3.106,peak+.807,p.bay],[p.x,peak+.807,p.z],.471,metal)
    kit.block(shaft,rail-.23,line-1.153,1.08,peak-rail+.329,2.865,white,metal)
    kit.block(shaft,rail+.224,line+.312,.346,peak-rail-.42,.061,glass)
    kit.block(shaft,peak+.065,line-1.121,1.009,.878,1.552,white)
    kit.block(shaft,peak+.356,line-.318,.785,.363,.101,yellow)
    for(let i=0;i<=bays;i++){
      const a=portal+i*width
      kit.block(a,rail-.298,line+.513,.145,1.238,.234,metal)
      if(i!==bays)kit.block(a+width/2,rail+.102,line,.94*width,.662,.754,glass)
    }
    kit.block(portal+width*bays*.5,rail+.891,line-.084,width*bays+.143,.167,1.467,white)
    if(frame.dispatch)imprintTrain(kit,portal-2.294,rail,line,snow.trainScale)
    const right=portal+width*bays+.028,left=x-w,run=right-left
    kit.block((left+right)/2,rail-.442,line,run,.452,1.189,dark,metal)
    kit.block((left+right)/2,rail+.011,line,run,.048,frame.dispatch?.098:.259,yellow)
    for(let a=snow.firstSupport;a>left;a-=snow.pierPitch){
      const y=low+altitude(site,(a-x)/w,(line-z)/d)*span-.073
      if(y>=rail-.442)continue
      kit.block(a,y,line,.455,rail-.441-y,.93,metal,white)
      kit.block(a,rail-.551,line,.764,.136,1.135,metal)
    }
  }else if(site===1){
    const {deck,water,main,portals}=harbor
    // 只绘到洞门。每个转角由同一份轨迹的两个相邻采样确定。
    const steps=68
    const p=(j,y=0,q=0)=>harborRail(portals[0]+(portals[1]-portals[0])*j/steps,y,q)
    for(let j=0;j<steps;j++){
      kit.face(metal,p(j,0,-1.046),p(j+1,0,-1.046),p(j+1,0,1.046),p(j,0,1.046))
      kit.face(dark,p(j,.014,-.538),p(j+1,.014,-.538),p(j+1,.014,.538),p(j,.014,.538))
      const strip=frame.dispatch?.076:.174
      kit.face(yellow,p(j,.026,-strip),p(j+1,.026,-strip),p(j+1,.026,strip),p(j,.026,strip))
      for(const s of [-.947,.947])kit.face(white,p(j,0,s),p(j+1,0,s),p(j+1,-.512,s),p(j,-.512,s))
    }
    for(const u of supportLocations(false)){
      const [a,,v]=harborRail(u)
      const ground=altitude(site,(a-x)/w,(v-z)/d)*span+low
      pierMini(kit,a,v,deck,Math.max(water,ground)-.146)
    }
    for(const [n,station] of portals.entries()){
      // 洞口有明确的暗面和门框，桥面一直进入山体。三个面错开避免远处闪烁。
      const sign=n?-1:1
      const corner=(u,h,back=0)=>harborRail(station+sign*(.136-back),h,u)
      function face(ink,a,b,y,t,k){
        kit.face(ink,corner(a,y,k),corner(a,t,k),corner(b,t,k),corner(b,y,k))
      }
      face(glass,-1.461,1.461,-.56,2.168,-.02)
      for(const s of [-1,1])face(white,s*1.054,s*1.444,-.59,2.16,-.072)
      face(white,-1.542,1.542,1.893,2.158,-.073)
      face(yellow,-.454,.454,1.994,2.109,-.138)
      kit.face(metal,corner(-1.542,2.158,-.073),corner(1.542,2.158,-.073),
        corner(1.542,2.158,1.184),corner(-1.542,2.158,1.184))
    }
    if(frame.dispatch){
      imprintTrain(atGrade(deck,.79),.5*(main[0]+main[1]),deck+.027,harbor.line,harbor.size)
      for(const [x,z] of harbor.buoys){
        kit.round(x,water-.084,z,.262,.153,dark,.261,8)
        kit.round(x,water+.066,z,.244,.214,yellow,.125,8)
        kit.block(x,water+.278,z,.096,.298,.096,dark)
        kit.block(x,water+.568,z,.181,.108,.186,yellow)
      }
    }
    for(const [j,p]of harborPads.entries()){
      const ground=low+altitude(site,(p.x-x)/w,(p.z-z)/d)*span
      kit.block(p.x,ground-.289,p.z,p.w*.979,Math.max(.493,p.y-ground+.52),p.d*.956,white,metal)
      spireMini(atGrade(p.y,.503),p.x,p.y+.173,p.z,p.k,j<3)
    }
    const pad=stationDeck
    kit.block(.93,pad.y-.463,-11.287,5.117,.476,3.957,white,metal)
    const house=atGrade(8.04,.59)
    house.block(2.801,7.773,-14.752,3.54,4.484,2.016,white)
    house.block(2.801,9.452,-13.721,2.413,2.266,.092,glass)
    house.beam([-.389,11.24,-15.582],[-6.485,10.781,-17.684],.624,metal)
    house.beam([.169,11.561,-15.582],[5.753,11.279,-14.128],.417,metal)
    for(const side of [-1,1])kit.beam([2+side*.463,pad.y+.119,-10.277],[2.801+side*.489,8.956,-13.91],.56,side>0?yellow:metal)
  }else{
    for(const [i,p] of flats(false).entries()){
      if(Math.abs(p.x-x)>w||Math.abs(p.z-z)>d)continue
      const pad=atGrade(p.y,.414)
      dishMini(pad,p.x,p.y,p.z,p.k,i===0)
      if(i<2){
        const a=p.x+4.56*p.k,b=p.z-.726*p.k
        const y=low+altitude(site,(a-x)/w,(b-z)/d)*span
        kit.block(a,y-.18,b,.521*p.k,(i?1.784:2.18)*p.k,.471*p.k,metal,white)
        kit.block(a,y+(i?1.587:1.988)*p.k,b,.155*p.k,.468*p.k,.137*p.k,yellow)
        if(!i)kit.beam([p.x+p.k,p.y+.541,p.z-.47*p.k],[a,p.y+.471,b],.26,metal)
      }
    }
    const road=serviceRoad(false)
    const lane=(t,s)=>{
      const [u,h,v]=road.middle(t,s)
      return [u,h+.098,v]
    }
    for(const spur of road.links){
      const off=(r,s)=>{
        const [u,h,v]=road.live(spur,r,s)
        return [u,h+.107,v]
      }
      if(Math.max(spur.z,spur.z+spur.dz)<z-d)continue
      kit.face(white,off(0,-.277),off(0,.277),off(1,.277),off(1,-.277))
      kit.beam(off(0,.17),off(1,.17),.066,yellow)
    }
    for(let j=0;j<103;j++){
      const a=road.length*j/103,b=road.length*(j+1)/103
      if(lane(a,0)[2]<z-d||lane(a,0)[0]>x+w)continue
      kit.face(metal,lane(a,-.365),lane(a,.365),lane(b,.365),lane(b,-.365))
      kit.beam(lane(a,.271),lane(b,.271),.053,yellow)
    }
  }
  const result={vertices:new Float32Array(kit.vertices),indices:new Uint16Array(kit.indices)}
  library.set(frame,result)
  return result
}

// 三角形与一张给定的剖切平面最多交出一条线段。
// 端点在剖线上时归给同一侧，以免共边的两个面重复输出整个面。
export function profileEdges(site,z){
  const {vertices:v,indices:t}=inset(site),segments=[]
  const meet=(i,j)=>{
    const k=(z-v[i+2])/(v[j+2]-v[i+2])
    return [v[i]+k*(v[j]-v[i]),v[i+1]+k*(v[j+1]-v[i+1])]
  }
  for(let n=0;n<t.length;n+=3){
    const a=t[n]*4,b=t[n+1]*4,c=t[n+2]*4
    const i=v[a+2]>z,j=v[b+2]>z,k=v[c+2]>z
    if(i===j&&i===k)continue
    const start=i!==j?meet(a,b):meet(a,c)
    const end=i!==j&&i!==k?meet(a,c):meet(b,c)
    if(Math.abs(start[0]-end[0])+Math.abs(start[1]-end[1])>.00001)segments.push([start,end])
  }
  return segments
}
