// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {altitude,relief,resolution,isolines,bayLevel} from './altitude.mjs'
import {mix} from './kinetics.mjs'
import {stops} from './railway.mjs'
import {valleyMesh,dialMesh} from './region-mesh.mjs'
import {regionShader,miniatureInk} from './region-ink.mjs'
import {castSheet,mapSun} from './map-light.mjs'
import {grade,stations} from './region.mjs'
import {drawValley} from './region-print.mjs'
import {inset} from './site-inset.mjs'
import {plotInset} from './line-model.mjs'

// x、z 为归一化地面坐标。顶点在投影前先绕竖轴、再绕水平轴旋转。
// 深度缓冲决定相邻山脊谁遮住谁。标记和无 WebGL 的线框共用下面的投影参数。
const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 terrain;
layout(location=1) in vec4 relief;
out vec4 rock;
uniform vec4 view, basis, scene;
uniform float extentZ;
out vec3 field;
out float skirt;
void main(){
  float x=terrain.x*basis.y-terrain.z*basis.x*extentZ;
  float z=terrain.x*basis.x+terrain.z*basis.y*extentZ;
  float h=terrain.y*scene.x;
  float dep=z*basis.w+h*basis.z;
  float d=1.-.17*dep;
  vec2 p=view.xy*d+view.zw*vec2(x,z*basis.z-h*basis.w);
  gl_Position=vec4(2.*p.x-d,d-2.*p.y,-dep*.33,d);
  field=terrain.xyz;rock=relief;
  skirt=terrain.w;
}`
const header=`#version 300 es
precision highp float;
uniform vec4 scene, style, cursor, basis;
uniform vec2 lightOffset;
uniform bool fittings;
in vec4 rock;
in vec3 field;
in float skirt;
out vec4 color;

float lines(float f,float thickness){
  float w=max(fwidth(f),.00001);
  float a=abs(fract(f+.5)-.5)/w;
  return 1.-smoothstep(max(.0,thickness-.45),thickness+.46,a);
}
float mesh(vec2 v,float r){
  return max(lines(v.x,r),lines(v.y,r));
}
float pins(vec2 uv,float radius){
  vec2 d=(fract(uv+.5)-.5)/max(fwidth(uv),vec2(.000001));
  return 1.-smoothstep(radius-.5,radius+.5,length(d));
}
${miniatureInk}
`
const sectionInk=`
void main(){
  float time=scene.y,unfold=scene.z;
  float levels=style.x, site=style.y;
  bool cut=style.w>.5;
  if(cut&&field.z>style.z+.00001)discard;
  if(skirt>10.){
    if(max(abs(field.x),abs(field.z))>1.0001)discard;
    vec3 normal=normalize(cross(dFdx(field),dFdy(field)));
    if(normal.y<-.002)normal=-normal;
    color=vec4(coat(skirt-10.,normal,vec3(0.)),1.);
    float strike=1.-smoothstep(.0001,max(.003,fwidth(field.z)*1.2),abs(style.z-field.z));
    color.rgb=mix(color.rgb,vec3(1.,.832,.015),strike);
    return;
  }
  vec2 plane=field.xz;
  float h=field.y;
  float layer=h*levels;
  vec3 N=normalize(cross(dFdx(field),dFdy(field)));
  if(N.y<-.002)N=-N;
  float lit=clamp(dot(N,normalize(vec3(-.61,.72,-.2))),.0,1.);
  float ridge=lines(layer,.46), indexLine=lines(layer/5.,.88);
  float grid=mesh(plane*5.,.4);
  float dots=pins(plane*20.,.87);
  float nodes=pins(plane*5.,1.64);
  float elapsed=fract(time*.081+.228);
  float band=abs(h-(elapsed*1.43-.16));
  float hot=1.-smoothstep(.027,.08,band);
  float beam=1.-smoothstep(.004,.014,band);
  float key=(1.-smoothstep(.015,.044,abs(h-.435)))*ridge;
  float valley=smoothstep(.064,.12,h);
  float side=step(.4,skirt);
  float water=(1.-smoothstep(${(bayLevel-.006).toFixed(6)},${(bayLevel+.006).toFixed(6)},h))*step(.5,site)*step(site,1.5);

  vec3 gold=vec3(1.,.892,.02);
  vec3 chalk=vec3(.90,.93,.95);
  vec3 base=vec3(.062,.083,.103)+lit*vec3(.09,.108,.124)+h*.08;
  base=mix(base,vec3(.045,.15,.205),water);
  base=mix(base,base*.49,side);
  base+=vec3(.08,.072,.035)*hot;
  base+=grid*.065+dots*.186*(1.-side);
  base=mix(base,chalk,ridge*(.44+.19*lit)+indexLine*.23);
  base=mix(base,gold,min(1.,key+beam*.79+hot*ridge*.66));
  base=mix(base,chalk,nodes*.93*(1.-side));
  float transverse=1.-smoothstep(.0,.016,abs(plane.x-.37));
  base=mix(base,gold,transverse*.28*unfold*(1.-side));

  if(cut){
    float edge=abs(style.z-field.z);
    float trim=1.-smoothstep(.0,.012,edge);
    base=mix(base,gold,trim);
    if(skirt>1.5){
      // 切面与网格使用同一列顶点。黄面上叠刻度、横排等高线和斜向剖面排线。
      float stride=lines((plane.x+h*.9)*17.,.52);
      float baseLine=1.-smoothstep(-.041,-.038,h);
      float guide=lines((h+.066)*12.,.41);
      float rule=lines((plane.x+1.)*16.,.67);
      float index=lines((plane.x+1.)*4.,.96);
      base=mix(vec3(1.,.976,.072),vec3(1.,.725,.025),min(1.,h*.98+stride*.46));
      base=mix(base,vec3(.10,.11,.12),max(guide*.2,stride*.23));
      base=mix(base,vec3(.07,.084,.092),baseLine*.97);
      base=mix(base,gold,max(index,rule*.57)*baseLine);
      base=mix(base,vec3(.06,.076,.085),index*.83*(1.-smoothstep(-.022,.014,h))*(1.-baseLine));
    }
  }

  float stroke=max(max(ridge*.82,beam),max(indexLine,max(dots*.53,nodes)));
  float amount=clamp(.28+valley*.14+stroke*.53+hot*.085,.0,.96);
  float alpha=mix(amount,1.,unfold);
  alpha*=mix(1.,smoothstep(.0,.4,unfold),side);
  if(alpha<.005)discard;
  color=vec4(clamp(base,0.,1.),alpha);
}`

// 导航、长卷与剖面各用一个小程序。编译时确定入口，避免第一次切换把
// 三种纸张、海面反射、剖面切割和三套着色分支一同交给驱动链接。
export function fragmentFor(surface){
  if(surface==='section')return header+sectionInk
  return header+mapSun+regionShader+
    '\nvoid main(){color=chart(field,skirt,'+(surface==='dial'?'true':'false')+');}'
}

export function geometry(site,sections=false){
  const n=resolution,step=n+1
  const {heights}=relief(site),vertices=[],triangles=[]
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const k=j*step+i
    vertices.push(i*2/n-1,heights[k],j*2/n-1,0)
    if(i<n&&j<n)triangles.push(k,k+1,k+step,k+1,k+step,k+step+1)
  }
  // 可见的四侧截面，侧面另设法线与明暗分组。
  for(let edge=0;edge<4;edge++)for(let i=0;i<=n;i++){
    const top=[i,n*step+i,i*step,i*step+n][edge]
    const pos=vertices.length/4
    vertices.push(vertices[top*4],vertices[top*4+1],vertices[top*4+2],1)
    vertices.push(vertices[top*4],-.066,vertices[top*4+2],1)
    if(i)triangles.push(pos-2,pos-1,pos,pos,pos-1,pos+1)
  }
  // 只在剖面台建立截面。每个格点行对应恰好一条带，不需要在拖动时分配或重传顶点。
  if(sections){
    const marks=inset(site),base=vertices.length/4,v=marks.vertices
    for(let k=0;k<v.length;k+=4)vertices.push(v[k],v[k+1],v[k+2],v[k+3]+10)
    for(const i of marks.indices)triangles.push(base+i)
  }
  const length=triangles.length
  if(sections){
    for(let row=1;row<n;row++)for(let i=0;i<=n;i++){
      const x=2*i/n-1,z=2*row/n-1
      const pos=vertices.length/4
      vertices.push(x,heights[row*step+i],z,2,x,-.066,z,2)
      if(i)triangles.push(pos-2,pos-1,pos,pos,pos-1,pos+1)
    }
  }
  return [new Float32Array(vertices),new Uint16Array(triangles),length]
}

export function camera(params){
  const {x,y,sx,sy,yaw,pitch,extentZ=1}=params
  const ca=Math.cos(yaw),sa=Math.sin(yaw),cb=Math.cos(pitch),sb=Math.sin(pitch)
  return {
    view:[x,y,sx,sy],basis:[sa,ca,sb,cb],rise:params.gain,span:extentZ,
    project(u,v,alt=params.region?grade(u,v):altitude(params.site,u,v)){
      const q=u*ca-v*sa*extentZ,z=u*sa+v*ca*extentZ,h=alt*params.gain
      const depth=z*cb+h*sb
      const distance=1-.17*depth
      return {x:x+sx*q/distance,y:y+sy*(z*sb-h*cb)/distance,depth}
    }
  }
}

export function linkMap(gl,surface){
  const fragment=fragmentFor(surface)
  const {VERTEX_SHADER,FRAGMENT_SHADER}=gl
  const program=gl.createProgram()
  for(const [type,src] of [[VERTEX_SHADER,vertex],[FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  return program
}
export function accelerated(gl,surface){
  const {TRIANGLES,ARRAY_BUFFER,ELEMENT_ARRAY_BUFFER,STATIC_DRAW}=gl
  const program=linkMap(gl,surface)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    const issues=gl.getAttachedShaders(program)?.map(shader=>gl.getShaderInfoLog(shader))
    throw new Error([gl.getProgramInfoLog(program),...(issues||[])].join('\n'))
  }
  gl.useProgram(program)
  const view=gl.getUniformLocation(program,'view'),basis=gl.getUniformLocation(program,'basis')
  const scene=gl.getUniformLocation(program,'scene'),style=gl.getUniformLocation(program,'style')
  const cursor=gl.getUniformLocation(program,'cursor'),fittings=gl.getUniformLocation(program,'fittings')
  const light=gl.getUniformLocation(program,'lightOffset'),extentZ=gl.getUniformLocation(program,'extentZ')
  const vb=gl.createBuffer(),eb=gl.createBuffer(),templates=new Map()
  const hill=surface==='line-map'?gl.createBuffer():null
  const windowPx=gl.getUniformLocation(program,'windowPx')
  gl.bindBuffer(ARRAY_BUFFER,vb)
  gl.bindBuffer(ELEMENT_ARRAY_BUFFER,eb)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0)
  gl.clearColor(0,0,0,0)
  gl.enable(gl.DEPTH_TEST)
  gl.disable(gl.BLEND)
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
  for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR)
  for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
  gl.uniform1i(gl.getUniformLocation(program,'siteLight'),0)
  let index=-1,length=0,car,prepared=false
  return (w,h,params,cam)=>{
    const {site,gain,time,unfold,terminal}=params
    const row=params.section||0,id=params.region?(terminal?(params.detail?8:7):6):site+(row?3:0)
    if(index!==id){
      if(!templates.has(id))templates.set(id,params.region?(terminal?dialMesh(params.detail):valleyMesh()):geometry(site,!!row))
      const [v,t,count,shuttle,normals]=templates.get(id)
      if(hill){
        gl.bindBuffer(ARRAY_BUFFER,hill)
        gl.bufferData(ARRAY_BUFFER,normals,STATIC_DRAW)
        gl.enableVertexAttribArray(1)
        gl.vertexAttribPointer(1,4,gl.BYTE,true,0,0)
        gl.bindBuffer(ARRAY_BUFFER,vb)
      }
      car=shuttle
      if(car&&!prepared){
        const {width,height,sheet}=castSheet(v,t,count-car.indices.length)
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,sheet)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
        prepared=true
      }
      if(car)v.set(car.vertices,car.offset/4)
      gl.bufferData(ARRAY_BUFFER,v,car?gl.DYNAMIC_DRAW:STATIC_DRAW)
      gl.bufferData(ELEMENT_ARRAY_BUFFER,t,STATIC_DRAW)
      length=count;index=id
    }
    if(car&&car.update(params.train??stops[site]))gl.bufferSubData(ARRAY_BUFFER,car.offset,car.vertices)
    if(windowPx)gl.uniform2f(windowPx,w,h)
    gl.viewport(0,0,w,h)
    gl.uniform4fv(view,cam.view)
    gl.uniform4fv(basis,cam.basis)
    gl.uniform1f(extentZ,params.extentZ??1)
    gl.uniform1i(fittings,params.detail?1:0)
    gl.uniform4f(scene,gain,time,unfold,terminal?(params.day?2:1):0)
    gl.uniform4f(style,23,site,2*row/resolution-1,params.region?2:row?1:0)
    if(params.region){
      const spot=stations[site]
      gl.uniform2f(light,params.lightX||0,params.lightY||0)
      gl.uniform4f(cursor,spot.x,spot.z,params.stroke||1,params.train??spot.x)
    }
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.drawElements(TRIANGLES,length,params.region?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,0)
    if(row)gl.drawElements(TRIANGLES,6*resolution,gl.UNSIGNED_SHORT,(length+(row-1)*6*resolution)*2)
  }
}

// 无独显、禁用硬件加速或上下文丢失时仍能浏览。直接投影同一组二维等高线。
export function lineDrawing(ctx){
  let previous=-1,levels=[]
  return (w,h,params,cam)=>{
    const {site,time,unfold,terminal}=params
    if(params.region)return drawValley(ctx,w,h,params,cam)
    if(site!==previous){levels=isolines(site,23);previous=site}
    const section=params.section,edge=section?2*section/resolution-1:1
    ctx.clearRect(0,0,w,h)
    ctx.lineJoin='round'
    const path=(points,alt)=>{
      for(let j=0;j<points.length;j++){
        const [u,v]=points[j],q=cam.project(u,v,alt)
        if(!j)ctx.moveTo(q.x*w,q.y*h)
        else ctx.lineTo(q.x*w,q.y*h)
      }
    }
    ctx.beginPath()
    path([[-1,-1],[-1,edge],[1,edge],[1,-1]],-.066)
    ctx.closePath()
    ctx.globalAlpha=terminal?.52:mix(.19,.95,unfold)
    ctx.fillStyle=terminal?'#5a4d1e':'#12191f';ctx.fill()
    const wall=()=>{
      const point=(x,hgt)=>{
        const p=cam.project(x,edge,hgt)
        ctx.lineTo(p.x*w,p.y*h)
      }
      ctx.beginPath()
      point(-1,-.066)
      for(let i=0;i<=resolution;i++)point(i*2/resolution-1)
      point(1,-.066)
      ctx.closePath();ctx.fillStyle='#ffe600';ctx.fill()
      ctx.save();ctx.clip()
      ctx.beginPath();ctx.strokeStyle='#171b1e72';ctx.lineWidth=.8
      for(let j=0;j<18;j++){
        const alt=j/17
        const p=cam.project(-1,edge,alt)
        ctx.moveTo(p.x*w,p.y*h);point(1,alt)
      }
      ctx.stroke();ctx.restore()
    }
    // 无硬件时逐行压印截面。按北到南的观测方向遮住背坡，避免站房浮在纸上。
    if(section){
      const {heights}=relief(site)
      const tide=site===1
      ctx.globalAlpha=1
      ctx.lineWidth=1.25
      for(const side of [-1,1]){
        ctx.fillStyle=tide?'#0b1b29':'#0f171f'
        ctx.beginPath()
        const first=cam.project(side,-1,-.066),last=cam.project(side,edge,-.066)
        ctx.moveTo(first.x*w,first.y*h)
        for(let j=0;j<=section;j++){
          const p=cam.project(side,j*2/resolution-1)
          ctx.lineTo(p.x*w,p.y*h)
        }
        ctx.lineTo(last.x*w,last.y*h);ctx.fill()
      }
      for(let j=0;j<=section;j++){
        const v=j*2/resolution-1,start=j*(resolution+1)
        const p=cam.project(-1,v,-.066),q=cam.project(1,v,-.066)
        ctx.beginPath();ctx.moveTo(p.x*w,p.y*h)
        for(let k=0;k<=resolution;k++){
          const u=k*2/resolution-1
          const a=cam.project(u,v,heights[start+k])
          ctx.lineTo(a.x*w,a.y*h)
        }
        ctx.lineTo(q.x*w,q.y*h);ctx.closePath()
        ctx.fillStyle=ctx.strokeStyle=tide?'#172933':'#1a232b'
        ctx.fill();ctx.stroke()
        if(!(j%4)){
          ctx.strokeStyle=tide?'#375063':'#2c3a45';ctx.lineWidth=1.15
          ctx.stroke()
        }
      }
    }
    const front=Math.cos(params.yaw)*Math.cos(params.pitch)>.17*edge
    if(section&&!front)wall()
    for(let i=0;i<levels.length;i++){
      const item=levels[i],strong=i%5===4
      const hot=Math.abs((time*.081+.228)%1*1.43-.16-item.h)<.036
      ctx.beginPath()
      for(const line of item.paths){
        if(!section){path(line,item.h);continue}
        let previous=null
        for(const v of line){
          if(previous&&(previous[1]<=edge)!==(v[1]<=edge)){
            const u=mix(previous[0],v[0],(edge-previous[1])/(v[1]-previous[1]))
            const p=cam.project(u,edge,item.h)
            if(v[1]<=edge)ctx.moveTo(p.x*w,p.y*h)
            else ctx.lineTo(p.x*w,p.y*h)
          }
          if(v[1]<=edge){
            const p=cam.project(...v,item.h)
            if(!previous)ctx.moveTo(p.x*w,p.y*h)
            else ctx.lineTo(p.x*w,p.y*h)
          }
          previous=v
        }
      }
      const y=i===9||hot
      ctx.globalAlpha=y?1:strong?.77:section?.38:.58
      ctx.strokeStyle=y?'#ffec08':terminal?'#ede5ac':'#e4edf4'
      ctx.lineWidth=y?2:strong?1.54:.94
      ctx.stroke()
    }
    ctx.globalAlpha=1
    if(section)plotInset(ctx,w,h,site,cam,edge)
    if(section&&front)wall()
  }
}
