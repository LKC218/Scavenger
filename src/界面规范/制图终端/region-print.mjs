// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {engraving} from './engraving.mjs'
import {bay,plotLandmarks} from './line-model.mjs'
import {trackHeight} from './railway.mjs'
import {contours,railZ,grade,stations} from './region.mjs'

// 线稿降级和记录页的印刷图也读这套标高。方向、车站次序、路线弯道保持一致。
export function drawValley(ctx,w,h,params,cam){
  const dial=params.terminal
  if(!dial&&ctx.putImageData&&ctx.createImageData)return engraving(ctx,w,h,params,cam)
  ctx.save()
  ctx.clearRect(0,0,w,h)
  ctx.lineCap=ctx.lineJoin='round'
  bay(ctx,w,h,cam,dial)
  const at=(u,v,level,first=false)=>{
    const p=cam.project(u,v,level)
    if(first)ctx.moveTo(p.x*w,p.y*h)
    else ctx.lineTo(p.x*w,p.y*h)
  }
  ctx.beginPath()
  const lines=contours(dial?14:18)
  for(const {paths,h:level} of lines){
    const strong=Math.round(level*lines.length)%4===0
    ctx.beginPath()
    for(const path of paths){
      let gap=true
      for(const [x,z] of path){
        if(!dial&&x*x+z*z*2>1.21){gap=true;continue}
        at(x,z,level,gap);gap=false
      }
    }
    ctx.globalAlpha=strong?.79:.44
    ctx.strokeStyle=dial&&!params.day?'#9baeb9':'#42515b'
    ctx.lineWidth=(params.stroke||1)*(strong?1.34:.85)
    ctx.stroke()
  }
  ctx.globalAlpha=1
  ctx.beginPath()
  for(let i=-104;i<=104;i++){
    const x=.815*i/104,z=railZ(x)
    at(x,z,dial?grade(x,z)+.01:trackHeight(x),i===-104)
  }
  const width=(params.stroke||1)*(dial?1.96:3.2)
  ctx.lineWidth=width+2.35;ctx.strokeStyle='#20262b';ctx.stroke()
  ctx.lineWidth=width;ctx.strokeStyle='#ffef00';ctx.stroke()
  if(!dial){
    // 纸面在山脊之外褪入底纹。只处理地面，建筑、车辆与引线仍有完整轮廓。
    ctx.save()
    const center=cam.project(0,-.017,.256),r=w*params.sx
    ctx.translate(center.x*w,center.y*h)
    ctx.scale(r,r*Math.max(.648,Math.sin(params.pitch)))
    ctx.rotate(params.yaw)
    ctx.scale(1,.746)
    const edge=ctx.createRadialGradient(0,0,.69,0,0,.965)
    edge.addColorStop(0,'#000')
    edge.addColorStop(1,'#0000')
    ctx.fillStyle=edge
    ctx.globalCompositeOperation='destination-in'
    ctx.fillRect(-2,-2,4,4)
    ctx.restore()
    plotLandmarks(ctx,w,h,params,cam)
  }
  ctx.restore()
}

// 横版票根与小尺寸印刷，保留主脊与海湾，边缘让给排印。
export function regionProof(canvas,index,{width=1050,height=405,ink='#13191c',accent='#ffe900',line=true,weight=1}={}){
  if(!canvas)return
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  canvas.width=width;canvas.height=height
  ctx.translate(width*.5,height*.49)
  const scale=width*.544
  ctx.lineCap='round';ctx.lineJoin='round'
  ctx.strokeStyle=ink
  contours(18).forEach(({h,paths},n)=>{
    ctx.lineWidth=width*weight*(n%4===3?.00128:.00075)
    ctx.globalAlpha=n%4===3?.58:.33
    ctx.beginPath()
    for(const path of paths){
      path.forEach(([u,v],j)=>{
        if(!j)ctx.moveTo(u*scale,v*scale)
        else ctx.lineTo(u*scale,v*scale)
      })
    }
    ctx.stroke()
  })
  if(line){
    ctx.beginPath()
    for(let i=-100;i<=100;i++){
      const u=.0076*i
      ctx.lineTo(u*scale,railZ(u)*scale)
    }
    ctx.globalAlpha=1
    ctx.lineWidth=width*.006*Math.sqrt(weight);ctx.stroke()
    ctx.strokeStyle=accent;ctx.lineWidth=width*.003*Math.sqrt(weight);ctx.stroke()
    stations.forEach(({x,z},i)=>{
      ctx.save();ctx.translate(x*scale,z*scale);ctx.rotate(Math.PI/4)
      const r=width*Math.sqrt(weight)*(i===index?.0118:.0072)
      ctx.fillStyle=ink;ctx.fillRect(-r,-r,2*r,2*r)
      if(i===index){
        ctx.fillStyle=accent;ctx.fillRect(-r*.56,-r*.56,1.12*r,1.12*r)
        ctx.strokeStyle=ink;ctx.lineWidth=width*.0015;ctx.strokeRect(-r*1.52,-r*1.52,r*3.04,r*3.04)
      }
      ctx.restore()
    })
  }
  ctx.globalAlpha=1
}
