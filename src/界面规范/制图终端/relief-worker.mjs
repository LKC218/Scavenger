// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {accelerated,camera,linkMap} from './relief-render.mjs'
import {region,receiveRegion} from './region.mjs'
import {regionProof} from './region-print.mjs'

// 只在独立的预备线程中链接程序，图纸和顶点等真正打开时才上传。
function prime(options){
  const gl=new OffscreenCanvas(1,1).getContext('webgl2',options)
  const ext=gl?.getExtension('KHR_parallel_shader_compile')
  if(!ext){self.postMessage({finished:true});return}
  const programs=['dial','line-map','section'].map(surface=>linkMap(gl,surface))
  const done=()=>{
    if(!gl.isContextLost()&&programs.some(p=>!gl.getProgramParameter(p,ext.COMPLETION_STATUS_KHR))){
      setTimeout(done,34)
      return
    }
    for(const program of programs)gl.deleteProgram(program)
    self.postMessage({finished:true})
  }
  done()
}
let canvas,render
self.onmessage=e=>{
  try{
    if(e.data.prime)return prime(e.data.prime)
    if(e.data.paper){
      // 只在独立的预印线程中转移缓冲区。图形线程各自持有只读副本。
      const {heights}=region(),stamps=[]
      if(typeof OffscreenCanvas==='function')try{
        for(const opts of e.data.paper){
          const canvas=new OffscreenCanvas(opts.width,opts.height)
          if(!canvas.getContext('2d')||!canvas.transferToImageBitmap)break
          regionProof(canvas,0,opts)
          stamps.push(canvas.transferToImageBitmap())
        }
      }catch{}
      self.postMessage({heights,stamps},[heights.buffer,...stamps])
      return
    }
    if(e.data.canvas){
      if(e.data.region)receiveRegion(e.data.region)
      canvas=e.data.canvas
      canvas.addEventListener('webglcontextlost',ev=>{
        ev.preventDefault()
        self.postMessage({fallback:true})
      },{once:true})
      const gl=canvas.getContext('webgl2',e.data.options)
      if(!gl){self.postMessage({fallback:true});return}
      render=accelerated(gl,e.data.surface)
      self.postMessage({ready:true})
      return
    }
    const {width,height,params}=e.data
    if(width!==canvas.width||height!==canvas.height){canvas.width=width;canvas.height=height}
    render(width,height,params,camera(params))
    self.postMessage({frame:true})
  }catch(error){self.postMessage({fallback:true,message:error.message})}
}
