// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {smooth,limit,mix} from './kinetics.mjs'
import {ocean,railZ} from './corridor.mjs'

// 全线地表坐标以铁路里程为参照，远山可采到视野之外。可重复的平面噪声只扰动
// 分水岭与海岸线的位置，主要高差来自山脊、支谷、河口和东部被风蚀的阶地。
const field=new Float32Array(257*257)
let seed=5827
for(let j=0;j<256;j++){
  for(let i=0;i<256;i++)field[j*257+i]=(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1
  field[j*257+256]=field[j*257]
}
field.set(field.subarray(0,257),256*257)
const {abs,sin,cos,max,min,floor,exp}=Math
const step=(a,b,x)=>smooth((x-a)/(b-a))
const sq=x=>x*x
function noise(x,z){
  const a=floor(x),b=floor(z),i=(a&255)+(b&255)*257
  const u=x-a,v=z-b,s=u*u*(3-2*u),t=v*v*(3-2*v)
  return mix(mix(field[i],field[i+1],s),mix(field[i+257],field[i+258],s),t)
}
const crest=(v,d)=>max(0,1-abs(v)/d)
function drumlin(x,z){
  const a=noise(x*2.44+18,z*3.2-7)
  const b=noise(z*6.4+77-x*4.1,x*6.8+48+z*2.8)
  return a*.085+b*.031+.011*noise(24*x,19*z+10)
}
// 陡峻的西侧峰列沿两条近似平行的断裂生长，谷底留出大片明面。
// 东端是受横向冲沟切过的三道台阶。在海湾处，两岸向背风坡收拢。
export function province(x,z){
  const a=x+drumlin(x,z)*.71,b=z+drumlin(z+.39,-x-.765)*.67
  const u=a+.41*b,v=b-.3*a
  const r1=abs(noise(3.7*u+67,2.71*v+45)),r2=abs(noise(7.36*a-11,8.9*b-28))
  const r3=abs(noise(15.132*u-7,11.6*v+51)),r4=abs(noise(32.6*a+29,20.7*b+11))
  const storm=.132*(.52-r1)+.074*(.5-r2)+.044*(.58-r3)+.023*(.5-r4)
  const shelf=step(.26,-.649,b)
  const alpine=.154+.163*shelf+.121*noise(1.9*a+72,2.4*b+39)
      +.247*crest(b+.711-.154*sin(a*5.7),.298)
      +.128*crest(a+.955+b*.36,.18)
      +.127*crest(b+.411+.204*a,.271)
      +.141*crest(a+.36+.101*sin(3.4*b),.257)
  const snow=alpine+storm*(1.11+.282*shelf)-.088*crest(b+.496-a*.132,.087)
  const terr=noise(a*3.79,b*2.065)
  const gully=abs(noise(2.415*a+6.98,2.168*b+86)+.068*noise(21*a,18*b))
  const east=.201+.036*terr+.152*shelf+.084*step(.106,.146,gully)
     +.064*step(.312,.351,gully)+.053*step(.48,.526,gully)+.271*storm
     +.103*crest(a-.983-.156*b,.148)
  let level=mix(snow,east,step(-.148,.228,a))
  level+=.038*noise(a*11+19,b*4+17)+.014*noise(53*a+8,42*b)
  const mouth=max(.054,.126+.099*b)
  const drift=abs(a-.097*sin(3.48*b)+.027*sin(12*b))-.041*r4
  const channel=(1-step(mouth-.021,mouth+.193,drift))*step(-.89,.14,b)
  level=mix(level,ocean-.058,channel)
  // 向外海依次伸出两个岩岬。左岸较破碎，右岸是平坦的台地前缘。
  const cape=abs(a)-.13*r4-.035*noise(47*a,28*b)
  const shore=.097+.198*step(.24,.521,cape)+.232*step(.585,1.266,cape)+.054*sin(15*a+6*b)
    +.034*noise(9*a,14*b)+.163*exp(-sq((a-.492)/.092))+.157*exp(-sq((a+.64)/.172))
  const delta=shore-b
  level=mix(ocean-.026,level,step(-.065,.196,delta))
  level+=.092*step(.016,.113,delta)*(1-step(.11,.248,delta))
  return limit(level,ocean,1.115)
}

// 一次汇流：按陡降方向把每个格点交给一个更低的邻点。从分水岭向下
// 走拓扑顺序，在支流交会后加深沟槽。桥下水位、轨槽和机房的整平留给施工层。
export function ravines(data,n){
  const stride=n+1,count=stride*stride
  const next=new Int32Array(count),inputs=new Uint8Array(count)
  const flow=new Float32Array(count),run=new Float32Array(count),drop=new Float32Array(count)
  const queue=new Uint32Array(count)
  const around=[-stride-1,-stride,-stride+1,-1,1,stride-1,stride,stride+1]
  next.fill(-1)
  for(let i=1;i<n;i++)for(let j=1;j<n;j++){
    const k=i*stride+j,h=data[k]
    if(h<=ocean+.001)continue
    let grade=0,out=-1
    for(let p=0;p<8;p++){
      const t=k+around[p]
      const slope=(h-data[t])*(p===0||p===2||p===5||p===7?.70710678:1)
      if(slope>grade){grade=slope;out=t}
    }
    flow[k]=1
    if(out>=0){next[k]=out;inputs[out]++;drop[k]=grade}
  }
  let head=0,tail=0
  for(let k=0;k<count;k++)if(!inputs[k]&&next[k]>=0)queue[tail++]=k
  while(head<tail){
    const k=queue[head++],t=next[k]
    const g=step(.00032,.0231,drop[k])
    run[k]=min(.048,.0086*(Math.sqrt(flow[k])-.81))*(.25+.75*g)
    if(t>=0){flow[t]+=flow[k];if(!--inputs[t])queue[tail++]=t}
  }
  for(let j=2;j<n-1;j++){
    const x=j*2/n-1,track=railZ(x)
    for(let i=2;i<n-1;i++){
      const k=i*stride+j,z=i*2/n-1
      const coverage=step(.042,.113,abs(z-track))*step(.1,.21,data[k])
        *(1-step(.85,1,max(abs(x),abs(z))))
      const nearby=(run[k-1]+run[k+1]+run[k-stride]+run[k+stride])*.25
      data[k]=max(ocean,data[k]-(.64*run[k]+.83*nearby)*coverage)
    }
  }
}

export function apron(x,z,level,natural){
  const far=step(.79,1,max(abs(x),abs(z)))
  return far?mix(level,natural,far):level
}

// 计算地面切线和小地形的凹凸。独立的金属与玻璃构件继续使用自身的面法线。
export function reliefNormals(v,cols,rows,lift){
  const out=new Int8Array(v.length)
  const stride=(cols+1)*4
  for(let i=0;i<=rows;i++)for(let j=0;j<=cols;j++){
    const k=stride*i+4*j
    const l=j?k-4:k,r=j<cols?k+4:k,a=i?k-stride:k,b=i<rows?k+stride:k
    const u=lift*(v[l+1]-v[r+1])/(v[r]-v[l])
    const w=lift*(v[a+1]-v[b+1])/(v[b+2]-v[a+2])
    const length=127/Math.sqrt(1+u*u+w*w)
    out[k]=Math.round(u*length);out[k+1]=Math.round(length);out[k+2]=Math.round(w*length)
    const concavity=(v[l+1]+v[r+1]+v[a+1]+v[b+1])*.25-v[k+1]
    out[k+3]=Math.round(127*limit(concavity*44,-1,1))
  }
  return out
}
// 以较长的斜坡为方向场。栅格节点存一组沿坡向延伸的沟纹，每个小区
// 混合四角的方向与相位，再让下一层细沟沿上一层的新坡降排布。
export function gullies(heights,n){
  const stride=n+1,slope=new Float32Array(heights.length)
  const xAxis=new Float32Array(heights.length),zAxis=xAxis.slice(),offset=xAxis.slice()
  const square=t=>t*t
  for(const cell of [27,13,7]){
    const pad=Math.ceil(cell*.28)
    for(let v=0;v<=n;v+=cell)for(let u=0;u<=n;u+=cell){
      const k=u+v*stride
      const dx=heights[k+min(n-u,pad)]-heights[k-min(u,pad)]
      const dz=heights[k+min(n-v,pad)*stride]-heights[k-min(v,pad)*stride]
      const len=Math.hypot(dx,dz)
      if(len<.00001){xAxis[k]=zAxis[k]=0;continue}
      const frequency=(9.7+noise(11+u,19+v)*3.046)/cell
      xAxis[k]=-dz*frequency/len
      zAxis[k]=dx*frequency/len
      offset[k]=12.712*noise(u-7.31,v+11.7)
    }
    slope.set(heights)
    const margin=n-n%cell
    for(let j=2;j<margin-2;j++){
      const x=2*j/n-1,track=railZ(x)
      const a=j-j%cell,u=(j-a)/cell,hu=smooth(u)
      const west=1-.55*step(.053,.633,x)
      for(let i=2;i<margin-2;i++){
        const z=2*i/n-1
        const k=j+i*stride,h=heights[k],d=abs(z-track)
        if(d<.065||h<.117)continue
        const dx=heights[k+1]-heights[k-1],dz=heights[k+stride]-heights[k-stride]
        const grade=step(.004,.042,Math.sqrt(square(dx)+square(dz)))
        const weight=grade*west*step(.081,.173,h)*step(.065,.161,d)
          *(1-step(.785,.963,max(abs(x),abs(z))))
        if(weight<.01)continue
        const b=i-i%cell,v=(i-b)/cell,hv=smooth(v)
        const core=a+b*stride
        let hx=0,hz=0
        for(let m=0;m<4;m++){
          const p=(m&1)*cell,q=(m>>1)*cell,center=core+p+q*stride
          const fall=(p?hu:1-hu)*(q?hv:1-hv)
          const t=xAxis[center]*(j-a-p)+zAxis[center]*(i-b-q)+offset[center]
          hx+=cos(t)*fall;hz+=sin(t)*fall
        }
        const bough=hx/Math.sqrt(.089+hx*hx+hz*hz)
        slope[k]=max(ocean,h+weight*(.00117*cell)*(.545-Math.sqrt(.5+.5*bough)))
      }
    }
    heights.set(slope)
  }
}
