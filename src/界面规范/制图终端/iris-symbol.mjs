// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {blade,leaves,opening} from './aperture.mjs'

// 工具条使用一根线，白色快门上则能看清每一片。这两张图沿用镜头的九个转轴。
const point=p=>p.map(v=>+(v*14.1+16).toFixed(3)).join(' ')
function iris(r){
  return Array.from({length:leaves},(_,i)=>{
    const {tip,rim}=blade(r,i)
    return [point(tip),point(rim)]
  })
}
export function irisMark(){
  const list=iris(opening(2.25))
  const line=list.map(([a,b],i)=>'M'+b+'L'+a+'L'+list[(i+1)%leaves][0]).join('')
  return '<g fill="none" stroke="currentColor" stroke-width="1.48" stroke-linejoin="round">'+
    '<circle cx="16" cy="16" r="14.1" stroke-width="2.13"/><path d="'+line+'"/></g>'
}
export function paths(r){
  const list=iris(r)
  return list.map(([tip,rim],i)=>{
    const [a,b]=list[(i+1)%leaves]
    return 'M'+tip+'L'+a+'L'+b+'A14.1 14.1 0 0 0 '+rim+'Z'
  })
}
export function keyPlate(){
  const colors=['#1a1b1f','#313840','#1e2227','#282e35','#191c20','#353940','#22272c','#2c2f34','#1d2228']
  const discs=paths(opening(2.8)).map((d,i)=>'<path d="'+d+'" fill="'+colors[i]+'"/>')
  return '<g stroke="var(--key-gap,white)" stroke-width=".65" stroke-linejoin="round">'+discs.join('')+
    '</g><circle cx="16" cy="16" r="14.1" stroke-width="1.5" fill="none" stroke="currentColor"/>'
}
