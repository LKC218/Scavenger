// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {natural} from '../natural.mjs'
import {fold,schist} from './faults.mjs'
import {limit,smooth,mix} from '../kinetics.mjs'

export const base=-2.3
export const coachLength=3.34,join=.174,axlePosition=.998
export const intervals=[.174,.128,.161]
const level=(id,k)=>base+k*intervals[id]
const ledgeOut=.794

export const snow={
  peak:level(0,43),deck:level(0,43)+.282,
  railbed:level(0,17),rail:level(0,17)+.267,line:2.777+ledgeOut,reach:ledgeOut,
  portal:-5.149,span:1.063,bays:6,trainScale:.625,
  shaft:1.791,dome:-.955,depth:-.462,
  mast:{x:5.318,z:-1.147,bay:-1.154,scale:.626},
  firstSupport:-6.789,pierPitch:1.843,west:-19.381,tunnel:6.371
}

export const fade=(v,w=1)=>smooth(limit(v/w,0,1))
const ridge=(x,z)=>{
  // 岩层向右前方倾斜。高频只影响裸岩，站基与廊道不跟着这些纹理起伏。
  const a=x-z*.892,b=x+z*.426
  const fold=Math.sin(a*3.776+.67*Math.cos(b*2.14))*.14+Math.sin(a*9.3+b*.8)*.055
  const vein=Math.abs(Math.sin(a*1.375+.244*Math.cos(b*1.19)))
  return fold-.622*vein*vein+.372*Math.cos(.734*x-.2*z)
}

// 站坪占据侧脊的折角。向左落入冰蚀谷，向右抬升到更高的分水岭。
// 近处高程也交给剖切图和印版，等高线、站基与防雪廊共用这一张曲面。
export function snowHeight(x,z){
  const s=snow
  const rock=schist(x,z),cut=fold(.446*x-.43*z,.187*z+17.6)
  const seam=fold(.24*x+.591*z,.615*z-.316*x)
  const axis=z-.307*x+.513*cut+.138*rock
  const valley=Math.max(0,-x-3.162+.37*seam)
  const shoulder=Math.max(0,x-3.428)
  const fall=Math.max(0,-z-1.282)
  // 向左延伸的山腰越过观测站后降入云海。右肩顺节理上抬，山体不截成平顶。
  const ramp=.622*Math.max(0,axis-.43)+fall*(.415+.123*cut)
  const vein=Math.abs(fold(.29*x-.087*z+.141*cut,.189*z-.276*x))
  const tip=s.peak+Math.min(2.434,.38*shoulder)-.538*valley-.044*valley*valley
  const gash=.462*fade(1-vein,.9)+.687*cut-.262*seam
  let h=tip-ramp+(.742*rock+.183*seam)*(.401+.711*fade(shoulder+valley+fall,1.43))-gash
  const side=Math.abs(x-.018)-3.204,front=z-.961,back=-z-1.743
  const d=Math.max(0,side,front,back,(side+Math.max(front,back)+.334)*.672)
  h=mix(s.peak,h,fade(d,1.171+.251*cut))
  // 墙后真实路堑宽度固定。路肩以外，山脊仍朝右上方倾斜。
  const rail=1-fade(x-1.496,2.96+.539*rock+.369*seam)
  const tilted=fold(x*.711-.513*z,.147*x+z*.428)
  const text=fold(x*1.312+z*.355-.127*rock,.341*x-1.74*z)
  const fault=.126*rock+.043*seam+.043*text+.047*tilted
  const trench=fade(z-.748-fault,2.224+.072*cut-.089*rock)
  const lip=z-s.line-.602+Math.min(.042,.344*seam)+.095*rock+.071*text
  const low=s.railbed-(1.104+.428*rock)*fade(-x-5.361,2.86)
  const heel=low-fade(lip,1.456)*(.317+.64*lip-.852*rock+.436*cut-.322*seam-.161*text)
  const edge=4*trench*(1-trench)
  const wall=mix(h,heel,trench)+edge*(.936*rock-.482*seam+.241*text+.47*tilted-.142*x-.191)
  h=mix(h,wall,rail)
  h-=fade(-x-5.61,3.427)*fade(z-1.341,1.54)*(1.418+.434*cut-.249*rock)
  const pierGap=Math.hypot(x-s.mast.x,z-s.mast.z)
  if(pierGap<1.329)h=mix(s.peak,h,fade(pierGap-.669,.66))
  // 从测区外继续向山谷下降。软限幅仍保留断面的小高差。
  return h<-2.667?-2.667-Math.tanh(-h-2.667):h>7.911?7.911+Math.tanh(h-7.911):h
}

export {coastHeight,harbor,harborRail,curvature,tunnels} from './viaduct.mjs'

// 赤沙站两座近天线和远端三台同向的小阵列。切片按短边折回，保持五个独立的站台。
const pad=(x,z,k,tier)=>({x,z,k,y:level(2,tier),tier})
export const flats=cut=>cut?[
  pad(1.196,.253,.977,19),pad(-4.597,-1.481,.62,19),
  pad(-6.942,-4.842,.354,19),pad(-2.844,-5.097,.359,19),pad(.681,-4.993,.37,19)
]:[
  pad(1.583,.15,1.075,19),pad(-12.033,-8.16,.628,17),
  pad(-26.238,-25.033,.415,19),pad(-11.719,-24.74,.424,19),pad(-6.668,-25.357,.436,19)
]

// 检修道以恒定的宽度绕过崖头，主路、弯道、台地下的直段相切。
// 站台朝右伸出一个黄梯，在道边与白色地坪齐平。
function makeRoad(cut){
  const [main,second,...north]=flats(cut)
  const edge=pad=>pad.x+pad.k*2.624
  const end=cut?5.916:26.77
  const line=cut?3.063:3.984,r=cut?2.986:4.482
  const west=edge(second)+.154
  const start=west+r
  const near=line-r,far=cut?-3.011:-21.72
  const runs=[end-start,Math.PI*.5*r,near-far]
  const length=runs[0]+runs[1]+runs[2]
  const crown=t=>mix(main.y,second.y,fade(near-t,near-second.z-.272))+
    (level(2,19)-second.y)*fade(second.z-t-.126,second.z-far-.126)+.053
  const middle=(at,side=0)=>{
    const offset=at-runs[0],theta=limit(offset/r,0,Math.PI/2)
    const d=r+side
    const x=start-d*Math.sin(theta)-Math.min(0,offset)
    const z=near+d*Math.cos(theta)-Math.max(0,offset-runs[1])
    return [x,crown(z),z]
  }
  const spur=(u,v,w,t)=>({length:Math.hypot(u-w,v-t),x:u,z:v,dx:w-u,dz:t-v})
  const links=[
    spur(edge(main),main.z+main.k*.813,edge(main),line),
    spur(edge(north[0]),far,edge(north[2]),far),
    ...north.map(p=>spur(edge(p),far,edge(p),p.z+.813*p.k))
  ]
  function live(q,ratio,off=0){
    const x=q.x+q.dx*ratio-off*q.dz/q.length,z=q.z+q.dz*ratio+off*q.dx/q.length
    const m=q===links[0]?main.y:q===links[1]?level(2,19):mix(level(2,19),north[links.indexOf(q)-2].y,ratio)
    return [x,m+.053,z]
  }
  function carve(y,x,z){
    const turn=x<start&&z>near
    const gap=turn?Math.abs(Math.hypot(x-start,z-near)-r):
      Math.min(Math.hypot(x-limit(x,start,end),z-line),Math.hypot(x-west,z-limit(z,far,near)))
    const crownLevel=crown(limit(z,far,line))
    if(gap<1.479)y=mix(y,crownLevel-(cut?0:.045),fade(1.479-gap,.796))
    for(const q of links){
      const t=limit(((x-q.x)*q.dx+(z-q.z)*q.dz)/(q.length**2),0,1)
      const [u,v,w]=live(q,t)
      const d=Math.hypot(x-u,z-w)
      if(d<1.139)y=mix(y,v-(cut?0:.045),fade(1.139-d,.598))
    }
    return y
  }
  return {middle,runs,links,live,carve,length,near,west,line,r,far,start}
}
const roads=[makeRoad(false),makeRoad(true)]
export const serviceRoad=cut=>roads[cut?1:0]
export function arrayTerrain(cut=false){
  const positions=flats(cut),road=serviceRoad(cut)
  return (x,z)=>{
    const a=natural(2,x/14+.02,z/11-.05)
    // 风蚀沟穿过检修道前缘，朝左上游收窄，留下两道外伸的阶地。
    const strata=ridge(.814*x+.195*z,.675*z)
    const grit=.375*Math.sin(x*1.71+z*.379)+.166*Math.sin(z*3.59-.47*x)
    const mesa=.44+.381*a+.272*strata+.056*grit+.121*Math.sin(.6*z+.246*x)
    const brow=road.line+.933+.624*Math.sin(x*.596+.29)+.271*Math.cos(x*1.096)+.526*strata
    const head=z-brow+fade(-x-3,4)*Math.min(5.4,-x*.827)+.274*grit
    const cliff=fade(head,1.326+.402*grit)
    const shelves=fade(head-2.52-.607*strata,1.183)
    const wash=limit(1-Math.abs(x+10.681+2.406*Math.sin(z*.683))*.532,0,1)
    const outcrop=fade(Math.abs(x+9.66)-16.12,.918)*fade(-z-1.375,4.36)
    let y=mesa-cliff*(1.06-.37*strata)-.831*shelves+outcrop*(.589+.327*strata)
    y+=.734*fade(1.652-z,4.236)*fade(x-4.644,2.076)*fade(11.166-x,2.124)
    y-=.791*wash*wash
    if(!cut){
      // 观测场在宽缓冲积扇上。检修道前是一条蜿蜒的干河，短沟从南侧向河床汇合。
      const stone=fold(.246*x+.042*z,.386*z+4.52)
      const wind=fold(.408*x-.044*z,.111*x+1.13*z)
      const ripple=.044*fold(.931*x,2.318*z-.463*x)+.028*fold(1.64*x,3.22*z)
      const bed=6.74+.593*Math.sin(.488*x+.319)+.317*stone+.089*wind
      const cross=Math.abs(z-bed)
      const branch=Math.abs(x+7.384+.518*z+1.52*Math.sin(.431*z)+.33*stone)
      const depth=1-fade(cross,1.361+.161*stone)
      const minor=(1-fade(branch,1.282))*fade(z-5.678,2.71)
      const washout=Math.max(depth*.616,minor*.434)
      const relief=.188*stone+.074*wind+ripple+.291*fold(.086*x,.101*z)
      y=.653+relief-.145*fade(z+12,10)-washout-.615*fade(z-4.951-.227*(stone+wind*.4),1.692)
      y+=fade(Math.abs(x-3)-11.4,6.381)*(.42+.35*stone)+.38*fade(z-8.631,1.397)
    }
    y=road.carve(y,x,z)
    for(const p of positions){
      const u=(x-p.x)/p.k,v=(z-p.z)/p.k
      const broad=Math.hypot(u,v)-1.844
      const apron=Math.max(Math.abs(v-.814)-.614,Math.abs(u-1.89)-.823)
      const taper=Math.min(broad,apron)
      y=mix(y,p.y+(cut?.053:0),fade(1.321-taper,cut?.911:.625))
    }
    return Math.max(base+.218,y)
  }
}
