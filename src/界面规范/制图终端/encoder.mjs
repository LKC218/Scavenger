// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {altitude} from './altitude.mjs'

// 从场景的高度表中，沿同心圆取样。每一根辐条都与盘面下方的地形对应。
const tau=2*Math.PI
const xy=(r,t)=>(r*Math.sin(t)).toFixed(1)+','+(-r*Math.cos(t)).toFixed(1)

function mount(svg,site){
  let ticks='',pulses='',knurl='',marks=''
  const profiles=[]
  for(let level=0;level<8;level++){
    const r=.24+level*.092
    let ridge=''
    const count=720
    for(let i=0;i<count;i++){
      const t=i*tau/count,h=altitude(site,Math.sin(t)*r,-Math.cos(t)*r)
      const distance=548+level*13+h*89
      ridge+=(i?'L':'M')+xy(distance,t)
      if(level!==5||i%2)continue
      const k=i/2
      ticks+='M'+xy(735,t)+'L'+xy(k%15===0?781:k%5===0?766:749,t)
      if(k%3===0)pulses+='M'+xy(523,t)+'L'+xy(532+h*59,t)
      if(k%15===0){
        knurl+='M'+xy(787,t)+'L'+xy(796,t)
        const tip=xy(722,t)
        marks+='<circle cx="'+tip.split(',')[0]+'" cy="'+tip.split(',')[1]+'" r="3.8"/>'
      }
    }
    profiles.push('<path d="'+ridge+'Z"/>')
  }
  svg.innerHTML='<g class="contour-wheel" fill="none" stroke="#f4f8ff" stroke-width="1.7">'+
      '<circle r="524" stroke-width="1" opacity=".48"/><circle r="734" opacity=".42"/>'+
      '<circle r="779" opacity=".5"/>'+
      '<path d="'+ticks+'" opacity=".76"/><path d="'+knurl+'" stroke-width="5"/>'+
      '<g stroke="none" fill="var(--yellow)">'+marks+'</g></g>'+
    '<g class="contour-ribs" stroke="#d5e6f8" fill="none">'+
      '<path d="'+pulses+'" stroke-width="3.7" opacity=".72"/>'+
      '<g opacity=".46" stroke-width="1.67">'+profiles.join('')+'</g>'+
      '<g opacity=".8"><g transform="translate(4 2)" stroke="#68f3f5" stroke-width="3.6">'+profiles[2]+'</g>'+
      '<g transform="translate(-3 -2)" stroke="#ff684a" stroke-width="2.5">'+profiles[2]+'</g>'+
      '<g stroke="white" stroke-width="2">'+profiles[2]+'</g></g></g>'
}

export function encoder(host){
  let previous=-1,ribs,wheel
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','-800 -800 1600 1600')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class','contour-gear')
  host.prepend(svg)
  return (site,position,lag)=>{
    if(previous!==site){
      previous=site
      mount(svg,site)
      ribs=svg.querySelector('.contour-ribs')
      wheel=svg.querySelector('.contour-wheel')
    }
    ribs.setAttribute('transform','rotate('+(position*.493).toFixed(2)+')')
    wheel.setAttribute('transform','rotate('+(-lag*.337).toFixed(2)+')')
  }
}
