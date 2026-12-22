// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 相邻测窗共用的基岩纹理。二维三角格的三个角点在同一块缓冲区。
// 角点梯度成对出现，沿分水岭扭曲采样，避免露出规则的方格和横波。
const grad=new Float32Array(256*256*2)
let seed=192741
for(let k=0;k<grad.length;k+=2){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  const a=seed*Math.PI/2147483648
  grad[k]=Math.sin(a);grad[k+1]=Math.cos(a)
}
function contribution(i,j,x,z){
  const q=.5-x*x-z*z
  if(q<=0)return 0
  const k=((i&255)+((j&255)<<8))*2
  const r=q*q
  return r*r*(x*grad[k]+z*grad[k+1])
}
const k=.3660254037844386,r=.21132486540518713
export function fold(x,z){
  const d=(x+z)*k
  const i=Math.floor(x+d),j=Math.floor(z+d),u=(i+j)*r
  const a=x-i+u,b=z-j+u
  const p=+(a>b),q=1-p
  return 79*(contribution(i,j,a,b)+contribution(i+p,j+q,a-p+r,b-q+r)+
    contribution(i+1,j+1,a-1+2*r,b-1+2*r))
}

// 顺着倾斜的节理刻入两组裂隙。小尺度断面保留硬边，山脊本身保持连续。
export function schist(x,z){
  const u=x-.626*z,v=z+.429*x
  const seam=fold(.395*u+.13,.188*v+4.986)
  const turn=fold(.179*x-5,.357*z)
  const r=fold(.987*u+.52*turn,.363*v-.146*seam)
  const p=fold(u*2.091-.252*seam,.956*v-.163)
  return .731*seam-.322*Math.abs(r)+.139*p+.182*turn+.077*fold(3.98*u+.066,1.24*v+1.362)
}
