// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 剖面台与全线地形上的小比例建筑。坐标变换由使用者提供，
// 不需要先载入 three，地形工作线程和纯线稿模式都可以使用同一份面片。
const {cos,sin,PI}=Math
const turn=PI*2
export const metal=2,dark=3,yellow=4,white=5,glass=6

export class Miniature{
  constructor(place,vertices=[],indices=[]){
    this.place=place;this.vertices=vertices;this.indices=indices
  }
  face(ink,...points){
    const start=this.vertices.length/4
    for(const pt of points)this.vertices.push(...this.place(...pt),ink)
    for(let j=2;j<points.length;j++)this.indices.push(start,start+j-1,start+j)
  }
  solid(a,b,ink,side=ink){
    this.face(ink,...b)
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length
      this.face(side,a[i],a[j],b[j],b[i])
    }
  }
  block(x,y,z,w,h,d,ink=white,side=ink){
    const a=x-w/2,b=x+w/2,e=z-d/2,f=z+d/2
    const floor=[[a,y,e],[b,y,e],[b,y,f],[a,y,f]]
    this.solid(floor,floor.map(([u,l,v])=>[u,l+h,v]),ink,side)
  }
  round(x,y,z,r,h,ink,top=r,n=14){
    const ring=(size,l)=>Array.from({length:n},(_,i)=>[x+cos(turn*i/n)*size,l,z+sin(turn*i/n)*size])
    this.solid(ring(r,y),ring(top,y+h),ink)
  }
  beam(a,b,width,ink){
    const [x,y,z]=a,[u,v,w]=b,half=width/2
    const run=Math.hypot(u-x,w-z)||1
    const dx=(z-w)*half/run,dz=(u-x)*half/run
    if(!dx&&!dz){
      this.block(x,Math.min(y,v),z,width,Math.abs(y-v),width,ink)
      return
    }
    // 极小的拉索用相交的两条窄带保留正视和俯视轮廓。
    this.face(ink,[x-dx,y,z-dz],[u-dx,v,w-dz],[u+dx,v,w+dz],[x+dx,y,z+dz])
    const len=Math.hypot(run,v-y)
    const tx=(u-x)*(v-y)*half/(run*len),ty=-run*half/len,tz=(w-z)*(v-y)*half/(run*len)
    this.face(ink,[x-tx,y-ty,z-tz],[u-tx,v-ty,w-tz],[u+tx,v+ty,w+tz],[x+tx,y+ty,z+tz])
  }
}

// 以站房平台顶为局部零点。穹顶直径、偏置、窗带和黄色井房跟随近景比例。
export function observatoryMini(d){
  d.block(0,-.438,-.391,7.59,.448,3.231,white,metal)
  d.block(0,-.291,1.221,6.62,.146,.099,dark)
  d.block(-1.081,-.277,1.291,1.184,.173,.077,yellow)
  d.block(2.064,.006,-.729,2.751,1.613,2.119,white)
  d.block(.59,.004,-.681,1.318,1.254,1.193,metal)
  d.block(2.064,.822,.342,2.361,.541,.063,glass)
  d.block(2.064,1.548,-.729,2.852,.183,2.192,white,metal)
  d.block(2.287,0,.438,.611,1.011,.16,yellow)
  for(const x of [1.852,3.086,-3.125]){
    const v=x>0?1.73:.04,h=x<0?2.31:x>2?1.146:1.824
    d.block(x,v,-.746,.087,h,.087,dark)
    d.block(x,v+h-.27,-.746,.151,.246,.151,yellow)
  }
  const x=-.955,z=-.462
  d.round(x,0,z,1.427,1.14,white,1.309)
  d.round(x,1.14,z,1.31,.58,glass)
  d.round(x,1.72,z,1.431,.13,metal)
  const pt=(a,t,k=0)=>{
    const r=1.406+k
    return [x+r*sin(a)*cos(t),1.819+r*sin(t),z+r*cos(a)*cos(t)]
  }
  for(let i=0;i<18;i++){
    const a=turn*i/18,b=turn*(i+1)/18
    for(let j=0;j<6;j++){
      const t=j*PI/12,s=(j+1)*PI/12
      d.face(i%9===8?metal:white,pt(a,t),pt(b,t),pt(b,s),pt(a,s))
      if(i%9===8)d.beam(pt(a,t,.023),pt(a,s,.023),.09,dark)
    }
  }
}

// 省略检修台的小栏杆。把塔身、暗槽、悬挑和天线顶针分别保留下来。
export function spireMini(d,x,y,z,k=1,full=true){
  const box=(h,w,t,l,ink,side=ink,u=0,v=0)=>d.block(x+u*k,y+h*k,z+v*k,w*k,t*k,l*k,ink,side)
  box(-.161,2.14,.511,2.041,white,metal)
  box(.28,1.464,6.383,1.486,white)
  box(6.644,1.357,.388,1.395,yellow)
  box(6.982,1.069,.772,1.079,metal,white)
  box(7.711,.192,2.797,.191,metal)
  for(const s of [-1,1])box(7.524,.238,1.764,.368,white,metal,s*.417)
  if(!full)return
  box(1.006,.184,5.293,.092,glass,glass,-.174,.755)
  box(4.813,2.181,.208,1.073,white,yellow,1.451)
  box(3.24,1.934,.208,.946,white,metal,-1.292)
  d.beam([x+.574*k,y+3.99*k,z],[x+2.332*k,y+4.891*k,z],.124*k,metal)
  d.beam([x-.574*k,y+2.307*k,z],[x-2.047*k,y+3.281*k,z],.124*k,dark)
}

export function pierMini(d,x,z,top,bottom,r=1){
  const at=(a,b,c)=>[x+a*r,b,z+c*r]
  if(bottom>=top-.584*r)return
  d.block(x,bottom,z,.816*r,top-bottom-.54*r,1.224*r,white,metal)
  d.block(x,bottom-.117*r,z,1.244*r,.289*r,1.74*r,dark)
  for(const s of [-1,1])
    d.beam(at(0,top-1.62*r,0),at(.649*s,top-.696*r,0),.289*r,white)
  d.block(x,top-.826*r,z,1.676*r,.346*r,1.818*r,metal)
}

// 同向的小反射面，中央暗毂、黄梯和三脚支承在省略网格后仍能读出方向。
export function dishMini(d,x,y,z,k,detail=true,braced=false){
  const at=(u,h,v)=>[x+u*k,y+h*k,z+v*k]
  const pivot=3.923
  d.round(x,y-.099*k,z,1.791*k,.333*k,metal,1.791*k,10)
  d.round(x,y+.211*k,z,1.101*k,1.196*k,white,1.066*k,10)
  d.round(x,y+1.361*k,z,1.226*k,.284*k,dark,1.226*k,10)
  d.block(...at(0,1.634,0),2.399*k,.314*k,2.207*k,white,metal)
  d.beam(at(1.09,1.33,.79),at(2.571,.069,.79),.411*k,yellow)
  for(const s of [-1,1]){
    d.beam(at(-1,1.787,s),at(0,pivot,s),.322*k,metal)
    d.beam(at(1.091,1.787,s),at(0,pivot,s),.382*k,white)
    d.block(...at(0,pivot-.391,s),.811*k,.786*k,.388*k,metal)
  }
  d.block(x,y+(pivot-.287)*k,z,1.329*k,1.681*k,1.946*k,metal)
  const theta=.697,tilt=.491
  const pt=(r,a,f=r*r/12.484)=>{
    const u=r*cos(a),v=r*sin(a),h=f+1.127
    const q=u*cos(tilt)-h*sin(tilt)
    return at(q*cos(theta)+v*sin(theta),pivot+h*cos(tilt)+u*sin(tilt),-q*sin(theta)+v*cos(theta))
  }
  const n=braced?36:detail?21:12
  const tip=pt(0,0,3.121)
  for(let i=0;i<n;i++){
    const a=turn*i/n,b=turn*(i+1)/n
    d.face(metal,pt(0,0),pt(.96,a),pt(.96,b))
    for(let j=0;j<2;j++){
      const r=.96+1.289*j,u=r+1.289
      d.face(i%7===2&&detail?metal:white,pt(r,a),pt(u,a),pt(u,b),pt(r,b))
    }
    d.beam(pt(3.538,a),pt(3.538,b),(braced?.069:.122)*k,dark)
    if(braced){
      const r=3.31,inside=pt(r,a,.435),outside=pt(3.55,a)
      d.beam(inside,pt(r,b,.435),.09*k,metal)
      d.beam(inside,outside,.056*k,metal)
      d.beam(inside,pt(3.55,b),.044*k,dark)
      if(i%2===0)d.beam(inside,pt(.574,a,-.604),.051*k,metal)
      if(i%3===0){
        d.beam(pt(.97,a,.076),pt(2.253,a,.411),.031*k,metal)
        d.beam(pt(2.253,a,.411),pt(3.548,a,1.014),.028*k,metal)
      }
      d.beam(pt(2.249,a,.412),pt(2.249,b,.412),.029*k,metal)
    }
    if(i%(n/3)===0)d.beam(pt(2.967,a),tip,.108*k,dark)
  }
  d.block(...tip,.408*k,.316*k,.392*k,yellow)
}
