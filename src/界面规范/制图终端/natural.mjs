// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 生成建筑选址以前的基岩。场地整平、开挖由 architecture/landmarks.js 统一处理。
import {limit,smooth,mix} from './kinetics.mjs'

export const resolution=128
const stride=resolution+1
const cache=new Map()
const elevations=[
  // 山峰串成折线状分水岭，左边保留河谷。
  [[.24,-.24,.27,.44,.74],[-.43,-.58,.59,.24,.64],[-.56,-.02,.22,.43,.36],[.05,.26,.4,.21,.51],[.63,.08,.22,.52,.75],[-.59,.55,.44,.22,.48],[.29,.59,.31,.22,.31]],
  // 海岸以长岛和低矮的环礁构成，中间的低处是水面。
  [[-.61,-.41,.28,.53,.71],[.18,-.48,.66,.24,.56],[.75,-.31,.19,.44,.62],[.41,.03,.29,.35,.73],[.64,.64,.24,.41,.64],[-.78,.56,.26,.32,.44],[-.17,.28,.31,.12,.26]],
  // 赤沙台地，有明显的陡边和平顶。
  [[.41,.15,.27,.65,.88],[-.42,-.38,.41,.32,1.05],[.27,-.36,.5,.22,.72],[-.23,.64,.61,.21,.74],[-.53,.18,.29,.19,.38],[.8,-.69,.25,.22,.51]]
]

function noiseTable(seed){
  const lattice=new Float32Array(65*65)
  for(let i=0;i<lattice.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    lattice[i]=seed/4294967296-.5
  }
  return (x,z)=>{
    const a=Math.floor(x),b=Math.floor(z)
    const t=smooth(x-a),v=smooth(z-b),i=(a&63)+(b&63)*65
    return mix(mix(lattice[i],lattice[i+1],t),mix(lattice[i+65],lattice[i+66],t),v)
  }
}

function relief(site){
  if(cache.has(site))return cache.get(site)
  const noise=noiseTable([6127,1533,7162][site])
  const peaks=elevations[site],heights=new Float32Array(stride*stride)
  for(let j=0,k=0;j<=resolution;j++)for(let i=0;i<=resolution;i++){
    const x=i*2/resolution-1,z=j*2/resolution-1
    const u=x+.165*noise(8+z*4,x*3)+.05*noise(x*9,z*7)
    const v=z+.19*noise(6+x*4,z*2)+.06*noise(x*6,z*6)
    let h=0
    for(let n=0;n<peaks.length;n++){
      const [a,b,w,d,f]=peaks[n]
      const c=(u-a)/w,y=(v-b)/d
      h+=f*Math.exp(-(c*c+y*y))
    }
    const rough=noise(u*6+4,v*6+9)*.31+noise(u*13,v*14)*.158+noise(x*25,z*25)*.061+noise(x*52,z*48)*.024
    if(site===0){
      h=(h+rough)*(.91+.1*Math.cos((u+v)*12))
      h+=.1*Math.max(0,1-Math.abs(noise(u*4,z*3))*3)
    }else if(site===1){
      h=Math.max(.036,h*1.11-.176+rough*.9)
    }else{
      h=smooth(h*.97+rough*.58)*.58+h*.21+rough*.27+.03*Math.sin(v*39+u*13)
    }
    const rim=smooth((1-Math.max(Math.abs(x),Math.abs(z)))*9)
    heights[k++]=.032+limit((h+.027)*(.34+.66*rim),.007,1.08)
  }
  const model={heights}
  cache.set(site,model)
  return model
}

export const natural=(site,x,z)=>interpolate(relief(site).heights,x,z)

export function interpolate(heights,x,z){
  // 最后一行取前一格的右端点。全域挪半个微单位会使测框内每格的角点都偏离实地。
  const u=limit((x+1)*.5,0,1)*resolution
  const v=limit((z+1)*.5,0,1)*resolution
  const a=Math.min(resolution-1,Math.floor(u)),b=Math.min(resolution-1,Math.floor(v))
  const i=a+stride*b,t=u-a
  return mix(mix(heights[i],heights[i+1],t),mix(heights[i+stride],heights[i+stride+1],t),v-b)
}
