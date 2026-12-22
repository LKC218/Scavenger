// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 时间统一用秒。直接求阻尼振子的解析解，改变目标时保留上一帧的速度。
// 相同的解用于主线程的菜单、工作线程中的展件，以及一次性 Web Animations 曲线。
export class Spring {
  constructor(value=0,hz=4,damping=.68,epsilon=.0005) {
    this.hz=hz
    this.damping=damping
    this.epsilon=epsilon
    this.snap(value)
  }
  get moving(){return this.value!==this.target||this.velocity!==0}
  snap(value=this.target){
    this.target=this.value=value
    this.velocity=0
    return value
  }
  step(dt){
    if(!this.moving||dt<=0)return this.value
    const w=this.hz*2*Math.PI, z=this.damping, a=w*z
    const x=this.value-this.target, v=this.velocity
    let f,g
    if(z<.99999){
      const b=w*Math.sqrt(1-z*z), e=Math.exp(-a*dt)
      f=e*Math.cos(b*dt);g=e*Math.sin(b*dt)/b
    }else if(z>1.00001){
      const b=w*Math.sqrt(z*z-1)
      const one=Math.exp((-a+b)*dt),two=Math.exp((-a-b)*dt)
      f=(one+two)*.5;g=(one-two)/2/b
    }else{
      f=Math.exp(-w*dt);g=dt*f
    }
    const dx=x*f+(v+a*x)*g
    this.velocity=v*f-(a*v+w*w*x)*g
    if(Math.abs(dx)<this.epsilon&&Math.abs(this.velocity)<w*this.epsilon)return this.snap()
    this.value=this.target+dx
    return this.value
  }
}

// 只有实际运动的部件才请求下一帧。通过 draw 返回值决定何时休眠。
export function runner(draw){
  let handle=0,prev=0
  const tick=time=>{
    const dt=Math.min(.08,Math.max(.001,(time-prev)*.001))
    prev=time;handle=0
    if(draw(dt,time)&&!handle)handle=requestAnimationFrame(tick)
  }
  const wake=()=>{
    if(!handle){
      prev=performance.now()
      handle=requestAnimationFrame(tick)
    }
  }
  wake.stop=()=>{cancelAnimationFrame(handle);handle=0}
  return wake
}

// 防止角度跨过北向后多转一整圈。from 与 to 可以是任意累计角度。
export function nearestAngle(from,to,fullTurn=360){
  return to+Math.round((from-to)/fullTurn)*fullTurn
}
export const mix=(a,b,f)=>a+(b-a)*f
export const limit=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
export const smooth=t=>(t=limit(t,0,1),t*t*(3-2*t))
export const resist=(distance,max)=>distance/(1+Math.abs(distance)/max)

function curve(damping,cycles,fallback){
  if(typeof CSS==='undefined'||!CSS.supports('animation-timing-function','linear(0,1)'))return fallback
  const s=new Spring(0,cycles,damping)
  s.target=1
  const stops=Array.from({length:33},(_,i)=>i===32?1:+s.step(i===0?0:1/32).toFixed(5))
  return 'linear('+stops.join(',')+')'
}
export const snap=curve(.6,1.83,'cubic-bezier(.19,.95,.2,1.22)')
export const settle=curve(.76,1.62,'cubic-bezier(.18,.76,.19,1.1)')
export const bounce=curve(.48,2.16,'cubic-bezier(.18,1.48,.32,1)')
export const accelerate='cubic-bezier(.69,.02,.17,1)'
export const glide='cubic-bezier(.16,.92,.22,1)'

// 正式转盘与规范台共享两根指针的固有频率、阻尼及停止阈值。
export function createFieldNeedles(){
  return [new Spring(-52,3.79,.726,.033),new Spring(-53,3.14,.655,.037)]
}
