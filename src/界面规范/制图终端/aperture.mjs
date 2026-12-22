// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 九片直刃光圈。半径以外框为 1，针轴固定在内侧的同一个分度圆上。
// 每一条缝都是相邻孔边的延长线。只转动叶片，轴心不会绕镜筒一起打转。
export const leaves=9
export const arc=2*Math.PI/leaves
export const hub=.906,wide=.736
export const offset=-Math.PI/2+arc*.5
const {sin,cos,acos,sqrt}=Math
const corner=cos(arc*.5)
export const stops=t=>1.4*(22/1.4)**t
export const opening=f=>wide*1.4/f
// 背屏使用光圈优先。以 ƒ/2.8 和 1/500 秒作为相同亮度的参照，取最近的一档快门。
const speeds=[8,10,13,15,20,25,30,40,50,60,80,100,125,160,200,250,320,400,500,640,800,1000,1250,1600,2000]
export function exposureSpeed(f){
  const inverse=500*(2.8/f)**2
  const distance=d=>Math.abs(Math.log2(inverse/d))
  return speeds.reduce((n,s)=>distance(s)<distance(n)?s:n)
}
export const at=(angle,r)=>[r*cos(angle),r*sin(angle)]
// 光轴到刃边的垂距 h 决定九边形的内切圆。刃边必须穿过距离为 hub 的固定支点。
export function blade(radius,index=0){
  const pin=offset+index*arc,h=radius*corner
  const normal=pin-acos(h/hub)
  const angle=normal+Math.PI/2
  const vertex=normal+arc*.5
  const outer=normal+acos(h)
  const free=sqrt(1-h*h)-radius*sin(arc*.5)
  return {pin,angle,vertex,outer,h,free,
    tip:at(vertex,radius),pivot:at(pin,hub),rim:at(outer,1)}
}
export function shutter(t,w,h,x,y){
  const far=Math.hypot(Math.max(x,w-x),Math.max(y,h-y))
  const size=far*1.014/(corner*wide)
  const rise=u=>(u=Math.max(0,Math.min(1,u)),u*u*(3-2*u))
  const fraction=1-rise(t/.315)+rise((t-.376)/.624)
  return {radius:fraction*wide,fraction,size}
}
