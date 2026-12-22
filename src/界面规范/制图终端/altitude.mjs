// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 每块实地用同一个测框取样，剖面和纸上等高线保留削坡、海床及台座整平。
// 地图上的高度是各站的相对值。场景在剖切成等距板材以前从这些曲面获得高度。
import {limit} from './kinetics.mjs'
import {resolution,interpolate} from './natural.mjs'
import {snowHeight,coastHeight,arrayTerrain,harbor} from './architecture/landmarks.mjs'
export {resolution}
const cache=new Map()
export const clips=[
  {x:-.721,z:.59,w:12.522,d:7.583,low:-3.744,span:12.02,read:snowHeight},
  {x:-14.487,z:-10.724,w:33.492,d:23.946,low:-2.051,span:12.18,read:coastHeight},
  {x:-2.237,z:1.37,w:18.819,d:14.876,low:-2.222,span:4.453,read:arrayTerrain()}
]
export const bayLevel=(harbor.water-clips[1].low)/clips[1].span
export function relief(site,frame=clips[site]){
  if(cache.has(frame))return cache.get(frame)
  const {x,z,w,d,low,span,read}=frame
  const heights=new Float32Array((resolution+1)**2)
  for(let j=0,k=0;j<=resolution;j++)for(let i=0;i<=resolution;i++){
    const y=read(x+(i*2/resolution-1)*w,z+(j*2/resolution-1)*d)
    heights[k++]=limit((y-low)/span,.004,1.069)
  }
  const model={heights,site,lines:new Map()}
  cache.set(frame,model)
  return model
}
export const altitude=(site,x,z)=>interpolate(relief(site).heights,x,z)

// 等值线沿格边插值。相邻单元共用边的整数编号，再把短线拼成连续的开放路径或闭环。
// 四条边都穿过等值面的鞍点按单元中心高低配对，以免把两座山接到一起。
export function isolines(site,count=23,closed=false){
  return traceContours(relief(site),resolution,count,closed)
}

export function traceContours(model,resolution,count,closed=false){
  const stride=resolution+1
  const key=closed?-count:count
  if(model.lines.has(key))return model.lines.get(key)
  // 立体套印需要封闭的多边形。只封闭最外的一圈格点，不改动共享的地面数据。
  const aperture=closed?model.aperture:null
  const heights=aperture?new Float64Array(model.heights.length):closed?model.heights.slice():model.heights,levels=[]
  if(closed&&!aperture)for(let i=0;i<stride;i++){
    heights[i]=heights[resolution*stride+i]=heights[i*stride]=heights[i*stride+resolution]=0
  }
  for(let j=1;j<=count;j++){
    const h=model.levels?model.levels[j-1]:j/count,segments=new Map()
    // 圆形印版先在测区边界截断等高面。沿被截断的网格边插值，保留原始高程表。
    if(aperture)for(let k=0;k<heights.length;k++){
      heights[k]=Math.min(model.heights[k],h+aperture[k])
    }
    const link=(a,b)=>{
      if(!segments.has(a))segments.set(a,[])
      if(!segments.has(b))segments.set(b,[])
      segments.get(a).push(b);segments.get(b).push(a)
    }
    for(let row=0;row<resolution;row++)for(let col=0;col<resolution;col++){
      const i=row*stride+col
      const a=heights[i],b=heights[i+1],c=heights[i+stride+1],d=heights[i+stride]
      const aa=a>h,bb=b>h,cc=c>h,dd=d>h
      if(aa===bb&&bb===cc&&cc===dd)continue
      const t=i*2,r=t+3,s=t+2*stride,l=t+1
      if(aa!==bb&&bb!==cc&&cc!==dd){
        if(((a+b+c+d)*.25>h)===aa){link(t,r);link(s,l)}
        else{link(t,l);link(r,s)}
      }else{
        let first
        if(aa!==bb)first=t
        if(bb!==cc){if(first===undefined)first=r;else{link(t,r);continue}}
        if(cc!==dd){if(first===undefined)first=s;else{link(first,s);continue}}
        if(aa!==dd)link(first,l)
      }
    }
    const point=id=>{
      const k=id>>>1,vertical=id&1
      const next=k+(vertical?stride:1)
      let t
      if(aperture){
        // 遮罩和高度的数值单位不同。只用二者的交集判定内外。
        // 从内部一端出发，先遇到等高面或圆边就停。内侧陡崖仍按真实标高线性插值。
        const from=heights[k]>h?k:next,to=from===k?next:k
        const a=model.heights[from],b=model.heights[to]
        const contour=b>h?1:(h-a)/(b-a)
        const rim=aperture[to]>0?1:aperture[from]/(aperture[from]-aperture[to])
        const step=Math.min(contour,rim)
        t=from===k?step:1-step
      }else t=(h-heights[k])/(heights[next]-heights[k])
      return [(k%stride+(vertical?0:t))*2/resolution-1,
        (Math.floor(k/stride)+(vertical?t:0))*2/resolution-1]
    }
    const paths=[]
    function walk(from){
      let current=from,last=null
      const path=[]
      while(segments.has(current)){
        const next=segments.get(current)
        path.push(point(current));segments.delete(current)
        const prev=last
        last=current;current=next[0]===prev?next[1]:next[0]
      }
      if(current===from)path.push(path[0])
      if(path.length>1)paths.push(path)
    }
    for(const [key,nodes] of segments)if(nodes.length===1)walk(key)
    while(segments.size)walk(segments.keys().next().value)
    levels.push({h,paths})
  }
  model.lines.set(key,levels)
  return levels
}

// 地形以外的页面也可印制同一份线稿。每张只绘一次，切页时做刚体移动。
export function printMap(canvas,site,options={}){
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const {size=960,color='#18202d',width=1,levels=23,dots=true,accent=false}=options
  canvas.width=canvas.height=size
  ctx.translate(size/2,size/2)
  ctx.scale(size/2,size/2)
  ctx.lineJoin='round';ctx.lineCap='round'
  ctx.strokeStyle=ctx.fillStyle=color
  if(dots){
    const step=1/24
    ctx.globalAlpha=.48
    for(let x=-24;x<=24;x++)for(let z=-24;z<=24;z++){
      const cx=x*step,cy=z*step
      if(x%5===0&&z%5===0){
        ctx.fillRect(cx-.01,cy-.0012,.02,.0024)
        ctx.fillRect(cx-.0012,cy-.01,.0024,.02)
      }else ctx.fillRect(cx-.0021,cy-.0021,.0042,.0042)
    }
  }
  for(const [i,level] of isolines(site,levels).entries()){
    const bold=(i+1)%5===0
    ctx.globalAlpha=bold?.96:.57
    ctx.strokeStyle=accent&&i===8?'#fbe600':color
    ctx.lineWidth=width*(bold?3.45:1.9)/size
    ctx.beginPath()
    for(const path of level.paths){
      ctx.moveTo(...path[0])
      for(let j=1;j<path.length;j++)ctx.lineTo(...path[j])
    }
    ctx.stroke()
  }
  ctx.globalAlpha=1
}

const summits=new Map()
export function summit(site){
  if(!summits.has(site)){
    const {heights}=relief(site)
    let top=0
    for(let i=1;i<heights.length;i++)if(heights[i]>heights[top])top=i
    const x=top%(resolution+1),z=Math.floor(top/(resolution+1))
    summits.set(site,[2*x/resolution-1,2*z/resolution-1])
  }
  return summits.get(site)
}
