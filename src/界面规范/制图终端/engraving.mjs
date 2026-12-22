// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {valleyMesh} from './region-mesh.mjs'
import {stops} from './railway.mjs'
import {lift,ocean} from './corridor.mjs'

// 无 WebGL 时的凹版印刷。在纸上保留更粗的等高线、更浅的坡面和细密的排线。
// 在场景静止时整张休眠。仅有转动、变焦或行车才重新过一遍三角形。
let source,points,image,depth
function buffers(ctx,w,h){
  if(image?.width===w&&image.height===h)return
  image=ctx.createImageData(w,h)
  depth=new Float32Array(w*h)
}

function shade(v,i,j,k){
  const a=v[j]-v[i],b=(v[j+1]-v[i+1])*lift,c=v[j+2]-v[i+2]
  const d=v[k]-v[i],e=(v[k+1]-v[i+1])*lift,f=v[k+2]-v[i+2]
  const x=b*f-c*e,y=c*d-a*f,z=a*e-b*d
  const length=Math.sqrt(x*x+y*y+z*z)||1
  return ((.74*y-.58*x-.356*z)*(y<-.000000001?-1:1))/length
}
const shades=[
  [135,151,161,66],[30,36,41,14],[252,216,6,26],[208,214,216,45],[18,34,47,23]
]

export function engraving(ctx,w,h,params,cam){
  ctx.clearRect(0,0,w,h)
  if(!source){
    source=valleyMesh(true,true)
    points=new Float32Array(source[0].length)
  }
  buffers(ctx,w,h)
  const [v,t,end,shuttle]=source
  if(shuttle.update(params.train??stops[params.site]))v.set(shuttle.vertices,shuttle.offset/4)
  const out=image.data,fadeMask=frameMask(w,h)
  out.fill(0)
  depth.fill(-5)
  for(let i=0;i<v.length;i+=4){
    const q=cam.project(v[i],v[i+2],v[i+1])
    const s=1/(1-.17*q.depth)
    points[i]=q.x*w-.5;points[i+1]=q.y*h-.5
    points[i+2]=q.depth*s;points[i+3]=v[i+1]*s
  }

  const line=Math.max(.58,(params.stroke||1)*.76)
  const pitch=Math.max(4,Math.round(7*line))
  for(let n=0;n<end;n+=3){
    const a=t[n]*4,b=t[n+1]*4,c=t[n+2]*4
    const x0=points[a],y0=points[a+1],x1=points[b],y1=points[b+1],x2=points[c],y2=points[c+1]
    const l=Math.max(0,Math.ceil(Math.min(x0,x1,x2))),r=Math.min(w-1,Math.floor(Math.max(x0,x1,x2)))
    if(l>r)continue
    const u=Math.max(0,Math.ceil(Math.min(y0,y1,y2))),d=Math.min(h-1,Math.floor(Math.max(y0,y1,y2)))
    if(u>d)continue
    const divisor=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)
    if(Math.abs(divisor)<1e-6)continue
    const ux=(y2-y0)/divisor,uy=(x0-x2)/divisor,vx=(y0-y1)/divisor,vy=(x1-x0)/divisor
    const z=points[a+2],hu=points[b+2]-z,hv=points[c+2]-z
    const level=points[a+3],du=points[b+3]-level,dv=points[c+3]-level
    const mid=(v[a+1]+v[b+1]+v[c+1])/3
    const ha=du-.17*hu*mid,hb=dv-.17*hv*mid
    const rise=18*(Math.abs(ha*ux+hb*vx)+Math.abs(ha*uy+hb*vy))*(1-.17*z/(1+.17*z))+.000001
    const mark=v[a+3],material=mark>=2
    const ink=material?shades[mark-2]:null
    const light=shade(v,a,b,c)
    const intensity=ink?ink[3]*light:0
    const dry=206+39*light
    for(let y=u;y<=d;y++){
      let s=(l-x0)*ux+(y-y0)*uy,q=(l-x0)*vx+(y-y0)*vy
      let at=y*w+l
      for(let x=l;x<=r;x++,at++,s+=ux,q+=vx){
        if(s<-.00001||q<-.00001||s+q>1.00001)continue
        const dz=z+hu*s+hv*q
        if(dz<=depth[at])continue
        depth[at]=dz
        const p=4*at
        let red,green,blue
        if(material){
          red=ink[0]+intensity;green=ink[1]+intensity;blue=ink[2]+intensity
        }else{
          // 深度和高度在透视除法之后插值，再把高度还原到世界坐标。
          const h=(level+du*s+dv*q)/(1+.17*dz)
          const hatch=(x+y)%pitch===0
          if(h<=ocean+.011){
            const value=hatch?-18:0
            red=183+value;green=205+value;blue=216+value
          }else{
            const height=h*18,near=Math.round(height)
            const strong=near%4===0
            const delta=Math.abs(height-near)/rise
            const fade=Math.min(1,.35/rise)
            const width=(strong?1.093:.485)*line
            const stroke=Math.min(1,Math.max(0,width+.5-delta))*fade
            const tone=dry-stroke*(strong?149:97)-(hatch&&light<.25?22:0)
            red=tone;green=tone+4;blue=tone+6
          }
        }
        out[p]=red;out[p+1]=green;out[p+2]=blue;out[p+3]=fadeMask[at]
      }
    }
  }
  ctx.putImageData(image,0,0)
}
// 导出线稿与无显卡模式也有同样的纸边。分格依据画幅尺寸固定，
// 旋转时只换地表，格子不会跟着上一帧的山脊一起漂移。
let feather
function frameMask(w,h){
  if(feather?.length===w*h&&feather.width===w)return feather
  const mask=new Uint8Array(w*h),pitch=Math.max(5,Math.min(17,Math.min(w,h)*.013))
  const across=new Float32Array(w),marks=new Float32Array(w),cells=new Int32Array(w)
  const smooth=(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)}
  const hash=(x,y)=>{
    let n=Math.imul(16777619,x)^Math.imul(y,0x26f354b1)
    n=Math.imul(n^(n>>>15),0x2c1b3c6d)
    return ((n^(n>>>11))>>>0)/4294967296
  }
  for(let i=0;i<w;i++){
    const x=Math.abs((i+.5)/w-.5)
    across[i]=(1-.683*smooth(.255,.554,x))*(1-.55*smooth(.326,.529,x))
    const p=(i+.5)/pitch
    cells[i]=Math.floor(p);marks[i]=Math.abs(p-cells[i]-.5)
  }
  for(let j=0;j<h;j++){
    const y=Math.abs((j+.5)/h-.5),p=(h-j-.5)/pitch,cell=Math.floor(p),mid=Math.abs(p-cell-.5)
    const row=1-smooth(.239,.566,y),mist=1-.56*smooth(.272,.528,y)
    for(let i=0,k=j*w;i<w;i++,k++){
      const hard=across[i]*row
      if(hard>.898){mask[k]=255;continue}
      const score=hash(cells[i],cell)
      const amount=smooth(score-.11,score+.11,hard*1.33-.09)
      const grid=Math.max(mid,marks[i]),size=.13+.37*smooth(.12,.93,hard)
      const relief=1-smooth(.41,.895,hard)
      const stamp=(1-smooth(size-.04,size+.019,grid))*(.134+.866*amount)
      const point=(1-smooth(.032,.113,grid))*relief*(1-amount)
      mask[k]=Math.round(255*mist*(1+relief*(stamp+.77*point-1)))
    }
  }
  mask.width=w;feather=mask;return mask
}
