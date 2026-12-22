// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 同一条山系经过雪线、海湾和风蚀台地。近站取自实地测窗，站间按分水岭衔接。
// 地表与轨道分开，遇到海湾时让河床从桥下穿过。
import {province,ravines,apron,gullies} from './watershed.mjs'
import {traceContours,altitude,clips} from './altitude.mjs'
import {limit,mix,smooth} from './kinetics.mjs'
import {stations,railZ,trackHeight,ocean,lookout,strait,shoal,waypoints,dishes,plain,inspection,heading} from './corridor.mjs'
import {snow,harbor,flats} from './architecture/landmarks.mjs'
export {railZ,stations}

export const gridSize=400
const {sin,cos,exp,hypot,abs}=Math
const rise=(a,b,v)=>smooth((v-a)/(b-a))
const sq=v=>v*v
let map

// u、v 是沿地面向东、向南的局部实地坐标。测框外 15% 过渡到大比例尺山脊。
function windowAt(i,x,z){
  const {x:a,z:b,w,d,span,low}=clips[i]
  return altitude(i,(x-a)/w,(z-b)/d)*span+low
}
const west=lookout,primary=flats(false)[0]
const spurs=inspection.flatMap(path=>path.slice(1).map(([b,t],i)=>{
  const [a,s]=path[i]
  return [a,s,b-a,t-s,1/(sq(b-a)+sq(t-s))]
}))
function service(x,z){
  let dist=1
  for(const [a,b,u,v,scale] of spurs){
    const f=limit(((x-a)*u+(z-b)*v)*scale,0,1)
    dist=Math.min(dist,sq(x-a-u*f)+sq(z-b-v*f))
  }
  return Math.sqrt(dist)
}

function highland(x,z,h){
  const dx=x-west.x,dz=z-west.z,u=dx/west.k,v=dz/west.k
  const k=Math.hypot(u/14.4,v/10.84)
  if(k<1){
    const y=windowAt(0,u,v)
    const out=west.top-.046+(y-snow.peak)*.018
    h=mix(h,out,(1-rise(.365,.994,k))*.939)
  }
  const terrace=Math.max(Math.abs(u)/3.75,Math.abs(v+.391)/1.697)
  return mix(h,west.top-.008,1-rise(.978,1.66,terrace))
}
function harbour(x,z,h){
  const a=(x-strait.gate)/strait.scale
  const b=(z-strait.line)/strait.scale+harbor.line
  const frame=clips[1],near=Math.max(abs(a-frame.x)/frame.w,abs(b-frame.z)/frame.d)
  if(near<1){
    const wet=ocean+(windowAt(1,a,b)-harbor.water)*.038
    const strength=(1-rise(.538,1,near))*(1-rise(.266,.383,abs(x)))
    h=mix(h,wet,strength)
  }
  const channel=Math.abs(x+.019*sin(29*z)+.008*sin(52*z))
  const mouth=.062+.072*rise(-.032,.319,z)
  const path=1-rise(mouth-.044,mouth+.043,channel)
  return mix(h,ocean-.077,path*rise(-.048,.084,z))
}
function mesa(x,z,h){
  const {x:a,z:b,k}=dishes[0]
  const u=(x-a)/k+primary.x,v=(z-b)/k+primary.z
  const near=Math.max(Math.abs(u+1.16)/18.32,Math.abs(v-.832)/14.31)
  if(near<1){
    const y=windowAt(2,u,v)
    h=mix(h,plain+(y-primary.y)*.091,1-rise(.45,1,near))
  }
  return h
}
const apronStart=inspection[0][0],apronEnd=inspection[0][1],rampHead=trackHeight(apronStart[0])+.005
function foundation(x,z,h){
  // 站坪在轨道开挖、平滑之后单独压实。临站处给检修道留一段与路面同坡的短基。
  if(z<.062&&z>-.239&&x>-.284&&x<.231){
    for(const p of shoal){
      const t=Math.max(abs(x-p.x),abs(z-p.z))
      h=mix(h,p.y,1-rise(1.324*p.k+.012,3.126*p.k+.033,t))
    }
  }
  if(z>-.055&&z<.074&&x>.029&&x<.141){
    // 前端托座和斜行梯下方让出一道路堑，塔身周围的台地保持水平。
    const [a,b]=waypoints
    const t=limit((z-a[2])/(b[2]-a[2]),0,1)
    const off=abs(x-mix(a[0],b[0],t))
    const slot=(1-rise(.018,.04,off))*rise(-.055,-.036,z)*(1-rise(.037,.069,z))
    h=mix(h,Math.min(h,mix(a[1],b[1],t)-.041),slot)
  }
  if(x<-.309&&x>-.474&&z<-.162&&z>-.324){
    const t=hypot(x-west.x-snow.mast.x*west.k,z-west.z-snow.mast.z*west.k)
    h=mix(h,west.top-.005,1-rise(.018,.048,t))
  }
  if(z<=-.582||z>=-.15||x<=.241||x>=.829)return h
  const ramp=limit((z-apronEnd[1])/(apronStart[1]-apronEnd[1]),0,1)
  const road=mix(plain,rampHead,ramp)
  const weight=(1-rise(.014,.037,service(x,z)))*(1-rise(-.161,-.15,z))
  h=mix(h,road,weight)
  for(const p of dishes){
    const u=(x-p.x)/p.k,v=(z-p.z)/p.k
    const r=Math.min(hypot(u,v),Math.max(abs(v-.815)+1.416,abs(u-1.907)+.923))
    h=mix(h,plain,1-rise(2.47,3.731,r))
  }
  for(let i=0;i<2;i++){
    const p=dishes[i],t=hypot(x-p.x-4.56*p.k,z-p.z+.726*p.k)
    h=mix(h,plain,1-rise(.014,.028,t))
  }
  return h
}

function survey(x,z,normal,center,level){
  const natural=province(x,z)
  let h=natural
  if(x<-.137)h=highland(x,z,h)
  if(x>-.392&&x<.388)h=harbour(x,z,h)
  if(x>.08)h=mesa(x,z,h)
  const u=abs(x),d=(z-center)*normal
  const quay=rise(.152,.225,u)
  const bed=mix(ocean-.021,level,quay)
  const front=rise(-.039,.04,d)
  const spread=mix(.139,.118,front)
  const exit=rise(.816,.896,u)
  // 河口坡脚保留几道不规则水道，不在桥头留下同心圆台。
  const channel=sin(113*x+19*z+sin(59*z))*.0068+sin(54*x-48*z)*.015+cos(188*z+33*x)*.004
  const brine=rise(.052,.194,d)*(1-rise(.24,.446,u))
  h=mix(bed,h,rise(.025,spread+.034,abs(d)+brine*channel))
  if(u>.786)h=mix(h,Math.max(h,.455-.134*rise(.044,.132,abs(d))),exit*(1-rise(.047,.157,abs(d))))
  if(d>0){
    h=Math.min(h,bed+.059+.669*d+3.645*d*d)
    h-=.077*rise(.166,.476,d)
    h+=brine*(channel*1.282-.014)*rise(.074,.128,h)
  }
  // 不把一条等高带压平。仅在后排远山上收束过大的高度。
  if(h>.798)h=.798+.173*Math.tanh((h-.798)/.229)
  return apron(x,z,limit(h,ocean,.942),natural)
}

function diffuse(q,threshold){
  return Math.sign(q)*Math.max(0,Math.abs(q)-threshold)
}
export function region(){
  if(map)return map
  const n=gridSize,stride=n+1,heights=new Float32Array(stride*stride)
  for(let j=0;j<=n;j++){
    const x=2*j/n-1,z=railZ(x),bed=trackHeight(x)-.012
    const factor=cos(heading(x))
    for(let i=0;i<=n;i++)heights[i*stride+j]=survey(x,2*i/n-1,factor,z,bed)
  }
  // 去掉小于图幅一笔的折角，保住站坪和路床。
  const blur=(src,to,gap)=>{
    for(let i=2;i<n-1;i++)for(let j=2;j<n-1;j++){
      const k=i*stride+j
      to[k]=(6*src[k]+4*(src[k-gap]+src[k+gap])+src[k-2*gap]+src[k+2*gap])/16
    }
  }
  ravines(heights,n)
  const buf=heights.slice()
  blur(heights,buf,1);blur(buf,heights,stride)
  // 软化过陡的局部尖角，让堆积坡向谷底流动。建筑和道床稍后统一落座。
  const rim=heights.slice()
  for(let round=0;round<9;round++){
    for(let i=2;i<n-1;i++)for(let j=2;j<n-1;j++){
      const k=i*stride+j
      const h=heights[k],threshold=(j>n*.664?.0231:.0106)
      const transfer=diffuse(heights[k+1]-h,threshold)+diffuse(heights[k-1]-h,threshold)
        +diffuse(heights[k+stride]-h,threshold)+diffuse(heights[k-stride]-h,threshold)
      rim[k]=h+.207*transfer
    }
    heights.set(rim)
  }
  // 只消除最高频率的孤立尖点，保留沿坡起伏的细支流。
  gullies(heights,n)
  ravines(heights,n)
  // 同一列格点共用轨道朝向、道床高度和进洞系数。
  for(let j=0;j<=n;j++){
    const x=2*j/n-1,track=railZ(x),normal=cos(heading(x))
    const level=mix(ocean,trackHeight(x)-.012,rise(.152,.225,abs(x)))
    const cut=1-rise(.782,.862,abs(x))
    for(let i=0,k=j;i<=n;i++,k+=stride){
      const z=2*i/n-1,d=abs((z-track)*normal)
      // 轨道沿线切削，保留海湾两侧不对称的岩岬。
      const h=mix(heights[k],level,(1-rise(.0215,.047,d))*cut)
      heights[k]=foundation(x,z,Math.max(ocean,h))
    }
  }
  map={heights,lines:new Map()}
  return map
}
export function grade(x,z){
  if(Math.max(Math.abs(x),Math.abs(z))>=1)return province(x,z)
  const {heights}=region(),n=gridSize
  const u=limit((x+1)*n*.5,0,n),v=limit((z+1)*n*.5,0,n)
  const a=Math.min(n-1,Math.floor(u)),b=Math.min(n-1,Math.floor(v))
  const i=a+(n+1)*b
  return mix(mix(heights[i],heights[i+1],u-a),mix(heights[i+n+1],heights[i+n+2],u-a),v-b)
}
export const contours=(n=18)=>traceContours(region(),gridSize,n)
export const stationPoint=(i,project,extra=0)=>{
  const {x,z,level}=stations[i]
  return project(x,z,level+extra)
}

// 小比例尺下只保留每站有辨识度的结构。图标轮廓不随视角倒转。
export const signs=[
  // 单穹顶、环窗、侧边站房和风杆。缝口即使缩到 16 像素也留一道明暗。
  'M2 27H30V30H2ZM4 19H20V25H4ZM4 15H20V17H4ZM3 13A9 9 0 0 1 10 4V13ZM12 4A9 9 0 0 1 21 13H12ZM22 13H26V6H28V13H30V17H22ZM22 19H30V25H22Z',
  // 塔针和弧梁分成两道。小图保留桥面下方的水道。
  'M1 21Q4 18 16 16T27 13Q32 15 27 18L2 24ZM5 24H8V29H5ZM13 22H16V29H13ZM22 20H26V29H22ZM18 13V6H20V2H22V6H24V12ZM25 11V7H28V11ZM9 15V10H12V14Z',
  // 两面反射盘同时朝左上方。小盘保留倾角与基座，省去馈源支架。
  'M6 15L26 3C28 15 18 22 6 15ZM13 8L10 4L12 2L15 7ZM10 1A2.5 2.5 0 1 0 10.1 1ZM15 19H19L24 26H28V29H11V26H13ZM3 23L11 18Q13 25 6 25L7 27H9V29H2V27H4Z'
]
export const seal=i=>'<svg aria-hidden="true" viewBox="0 0 32 32" fill="currentColor"><path d="'+signs[i]+'"/></svg>'

// 热身线程只交接原始测点，不把整张三角网或使用状态带到另一个画面。
export const measuredRegion=()=>map?.heights
export function receiveRegion(heights){
  if(!map&&heights instanceof Float32Array&&heights.length===(gridSize+1)**2)
    map={heights,lines:new Map()}
}
