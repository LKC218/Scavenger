// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 小比例模型的光照底片。在地形工作线程建立一次，输入与实际绘图同一组三角面。
// 红版是沿固定斜光最先碰到的面，绿版为俯视高度，蓝版是地面，末版保存构件墨号。
// 这里不用读回显存，旋转时也不需要重新烘焙地形。
const width=1536,height=864,unit=width/2.16
const dx=.224,dz=.183,left=.971,back=.616

export function castSheet(vertices,indices,end){
  const sheet=new Uint8Array(width*height*4)
  const temp=new Float32Array(vertices.length)
  for(let pass=0;pass<2;pass++){
    for(let i=0;i<vertices.length;i+=4){
      const y=vertices[i+1]
      temp[i]=(vertices[i]+left+(pass?0:dx*y))*unit-.5
      temp[i+1]=y*255
      temp[i+2]=(vertices[i+2]+back+(pass?0:dz*y))*unit-.5
    }
    for(let i=0;i<end;i+=3){
      const a=indices[i]*4,b=indices[i+1]*4,c=indices[i+2]*4
      const ink=vertices[a+3]
      if(ink<-2)continue
      const x=temp[a],y=temp[a+2],z=temp[a+1]
      const u=temp[b],v=temp[b+2],k=temp[c],l=temp[c+2]
      const minX=Math.max(0,Math.ceil(Math.min(x,u,k)))
      const minY=Math.max(0,Math.ceil(Math.min(y,v,l)))
      const maxX=Math.min(width-1,Math.floor(Math.max(x,u,k)))
      const maxY=Math.min(height-1,Math.floor(Math.max(y,v,l)))
      if(minX>maxX||minY>maxY)continue
      const d=(u-x)*(l-y)-(v-y)*(k-x)
      if(Math.abs(d)<1e-8)continue
      const bx=(l-y)/d,by=(x-k)/d,cx=(y-v)/d,cy=(u-x)/d
      const hu=temp[b+1]-z,hv=temp[c+1]-z
      for(let py=minY;py<=maxY;py++){
        let p=(minX-x)*bx+(py-y)*by,q=(minX-x)*cx+(py-y)*cy
        let j=(width*py+minX)*4
        for(let px=minX;px<=maxX;px++,j+=4,p+=bx,q+=cx){
          if(p<-.00001||q<-.00001||p+q>1.00001)continue
          const h=Math.min(255,Math.round(z+hu*p+hv*q))
          if(h<=sheet[j+pass])continue
          sheet[j+pass]=h
          if(pass){
            if(ink<1.75)sheet[j+2]=h
            sheet[j+3]=ink<1.75?0:ink*32
          }
        }
      }
    }
  }
  return {width,height,sheet}
}

export const mapSun=`
uniform highp sampler2D siteLight;
vec2 tile(vec2 p){
  return (p+vec2(${left},${back}))/vec2(2.16,1.215);
}
float shadowTap(vec2 uv,float y){
  return smoothstep(.006,.034,texture(siteLight,uv).r-y);
}
float sunshine(vec3 p){
  vec2 px=vec2(1./${width}.,1./${height}.);
  vec2 r=tile(p.xz+p.y*vec2(${dx},${dz}));
  float q=shadowTap(r,p.y)*.28;
  vec2 a=vec2(1.26,.52),b=vec2(-.52,1.26);
  q+=.18*(shadowTap(r+a*px,p.y)+shadowTap(r-a*px,p.y)
        +shadowTap(r+b*px,p.y)+shadowTap(r-b*px,p.y));
  return q;
}
float ridges(vec3 p){
  vec2 k=tile(p.xz);
  vec2 a=vec2(.011,0.);
  vec4 near=vec4(texture(siteLight,k+a.xy).g,texture(siteLight,k-a.xy).g,
    texture(siteLight,k+a.yx).g,texture(siteLight,k-a.yx).g);
  // 凸岭吃光，沟缝与站房根部保留接触阴影。
  float avg=dot(clamp(near-p.y,-.09,.124),vec4(.25));
  return clamp(avg*2.63,-.087,.146);
}
`
