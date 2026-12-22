// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 表盘刻在相互独立的环上。每圈按 360° 算起点，避免最后一根与北向重叠。
const SVG=(inner,style='')=>'<svg '+style+' viewBox="-500 -500 1000 1000" fill="none" aria-hidden="true">'+inner+'</svg>'
function ring(radius,length,space,weight,color,alpha=1){
  let strokes=''
  for(let k=0;k<360/space;k++){
    const t=k*space*Math.PI/180
    const x=Math.sin(t),y=-Math.cos(t)
    const point=r=>(r*x).toFixed(2)+' '+(r*y).toFixed(2)
    strokes+='M'+point(radius-length)+'L'+point(radius)
  }
  return '<path d="'+strokes+'" stroke="'+color+'" stroke-width="'+weight+'" opacity="'+alpha+'"/>'
}

const ivory='#e9f2ff'
export function dialPlate(world,bed,axis,hand){
  world.insertAdjacentHTML('afterbegin',SVG(
    ring(499.5,7,5,.79,ivory,.55)+ring(499.5,11,30,1.14,ivory,.46),'class="outer-scale"'))
  bed.innerHTML=SVG(
    '<defs><radialGradient id="dial-face">'+
    '<stop stop-color="#242d33"/><stop offset=".879" stop-color="#111419"/>'+
    '<stop offset=".92" stop-color="#080a0d"/><stop offset=".948" stop-color="#1d2024"/>'+
    '<stop offset=".976" stop-color="#0b0d11"/><stop offset="1" stop-color="#43484d"/></radialGradient>'+
    '<pattern id="dial-mesh" width="40" height="40" patternUnits="userSpaceOnUse">'+
    '<path stroke="#c9d4df" stroke-width="2" opacity=".057" d="M0 40V0H40"/>'+
    '<path stroke="#e2e8f0" stroke-width="1" opacity=".112" d="M17 20h6M20 17v6"/></pattern></defs>'+
    '<circle r="500" fill="url(#dial-face)"/><circle r="390" fill="url(#dial-mesh)" stroke="#ecf2fc" stroke-opacity=".17"/>'+
    ring(490,9.5,1,1.35,ivory,.304)+ring(490,11,5,1.88,ivory,.42))
  axis.innerHTML=SVG(
    '<circle r="498.5" stroke="'+ivory+'" stroke-width="2" opacity=".5"/>'+
    ring(500,25,15,2.4,ivory,.76)+ring(500,24,90,8,'#ffed00')+
    '<g transform="rotate(1.43)">'+ring(500,14,90,4.7,'#ffed00')+'</g>'+
    '<g transform="rotate(-1.43)">'+ring(500,14,90,4.7,'#ffed00')+'</g>')
  const fan=Array.from({length:18},(_,i)=>{
    const p=a=>{
      const arc=a*Math.PI/180
      return (-500*Math.sin(arc)).toFixed(2)+' '+(-500*Math.cos(arc)).toFixed(2)
    }
    return '<path d="M0 0L'+p(i*32/18)+'L'+p((i+1)*32/18)+'Z" opacity="'+(.193-i*.01).toFixed(3)+'"/>'
  })
  hand.insertAdjacentHTML('afterbegin',SVG('<g fill="#ffed00">'+fan.join('')+'</g>'))
}
