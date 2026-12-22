// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {railcar,chainage,trackX} from './railway.mjs'
import {reliefNormals} from './watershed.mjs'
import {grade} from './region.mjs'
import {railZ,trackHeight,linePoint,lift,lookout,strait,shoal,waypoints,platforms,dishes,plain,inspection,stations,ocean,massif} from './corridor.mjs'
import {Miniature,observatoryMini,pierMini,spireMini,dishMini,metal,dark,white,yellow,glass} from './miniature.mjs'

// 视锥外还有地形。线路及站坪处固定取样间距，向四边逐渐放疏。
// 因为行列共用同一组位置，近远网格在交界处不会撕开。
export const columns=520,rows=408
export function surveyAxes(draft=false){
  function axis(n,k,w){
    const values=new Float32Array(n+1)
    const step=w/k,pad=n/2-k
    for(let j=0;j<=n/2;j++){
      const drift=Math.max(0,(j-k)/pad)
      const u=j*step+(3.03-step*n*.5)*drift*drift
      values[n/2+j]=u;values[n/2-j]=-u
    }
    return values
  }
  return draft?[axis(316,124,.92),axis(244,79,.59)]:[axis(columns,186,.93),axis(rows,118,.59)]
}

export function valleyMesh(detail=true,draft=false){
  const [xs,zs]=surveyAxes(draft)
  const verts=[],idx=[],n=xs.length-1,m=zs.length-1,stride=n+1
  const road=xs.map(x=>railZ(x))
  for(let i=0;i<=m;i++){
    const z=zs[i]
    for(let j=0;j<=n;j++){
      const x=xs[j],k=i*stride+j
      // 距轨的第三个小数位也参与桥影。只在远山把值限制到材质编号以下。
      verts.push(x,grade(x,z),z,Math.max(-1.51,Math.min(1.51,z-road[j])))
      if(j<n&&i<m)idx.push(k,k+1,k+stride,k+1,k+stride,k+stride+1)
    }
  }
  let moving
  if(detail){
    landmarks(verts,idx)
    moving=railcar()
    moving.offset=verts.length*Float32Array.BYTES_PER_ELEMENT
    const base=verts.length/4
    verts.push(...moving.vertices)
    for(const k of moving.indices)idx.push(k+base)
  }
  const positions=new Float32Array(verts)
  const normals=reliefNormals(positions,n,m,lift)
  return [positions,new Uint32Array(idx),idx.length,moving,normals]
}

export function landmarkModel(){
  const vertices=[],indices=[]
  landmarks(vertices,indices)
  return {vertices,indices}
}
function landmarks(vertices,indices,full=true){
  const kit=new Miniature((x,y,z)=>[x,y,z],vertices,indices)
  // 极小模型的横纵采用同一比例。高程转换只发生在构件落到底图的一刻。
  const uniform=new Miniature((x,y,z)=>[x,y/lift,z],vertices,indices)
  spine(kit,uniform,full)
  plateau(kit,vertices,indices,full)
  array(kit,uniform,full)
}

// 列车经过两处边站后转入山体。剖开靠海的检修窗，给支承之间留出可见的暗部。
function portal(d,side){
  const p=(u,s,y)=>linePoint(side*u,s,y)
  const spans=10
  for(let i=0;i<spans;i++){
    const a=.799+i*.0086,b=a+.0086
    const lintel=[p(a,-.033,.075),p(a,.033,.075),p(b,.033,.075),p(b,-.033,.075)]
    d.solid(lintel,lintel.map(([x,y,z])=>[x,y+.014,z]),i===0?yellow:white,metal)
    for(const s of [-1,1]){
      const u=.03*s,t=.022*s
      d.solid([p(a,u,-.038),p(a,t,-.038),p(b,t,-.038),p(b,u,-.038)],
        [p(a,u,.076),p(a,t,.076),p(b,t,.076),p(b,u,.076)],metal,s<0||i>2?dark:metal)
      if(!i)d.face(white,p(a,u,.076),p(a,t,.076),p(a,t,-.014),p(a,u,-.014))
    }
  }
  d.face(glass,p(.811,-.025,-.001),p(.811,.025,-.001),p(.811,.025,.077),p(.811,-.025,.077))
  for(const off of [-.028,.028])d.beam(p(.799,off,.058),p(.799,off,.066),.008,yellow)
}

function spine(d,uniform,full){
  portal(d,-1);portal(d,1)
  const segments=436
  const point=(i,s,y=0)=>linePoint((i*2/segments-1)*massif,s,y)
  // 沿轨道法线放样，拐弯时两肩宽度不变。主、边跨是一条连续的钢梁。
  for(let i=0;i<segments;i++){
    const j=i+1
    const x=(i*2/segments-1)*massif
    const bridge=Math.abs(x)<.232
    const strip=(left,right,y,ink)=>d.face(ink,point(i,left,y),point(i,right,y),point(j,right,y),point(j,left,y))
    strip(-.017,.017,-.0012,dark)
    strip(-.0036,.0036,.0008,yellow)
    if(bridge){
      for(const side of [-1,1]){
        const s=side*.0171
        d.face(metal,point(i,s,-.032),point(j,s,-.032),point(j,s,-.038),point(i,s,-.038))
      }
    }
    for(const side of [-1,1]){
      const edge=side*.017
      strip(side*.0157,edge,.001,white)
      strip(side*.0069,side*.0089,.001,metal)
      d.face(bridge?white:metal,point(i,edge,0),point(j,edge,0),
        point(j,edge,bridge?-.039:-.024),point(i,edge,bridge?-.039:-.024))
    }
    if(bridge)strip(-.0169,.0169,-.039,metal)
  }
  // 枕木从里程表上等距取样。黄线让出轨头与桥外侧的白色护板。
  for(let s=.006;s<chainage(massif)-.002;s+=.01146){
    const x=trackX(s-.00114),a=trackX(s+.00114)
    for(const side of [-1,1]){
      const m=side*.00426,n=side*.01141
      d.face(metal,linePoint(x,m),linePoint(x,n),linePoint(a,n),linePoint(a,m))
    }
  }
  const {deck,line,piers}=strait
  for(const x of piers){
    const y=(deck-.019)*lift
    pierMini(uniform,x,line,y,(ocean-.013)*lift,.0189)
    d.block(x,deck-.041,line,.026,.006,.037,white)
    d.block(x,ocean+.002,line,.022,.017,.031,white,metal)
  }
  // 跨海段背后，岸坡按四座塔的底面整平，两层走廊错开。
  for(const [i,p] of shoal.entries()){
    spireMini(uniform,p.x,p.y*lift,p.z,p.k,i<2)
    if(i>1)continue
    const a=shoal[i+1]
    d.beam([p.x,p.y+.081,p.z],[a.x,a.y+.101,a.z],.0057,metal)
  }
  const p=shoal[0]
  d.block(p.x+.029,p.y-.052,p.z+.011,.048,.179,.032,white,metal)
  d.block(p.x+.029,p.y+.019,p.z+.029,.027,.073,.008,glass)
  d.block(p.x+.029,p.y+.101,p.z+.029,.037,.009,.009,yellow)
  // 雕出两道升降槽，再用两段折桥把落台拉到轨道的北侧。
  for(let i=0;i<waypoints.length-1;i++){
    const a=waypoints[i],b=waypoints[i+1],dx=b[0]-a[0],dz=b[2]-a[2]
    const edge=(p,u,w=0)=>[p[0]+dz*u/Math.hypot(dx,dz),p[1]+w,p[2]-dx*u/Math.hypot(dx,dz)]
    const r=i?.0089:.016
    const sides=h=>[edge(a,-r,h),edge(a,r,h),edge(b,r,h),edge(b,-r,h)]
    d.solid(sides(-.013),sides(0),i?white:metal,dark)
    for(const s of [-1,1]){
      const band=s*r*.51
      d.beam(edge(a,band,.003),edge(b,band,.003),i?.0024:.0057,i?metal:yellow)
    }
    const y=grade(b[0],b[2])
    d.block(b[0],y-.017,b[2],i?.009:.021,b[1]-y+.013,i?.013:.029,metal,white)
    d.block(b[0],b[1]-.015,b[2],i?.021:.044,.017,i?.024:.032,white,metal)
  }
  const {start,end}=platforms[1]
  d.block(0,deck-.007,line-.03,end-start,.027,.023,white,metal)
  d.block(0,deck+.019,line-.019,end-start,.004,.003,yellow)
  for(const a of [-.039,.029]){
    const z=line-.03
    d.block(a,ocean-.014,z,.012,deck-ocean+.016,.022,white,metal)
    d.block(a,deck+.018,z,.004,.036,.004,metal)
  }
  d.block(-.006,deck+.054,line-.031,.082,.009,.018,white,metal)
  // 港口沿低台分成几簇，给站前通道、塔脚与列车留出空隙。
  for(const [u,v,n] of [[-.135,-.046,4],[-.073,-.024,4],[.004,-.014,3],[.137,.009,3]]){
    for(let j=0;j<n;j++){
      const x=u+j*.0164,z=v+(j%2)*.011,y=grade(x,z)
      const h=.038+(j%3)*.016
      d.block(x,y-.046,z,.014,h+.046,.017,white,metal)
      d.block(x,y+h-.024,z+.008,.009,.012,.002,glass)
      if(j%2)d.block(x,y+h,z,.006,.009,.008,yellow)
    }
  }
  if(full){
    // 两岸的引桥设栏杆和检修灯。中央导轨与站后斜行舱分处两个高度。
    for(let j=0;j<23;j++){
      const x=-.211+.0192*j
      for(const k of [-1,1])d.block(x,deck,line+k*.017,.0014,.012,.0014,metal)
    }
    for(const z of [line-.017,line+.017])d.beam([-.207,deck+.012,z],[.207,deck+.012,z],.00149,metal)
    for(const [i,x] of piers.entries()){
      d.block(x,ocean+.002,line+.015,.038,.008,.021,metal)
      d.block(x,deck-.05,line+.015,.018,.016,.009,dark)
      d.block(x,deck-.043,line+.02,.021,.008,.004,yellow)
    }
    for(let i=0;i<shoal.length;i++){
      const {x,y,z,k}=shoal[i],b=y*lift
      for(const side of [-1,1]){
        uniform.block(x+side*.485*k,b+1*k,z+.728*k,.169*k,5.362*k,.079*k,metal)
        uniform.block(x+.745*k,b+2*k,z+side*.314*k,.077*k,4.4*k,.19*k,glass)
      }
      for(let j=0;j<4;j++)uniform.block(x,b+(1.105+j*1.456)*k,z,1.515*k,.107*k,1.542*k,metal)
      if(i<2){
        uniform.block(x+1.33*k,b+4.941*k,z,.466*k,1.116*k,.416*k,metal)
        uniform.block(x+2.085*k,b+5.995*k,z,1.94*k,.129*k,.19*k,yellow)
        uniform.beam([x+1.33*k,b+6.536*k,z],[x+3.02*k,b+6.039*k,z],.062*k,dark)
        uniform.block(x+2.986*k,b+4.187*k,z,.05*k,1.889*k,.084*k,dark)
      }
    }
  }
  // 与海湾近景一致，在主孔前、后各留一枚黄色浮标。
  for(const [a,b] of [[-.034,.207],[.035,.084]]){
    if(grade(a,b)>ocean+.003)continue
    d.round(a,ocean-.003,b,.0061,.01,dark)
    d.round(a,ocean+.007,b,.0056,.018,yellow,.0028)
    d.block(a,ocean+.022,b,.0019,.025,.002,dark)
    d.block(a,ocean+.046,b,.0039,.008,.004,yellow)
  }
  for(const side of [-1,1])for(const u of [.127,.163,.194,.211]){
    const a=u*side,z=railZ(a),seat=trackHeight(a)-.036
    const ground=grade(a,z)-.011
    if(ground>=seat)continue
    d.block(a,ground,z,.013,seat-ground,.023,metal,white)
    d.block(a,seat-.021,z,.017,.025,.031,dark,metal)
  }
}

function plateau(d,vertices,indices,full){
  const {x,z,k,top}=lookout
  const house=new Miniature((u,h,v)=>[x+u*k,top+h*k/lift,z+v*k],vertices,indices)
  observatoryMini(house)
  if(full){
    // 圆顶的压条、窗棂和沿边护栏，在近处能区分内外两层直径。
    for(let i=0;i<18;i++){
      const a=i*Math.PI/9
      const turn=(r,h)=>[-.955+Math.sin(a)*r,h,-.462+Math.cos(a)*r]
      house.beam(turn(1.318,1.14),turn(1.318,1.712),.064,metal)
      if(!(i%3)){
        for(let j=0;j<6;j++){
          const edge=b=>turn(1.417*Math.cos(b),1.819+1.417*Math.sin(b))
          house.beam(edge(j*Math.PI/12),edge((j+1)*Math.PI/12),.027,metal)
        }
      }
    }
    house.round(-.955,.558,-.462,1.408,.071,metal,1.405,18)
    house.round(-.955,1.041,-.462,1.38,.074,metal,1.382,18)
    for(let i=0;i<6;i++)house.block(1.132+i*.376,.842,.382,.059,.541,.075,white)
    house.block(2.12,1.73,-.854,1.802,.095,1.215,metal)
    for(let i=0;i<5;i++)house.block(1.57+.294*i,1.81,-.854,.204,.083,.862,white)
    for(const side of [-1,1]){
      const z=side>0?1.174:-1.935
      for(let i=0;i<18;i++){
        const x=-3.694+.431*i
        if(side>0&&Math.abs(x-1.791)<.57)continue
        house.block(x,0,z,.047,.37,.047,metal)
      }
      house.beam([-3.692,.355,z],[1.263,.355,z],.044,dark)
      house.beam([2.31,.355,z],[3.66,.355,z],.044,yellow)
    }
    for(let i=0;i<6;i++)house.block(-3.63+i*1.21,-.886,.471,.168,.523,.184,metal)
    house.beam([-3.52,-.435,.665],[-3.317,-.949,-.934],.086,dark)
    house.block(-2.756,-.042,.671,.52,.6,.436,white,metal)
    house.block(-2.841,.56,.661,.066,.94,.072,dark)
  }
  const signal=new Miniature((a,b,c)=>[x+5.318*k+.011*a,top+.0162*b/lift,z-1.147*k+.011*c],vertices,indices)
  spireMini(signal,0,0,0)
  d.beam([x+2.921*k,top+.053,z-1.147*k],[x+5.318*k,top+.047,z-1.147*k],.0121,metal)
  const {axis:shaft,start:a,end:tip,shelter:end}=platforms[0]
  const rail=trackHeight(shaft),line=stations[0].z
  const center=line-.042
  d.block(shaft,rail-.033,center,.032,top-rail+.045,.043,white,metal)
  d.block(shaft,rail+.012,center+.022,.017,top-rail-.018,.003,glass)
  d.block(shaft,top+.003,center,.033,.044,.045,white)
  d.block(shaft,top+.009,center+.024,.02,.024,.003,yellow)
  d.block(shaft,top-.014,(z+.028+center)*.5,.031,.028,center-z-.025,white,metal)
  // 轨道穿过六跨防雪廊。面向山体的站台在柱后，列车必须能穿过两端的门。
  const pitch=(end-a)/6
  d.block((a+tip)/2,rail-.032,line-.028,tip-a,.052,.02,white,metal)
  d.block((a+tip)/2,rail+.019,line-.017,tip-a,.003,.002,yellow)
  for(let j=0;j<=6;j++){
    const u=a+pitch*j
    for(const side of [-1,1])d.block(u,rail-.028,line+side*.021,.0047,.114,.0055,metal)
    if(j!==6)d.block(u+pitch*.5,rail+.084,line,pitch+.0001,.02,.051,white,metal)
  }
  d.block((a+end)/2,rail+.089,line+.026,(end-a)*.57,.016,.003,yellow)
  for(let j=1;j<6;j++)d.block(a+pitch*j,rail+.104,line,.0017,.002,.051,metal)
  for(const side of [-1,1])d.block(shaft+side*.0138,rail+.036,center+.022,.0026,.226,.003,white)
  d.block(shaft,rail+.086,center+.025,.012,.037,.004,yellow)
  for(let j=0;j<5;j++)d.block(x+.031+.009*j,top+.036,z+.0095,.0019,.068,.0017,metal)
}

function array(d,uniform,full){
  for(const [j,{x,z,k}] of dishes.entries()){
    dishMini(uniform,x,plain*lift,z,k,j===0,full&&j<2)
    if(!full)continue
    const floor=plain*lift
    for(const [a,b,w,h]of [[-1.49,1.18,1.18,.61],[1.61,.97,.89,.49]]) {
      uniform.block(x+a*k,floor-.033*k,z+b*k,w*k,h*k,.774*k,white,metal)
      for(let i=0;i<4;i++)uniform.block(x+(a+.18*(i-1.5))*k,floor+.041*k,z+(b+.391)*k,.095*k,h*.73*k,.02*k,dark)
    }
    for(let i=0;i<6;i++){
      const xx=x+(.84+.273*i)*k,yy=floor+(1.46-.241*i)*k
      uniform.block(xx,yy,z+.79*k,.303*k,.081*k,.608*k,metal,dark)
    }
    uniform.beam([x+.793*k,floor+1.954*k,z+1.077*k],[x+2.582*k,floor+.426*k,z+1.077*k],.073*k,yellow)
  }
  for(const p of dishes.slice(0,2)){
    const x=p.x+4.56*p.k,z=p.z-.726*p.k
    const h=p.k*3.98/lift
    d.block(x,plain-.019,z,p.k*.437,h+.024,p.k*.437,white,metal)
    d.block(x,plain+h,z,.0027,.023,.0027,yellow)
    if(p===dishes[0])d.beam([p.x+.021,plain+.075,p.z-.012],[x,plain+.061,z],.0083,metal)
  }
  const road=plain+.006
  for(const [n,line] of inspection.entries()){
    for(let j=1;j<line.length;j++){
      const [x,z]=line[j-1],[a,b]=line[j],y=n===0&&j===1?trackHeight(x)+.011:road
      const start=[x,y,z],end=[a,road,b]
      // 路面按直段、弯角一块块铺实，不在地面上画两条交叉带。
      const dx=a-x,dz=b-z,len=Math.hypot(dx,dz)
      const sx=dz*.0055/len,sz=-dx*.0055/len
      const l=[x+sx,y,z+sz],r=[x-sx,y,z-sz],q=[a-sx,road,b-sz],p=[a+sx,road,b+sz]
      d.solid([l,r,q,p].map(([x,y,z])=>[x,y-.025,z]),[l,r,q,p],metal,dark)
      for(const [u,h,v] of [start,end])d.block(u,h-.012,v,.009,.013,.009,white,metal)
      d.beam([x,y+.004,z],[a,road+.004,b],.0034,n>0?yellow:white)
    }
  }
  const [x,z]=inspection[0][0],rail=trackHeight(x)
  const {start,end}=platforms[2]
  d.block((start+end)/2,rail-.031,z,end-start,.043,.021,white,metal)
  d.block((start+end)/2,rail+.012,z+.009,end-start,.002,.002,yellow)
  d.block(x-.019,rail+.011,z-.001,.022,.048,.015,white)
  d.block(x-.019,rail+.021,z+.008,.016,.017,.002,glass)
  d.block(x-.022,rail+.062,z,.035,.008,.023,white,metal)
}

// 导航盘只需要区域晕渲。多取一圈相邻的山脊，日轮内没有地台的切边。
export function dialMesh(detail=false){
  const n=166,v=[],t=[]
  for(let j=0;j<=n;j++){
    const x=2*j/n-1,axis=railZ(x)
    for(let i=0;i<=n;i++){
      const z=2*i/n-1,k=j*(n+1)+i
      v.push(x,grade(x,z),z,z-axis)
      if(j<n&&i<n)t.push(k,k+1,k+n+1,k+1,k+n+1,k+n+2)
    }
  }
  if(detail)landmarks(v,t,false)
  return [new Float32Array(v),new Uint32Array(t),t.length]
}
