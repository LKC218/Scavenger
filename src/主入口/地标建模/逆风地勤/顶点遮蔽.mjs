// 在一次性构建线程内，从均匀球面方向光栅化部件的深度。每个顶点最终只上传一个遮蔽字节。
// 相机转动时不重算，也不需要额外的阴影贴图、全屏遮蔽或 WebGL 上下文。
export function bakeOcclusion(mesh, resolution = 144, samples = 40) {
  const { positions: p, normals, index, ao } = mesh;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    if (p[i] < min[k]) min[k] = p[i];
    if (p[i] > max[k]) max[k] = p[i];
  }
  const [cx, cy, cz] = min.map((v,i) => (max[i]+v)/2);
  const scale = (resolution-4) / Math.hypot(...min.map((v,i) => max[i]-v));
  const depth = new Float32Array(resolution*resolution);
  const view = new Float32Array(p.length);
  const blocked = new Float32Array(ao.length);
  const weight = new Float32Array(ao.length);
  for (let ray = 0; ray < samples; ray++) {
    const angle = ray * 2.399963229728653;
    const h = (ray+0.5)*2/samples - 1;
    const r = Math.sqrt(1-h*h), c = Math.cos(angle), s = Math.sin(angle);
    for (let j = 0; j < p.length; j+=3) {
      const x = (p[j]-cx)*scale, y = (p[j+1]-cy)*scale, z = (p[j+2]-cz)*scale;
      const horizontal = c*x+s*z;
      view[j] = s*x-c*z+resolution/2;
      view[j+1] = r*y-h*horizontal+resolution/2;
      view[j+2] = r*horizontal+h*y;
    }
    depth.fill(-Infinity);
    for (let t=0; t<index.length; t+=3) {
      const a=index[t]*3, b=index[t+1]*3, d=index[t+2]*3;
      const x=view[a], y=view[a+1], z=view[a+2];
      const dx=view[b]-x, dy=view[b+1]-y, ex=view[d]-x, ey=view[d+1]-y;
      const det=dx*ey-dy*ex;
      if (det<1e-5) continue;
      const l=Math.ceil(Math.min(x,view[b],view[d])), rt=Math.floor(Math.max(x,view[b],view[d]));
      const top=Math.ceil(Math.min(y,view[b+1],view[d+1])), bottom=Math.floor(Math.max(y,view[b+1],view[d+1]));
      const dz1=(view[b+2]-z)/det, dz2=(view[d+2]-z)/det;
      for(let v=top;v<=bottom;v++){
        let m=(l-x)*ey-(v-y)*ex, n=(v-y)*dx-(l-x)*dy;
        for(let u=l;u<=rt;u++,m+=ey,n-=dy) {
          if(m<0 || n<0 || m+n>det) continue;
          const offset=v*resolution+u;
          depth[offset]=Math.max(depth[offset],z+m*dz1+n*dz2);
        }
      }
    }
    for(let j=0,k=0;j<p.length;j+=3,k++){
      const dot=(normals[j]*r*c+normals[j+1]*h+normals[j+2]*r*s)/32767;
      if(dot<0.08) continue;
      const pixel=Math.round(view[j])+Math.round(view[j+1])*resolution;
      weight[k]+=dot;
      if((depth[pixel]-view[j+2])*dot>0.76) blocked[k]+=dot;
    }
  }
  for(let i=0;i<ao.length;i++) ao[i]=Math.round(255*(1-0.84*blocked[i]/Math.max(weight[i],1)));
}
