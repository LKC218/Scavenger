// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {accelerated,camera,lineDrawing} from './relief-render.mjs'
import {measuredRegion,receiveRegion} from './region.mjs'

function createWorker(name){
  return new Worker(new URL('./relief-worker.mjs',import.meta.url),{type:'module',name})

}

// 第一次排出纸面时预印山系。用户先打开地图也可以独立绘制，不等待此任务。
export function preparePaper(jobs,otherwise){
  if(typeof Worker==='undefined'){otherwise();return}
  let print,timeout,done=false
  function stop(){
    if(done)return false
    done=true
    clearTimeout(timeout)
    print?.terminate()
    return true
  }
  const fallback=()=>{if(stop())otherwise()}
  try{
    print=createWorker('地形底印')
    timeout=setTimeout(fallback,5500)
    print.onerror=e=>{e.preventDefault();fallback()}
    print.onmessage=e=>{
      if(!stop())return
      const {stamps,heights}=e.data
      receiveRegion(heights)
      try{
        if(stamps?.length!==jobs.length)return otherwise()
        jobs.forEach(({canvas,opts},i)=>{
          canvas.width=opts.width;canvas.height=opts.height
          canvas.getContext('2d').drawImage(stamps[i],0,0)
        })
      }catch{otherwise()}
      finally{stamps?.forEach(image=>image.close())}
    }
    print.postMessage({paper:jobs.map(job=>job.opts)})
  }catch{fallback()}
}

const options={alpha:true,antialias:true,preserveDrawingBuffer:true,premultipliedAlpha:false,depth:true}

// 仅在已有实时图像、支持异步编译的桌面上尝试。打开任一张表时不等预备线程。
let prepared=false,opened=false
export function prepareRelief(){
  if(prepared)return
  prepared=true
  if(!window.Worker||!window.OffscreenCanvas||!window.requestIdleCallback||
    navigator.hardwareConcurrency<6||matchMedia('(pointer:coarse)').matches)return
  requestIdleCallback(()=>{
    if(document.hidden||opened)return
    try{
      const worker=createWorker('地形预备')
      const timeout=setTimeout(stop,2800)
      function stop(){clearTimeout(timeout);worker.terminate()}
      worker.onerror=e=>{e.preventDefault();stop()}
      worker.onmessage=stop
      worker.postMessage({prime:options})
    }catch{}
  })
}

// 支持时把硬件初始化和绘制留在工作线程。前台只发一帧，等待期间只留最新目标。
// 离线单文件与静态站点共用同一份打包脚本，无需向其他域名请求模型或着色器。
export function createRelief(host,refresh){
  opened=true
  const surface=host.matches('.landform')?'line-map':host.matches('.dial-chart')?'dial':'section'
  let node,engine,mode='line',w=0,h=0,worker,latest=null,waiting=false,driver='main'
  let acknowledge,deadline
  function mount(allow){
    clearTimeout(deadline)
    latest=null;acknowledge=null
    if(worker){worker.terminate();worker=null}
    const canvas=document.createElement('canvas')
    canvas.setAttribute('aria-hidden','true')
    if(node)node.replaceWith(canvas);else host.append(canvas)
    node=canvas
    w=h=0
    const fallback=()=>{
      if(node!==canvas)return
      mount(false)
      refresh()
    }
    if(allow&&canvas.transferControlToOffscreen&&typeof Worker!=='undefined'){
      try{
        worker=createWorker('地形绘制')
        const offscreen=canvas.transferControlToOffscreen()
        waiting=true;latest=null
        // 首帧显卡初始化失败或工作线程无响应时仍能得到同源的排线图。
        deadline=setTimeout(fallback,6100)
        worker.onmessage=e=>{
          if(node!==canvas)return
          if(e.data.fallback){fallback();return}
          if(e.data.frame){
            clearTimeout(deadline)
            if(host.dataset.surface!=='mesh')host.dataset.surface='mesh'
            const painted=acknowledge
            acknowledge=null
            painted?.()
          }
          waiting=false
          if(latest){const fresh=latest;latest=null;post(...fresh)}
        }
        worker.onerror=e=>{e.preventDefault();fallback()}
        const region=surface==='section'?undefined:measuredRegion()
        worker.postMessage({canvas:offscreen,options,region,surface},[offscreen])
        mode='mesh';driver='worker'
        host.dataset.driver=driver
        return
      }catch{
        if(worker){worker.terminate();worker=null}
        if(!canvas.width)return mount(false)
      }
    }
    driver='main';host.dataset.driver=driver
    try{
      const gl=allow?canvas.getContext('webgl2',options):null
      if(gl){
        engine=accelerated(gl,surface)
        mode='mesh'
        canvas.addEventListener('webglcontextlost',e=>{
          e.preventDefault()
          fallback()
        },{once:true})
      }else{
        mode='line'
        const context=canvas.getContext('2d')
        engine=context?lineDrawing(context):()=>{}
      }
    }catch(error){
      if(allow)return mount(false)
      engine=()=>{}
    }
    host.dataset.surface=mode
  }
  function post(job,drawn){
    if(waiting){latest=[job,drawn];return}
    acknowledge=drawn
    waiting=true
    worker.postMessage(job)
  }
  mount(true)
  function paint(params,width,height,budget=1550000,drawn){
    // 无图形加速时，地图停止转动后按更高采样率补印一次，细拉索不会缺段。
    const rest=mode==='line'&&params.region&&!params.terminal&&budget>2500000
    const ratio=Math.min(2,Math.max(rest?1.76:1,devicePixelRatio||1),Math.sqrt(budget/(width*height)))
    const nextW=Math.max(1,Math.round(width*ratio)),nextH=Math.max(1,Math.round(height*ratio))
    const cam=camera(params)
    if(worker)post({width:nextW,height:nextH,params},drawn&&(()=>drawn(cam.project)))
    else{
      if(w!==nextW||h!==nextH){node.width=w=nextW;node.height=h=nextH}
      engine(w,h,rest?{...params,stroke:Math.min(2.3,Math.max(.84,params.sx*w/523))}:params,cam)
      drawn?.(cam.project)
    }
    return cam.project
  }
  return {paint,get mode(){return mode}}
}
