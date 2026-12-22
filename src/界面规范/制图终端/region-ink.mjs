// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
import {strait,ocean,lift,stations} from './corridor.mjs'

export const miniatureInk=`
vec3 coat(float strand,vec3 normal,vec3 lamp){
  vec3 key=vec3(1.,.919,.018);
  float light=dot(normalize(vec3(-.44,.65,-.52)+lamp*.81),normal);
  float lit=clamp(.43+.47*light+.12*normal.y,.11,1.);
  vec3 paper=vec3(.92,.937,.95);
  vec3 wall=vec3(.545,.584,.61);
  vec3 dark=vec3(.06,.084,.104);
  vec3 facing=mix(wall,paper,lit);
  if(strand<2.5)facing=mix(vec3(.249,.302,.33),paper,lit*.922);
  else if(strand<3.5)facing=dark+lit*.11;
  else if(strand<4.5)facing=key*(.83+.22*lit);
  else if(strand<5.5)facing+=.067;
  else facing=vec3(.111,.171,.213)+.07*lit;
  return facing;
}`

// 暗色圆盘和纸上全线图使用同一个标高、同一条线路。控制线宽用像素。
// 斜视时体积来自真实曲面和深度遮挡，俯视时以晕渲分开山谷与水面。
export const regionShader=`
float softStroke(float height, float weight) {
  float delta=max(.000001,fwidth(height));
  float value=abs(fract(height+.5)-.5)/delta;
  return (1.-smoothstep(max(0.,weight-.47),weight+.54,value))*(1.-smoothstep(.24,.59,delta));
}
// 在海面上沿镜面方向找初次相交的岸坡，同时检查独立的桥板、主墩。
// 斜视时倒影拉长，俯视时退到构件下面。保留弱排线与局部扫光。
vec3 estuary(vec3 p,float time){
  vec2 uv=p.xz;
  float phase=uv.y*117.+.87*sin(uv.x*65.+uv.y*3.6+time*.73)+time*.92;
  float wave=sin(phase)+.49*cos(phase*2.57-time*.513+uv.x*194.);
  vec3 camera=vec3(basis.x*basis.w,basis.z,basis.y*basis.w)/.17;
  vec2 slope=(uv-camera.xz)*${lift}/max(.14,camera.y-p.y*${lift});
  vec2 sampleAt=uv+vec2(.0017,.0021)*wave;
  float falloff=0.;
  for(int step=1;step<=11;step++){
    float s=float(step);
    float t=.012*s+.0036*s*s;
    vec2 to=sampleAt+slope*t;
    float y=textureLod(siteLight,tile(to),0.).b;
    float mask=smoothstep(.004,.052,y-p.y-t);
    float strength=mask*(1.-smoothstep(.029,.49,t));
    falloff=max(falloff,strength);
  }
  vec3 navy=vec3(.296,.379,.44);
  vec3 water=mix(vec3(.569,.645,.697),vec3(.698,.773,.815),smoothstep(.061,.286,abs(uv.x)));
  water=mix(water,navy,falloff*(.62+.21*wave));
  float shore=textureLod(siteLight,tile(uv),4.).b;
  water+=vec3(.074,.139,.117)*smoothstep(.068,.17,shore);
  vec2 deck=sampleAt+slope*(${strait.deck}-.039-${ocean});
  float ramp=clamp((abs(deck.x)-${strait.end})/.362,0.,1.);
  float bow=ramp*ramp*ramp*(10.+ramp*(6.*ramp-15.));
  float edge=abs(deck.y-mix(${strait.line},deck.x<0.?${stations[0].z}:${stations[2].z},bow));
  float span=(1.-smoothstep(.155,.206,abs(deck.x)))*(1.-smoothstep(.013,.023,edge));
  water=mix(water,navy*.71,clamp(.687*span,0.,1.));
  float columns[4]=float[4](${strait.piers.join(',')});
  for(int i=0;i<4;i++){
    vec2 point=vec2(columns[i],${strait.line});
    float t=clamp(dot(point-sampleAt,slope)/max(.001,dot(slope,slope)),0.,.182);
    vec2 base=abs(point-sampleAt-slope*t)/vec2(.011,.025);
    float pier=1.-smoothstep(.74,1.38,max(base.x,base.y));
    water=mix(water,vec3(.754,.815,.824),.52*pier*(1.-t*3.52));
  }
  float stripe=softStroke(phase*.477+.018*wave,.65);
  float glint=smoothstep(1.116,1.48,wave)*smoothstep(.04,.326,abs(uv.y+.534*uv.x));
  return water+.011*wave+vec3(.159,.131,.096)*stripe*glint;
}


// 在世界坐标上叠印。网格、洞沟、日照和站点圈与地形一起转动。
// 纸缘的方格留在屏幕上，镜头转向时阈值没有随机相位。
uniform vec2 windowPx;
float grit(vec2 p) {
  vec3 r=fract(p.xyx*vec3(.1031,.1030,.0973));
  r+=dot(r,r.yzx+33.33);
  return fract((r.x+r.y)*r.z);
}
float silt(vec2 v){
  vec2 p=floor(v);
  vec2 f=fract(v);f=f*f*(3.-2.*f);
  return mix(mix(grit(p),grit(p+vec2(1.,0.)),f.x),
             mix(grit(p+vec2(0.,1.)),grit(p+1.),f.x),f.y);
}
float tileFade(vec2 p) {
  vec2 a=abs(tile(p)-.5);
  return 1.-smoothstep(.391,.495,max(a.x,a.y));
}
float incision(float t,float width){
  return 1.-smoothstep(0.,max(1.e-5,fwidth(t))*width,abs(t));
}
vec3 surveyInk(vec3 p, vec3 ink) {
  vec2 q=p.xz;
  vec2 chartPos=q*4.;
  float meshLine=mesh(chartPos,.359);
  float ticks=pins(chartPos*5.,.663);
  ink=mix(ink,vec3(.126,.184,.207),.053*meshLine+.174*ticks);
  vec2 mark=abs(fract(chartPos+.5)-.5)/max(vec2(.00001),fwidth(chartPos));
  float registration=(1.-smoothstep(2.61,4.04,max(mark.x,mark.y)))*(1.-smoothstep(.24,.864,min(mark.x,mark.y)));
  ink=mix(ink,vec3(.118,.123,.137),.51*registration);
  return ink;
}

vec3 glacier(vec3 p,vec3 facet,vec3 sun,float trace,float wet){
  vec2 axis=p.xz;
  float tilt=rock.w;
  vec3 n=normalize(mix(rock.xyz,facet,.324));
  float east=smoothstep(.058,.76,axis.x);
  float steep=1.-smoothstep(.61,.994,n.y);
  float light=dot(sun,n);
  float upland=smoothstep(.148,.718,p.y);
  float filterWidth=max(length(dFdx(axis)),length(dFdy(axis)));
  float factor=(1.-smoothstep(.0024,.0106,filterWidth));
  // 短纹跟着等高面的位差变化，保留桥头、码头和天线脚下的阴影。
  vec2 joint=vec2(axis.x+.47*axis.y,axis.y-.38*axis.x);
  float chip=silt(joint*56.+.291*p.y);
  float scar=abs(silt(joint*vec2(175.,93.)+p.y*vec2(6.,4.)+chip)-.44);
  float flake=abs(silt(joint*251.+p.y*8.+chip)-.5);
  float band=abs(fract(p.y*36.+chip*.61+joint.x*24.+flake)-.5);
  float line=1.-smoothstep(.007,.174,band);
  float fine=((scar-.248)*.282+(flake-.23)*.203+(chip-.503)*.116-.071*line)*(.14+.86*steep)*factor;
  float y=clamp(.944+.215*(light-.71)+.034*upland-.054*tilt+fine,.38,1.025);
  float shade=tileFade(axis);
  float crevice=clamp(ridges(p),-.052,.084)*shade;
  vec3 base=mix(vec3(.963,.972,.987),vec3(.993,.973,.94),east);
  vec3 color=base*y-crevice*vec3(1.,.921,.81);
  color*=1.-vec3(.226,.193,.157)*sunshine(p)*shade;
  float survey=softStroke(p.y*6.+1.,.651);
  color=mix(color,vec3(.12,.168,.2),(.285*trace+.193*survey)*(1.-.501*steep));
  // 远岸只保留短调子。亮脊的暖边与海面冷调分开。
  color+=vec3(.036,.024,.006)*max(-tilt,0.)*smoothstep(.24,.764,p.y);
  return color;
}

vec3 seaChart(vec3 p,float t){
  vec2 q=p.xz;
  float near=1.-smoothstep(.156,.375,length(q-vec2(0.,.143)));
  vec3 water=vec3(.784,.844,.872);
  if(near>.0)water=mix(water,estuary(p,t)*.442+vec3(.413,.447,.457),near);
  float depth=q.y-.15*abs(q.x)-.086*cos(q.x*5.+q.y*2.056)+.024*cos(q.x*16.86+q.y*2.);
  depth+=.056*sin(4.05*q.x+q.y*8.1)+.027*sin(18.81*q.x-4.712*q.y);
  float foam=softStroke(depth*14.84,.481);
  float tide=softStroke(depth*3.71,.69);
  float grid=softStroke((q.y-.375*q.x)*58.,.3);
  float glow=1.-smoothstep(.0,.349,abs(depth-.31+.012*sin(t*.532)));
  water+=vec3(.035,.032,.023)*grid;
  water=mix(water,vec3(.294,.385,.446),.312*foam+.249*tide);
  water+=vec3(.073,.067,.052)*glow;
  return water;
}

// 在版心连续保留全部表面，只有纸边逐级退到方块、网点、空白。
vec4 paperEdge(vec3 ink){
  vec2 frag=gl_FragCoord.xy;
  float pitch=clamp(min(windowPx.x,windowPx.y)*.013,5.,17.);
  vec2 uv=(frag-.5*windowPx)/windowPx;
  vec2 a=abs(uv);
  float cell=1.-smoothstep(.239,.566,a.y);
  float band=1.-smoothstep(.255,.554,a.x);
  float field=mix(.317,1.,band)*cell;
  float mist=1.-smoothstep(.272,.528,a.y+.097*a.x);
  float gradient=1.-smoothstep(.326,.529,a.x);
  float hard=field*mix(.45,1.,gradient);
  vec2 g=floor(frag/pitch);
  float score=grit(g+19.);
  float test=hard*1.33-.09+.184*(silt(g*.149)-.5);
  float amount=smoothstep(score-.11,score+.11,test);
  float grid=max(abs(fract(frag.x/pitch)-.5),abs(fract(frag.y/pitch)-.5));
  float size=.13+.37*smoothstep(.12,.93,test);
  float stamp=1.-smoothstep(size-.04,size+.019,grid);
  float distress=1.-smoothstep(.41,.895,hard);
  float point=(1.-smoothstep(.032,.113,grid))*distress*(1.-amount);
  ink=mix(vec3(.588,.636,.654),ink,1.-point);
  float inked=(.44+.56*mist)*mix(1.,stamp*(.134+.866*amount)+point*.77,distress);
  inked*=mix(.55,1.,smoothstep(.014,.114,frag.y/windowPx.y));
  return vec4(clamp(ink,0.,1.),clamp(inked,0.,1.));
}

vec4 chart(vec3 world, float strand, bool compass){
  vec2 plane=world.xz;
  float time=scene.y;
  bool daytime=compass&&scene.w>1.5;
  vec3 lamp=vec3(lightOffset.x*.236,0.,lightOffset.y*.223);
  vec3 sun=normalize(vec3(-.59,1.,-.483)+lamp);
  vec3 normal=normalize(cross(dFdx(world),dFdy(world)));
  if(normal.y<-.002)normal=-normal;
  float altitude=world.y;
  float slant=clamp(dot(sun,normalize(normal*vec3(.375,1.,.375))),-.6,1.);
  vec3 key=vec3(1.,.919,.018);
  if(strand>1.75){
    vec3 facing=coat(strand,normal,lamp);
    float shade=compass?0.:sunshine(world);
    facing*=vec3(1.)-vec3(.245,.218,.171)*shade;
    if(compass){
      // 站台灯光向站后延伸，覆盖升降井和阵列的五个检修基座。
      vec2 delta=plane-cursor.xy;
      if(cursor.x>.2)delta=(delta+vec2(.015,.157))*vec2(.89,.71);
      if(cursor.x<-.2)delta=(delta+vec2(.0,.104))*vec2(.96,.81);
      float reach=1.-smoothstep(.115,.292,length(delta));
      facing=daytime?mix(facing*vec3(.81,.855,.872),facing*vec3(1.073,.99,.703),reach):
        mix(facing*vec3(.76,.79,.848),facing*vec3(1.12,1.02,.514),reach);
      if(strand>3.5&&strand<4.5){
        float travel=1.-smoothstep(.006,.054,abs(plane.x-cursor.w));
        facing=mix(key,vec3(1.),travel);
      }
      float rim=1.-smoothstep(.721,.876,abs(plane.x));
      return vec4(facing,rim);
    }
    return paperEdge(facing);
  }
  float wet=1.-smoothstep(.0651,.083,altitude);
  float elev=altitude*(compass?16.:17.);
  float minor=softStroke(elev,.331);
  float major=softStroke(elev/4.,.73);
  float contour=max(major,minor*.62)*(1.-wet);
  float grids=mesh(plane*5.,.34);
  float dots=pins(plane*28.,.64);
  float waterlines=lines((plane.y-plane.x)*56.,.36);
  vec3 water=compass?vec3(.049,.085,.114):vec3(.338,.563,.633);
  vec3 fieldInk;
  if(compass){
    fieldInk=vec3(.086,.11,.135)+vec3(.109,.128,.148)*slant+altitude*.054;
    fieldInk=mix(fieldInk,water,wet);
    fieldInk+=vec3(.55,.645,.70)*((.095+.143*wet)*dots+.029*grids+.022*wet*waterlines);
    fieldInk=mix(fieldInk,vec3(.724,.778,.81),contour*.45);
    fieldInk+=.048*softStroke((altitude-.025*time)*4.,.43)*(1.-wet);
    if(daytime){
      fieldInk=vec3(.729,.776,.79)+.181*slant+.055*altitude;
      fieldInk=mix(fieldInk,vec3(.612,.7,.747),wet);
      fieldInk-=vec3(.39,.344,.32)*(contour+.021*grids+.224*dots);
      fieldInk+=.05*softStroke((altitude-.025*time)*4.,.43)*(1.-wet);
    }
  }else{
    fieldInk=glacier(world,normal,sun,contour,wet);
    if(wet>.001)fieldInk=mix(fieldInk,seaChart(world,time),wet);
    fieldInk=surveyInk(world,fieldInk);
    fieldInk=mix(fieldInk,vec3(.951,.955,.946),.291*smoothstep(.32,1.03,1.-gl_FragCoord.y/windowPx.y)*smoothstep(.63,1.,length(plane)));
  }
  // 水岸总比次等高线清楚，当前站周围限定一圈轻微的局部反光。
  float coast=1.-smoothstep(.00061,.00882,abs(altitude-.074));
  fieldInk=mix(fieldInk,compass?vec3(.54,.656,.72):vec3(.36,.524,.565),.42*coast);
  float local=length(plane-cursor.xy);
  float halo=(1.-smoothstep(.045,.24,local));
  fieldInk+=vec3(.055,.032,-.034)*halo*(1.-wet);
  if(!compass){
    float cars=1.-smoothstep(.024,.048,abs(plane.x-cursor.w));
    fieldInk*=1.-cars*.183*(1.-smoothstep(.006,.021,abs(strand-.014)));
    return paperEdge(fieldInk);
  }
  // 导航盘只用灯照线路。主图的铁轨与桥面由独立几何面绘制。
  float dist=abs(strand)/max(.000001,fwidth(strand));
  float ends=fittings?0.:1.-smoothstep(.754,.9,abs(plane.x));
  float weight=cursor.z*1.09;
  vec3 railColor=mix(key,vec3(1.),1.-smoothstep(.004,.034,abs(plane.x-cursor.w)));
  fieldInk=mix(fieldInk,vec3(.054,.063,.068),ends*(1.-smoothstep(weight*1.47,weight*1.47+1.,dist)));
  fieldInk=mix(fieldInk,railColor,ends*(1.-smoothstep(weight*.666,weight*.666+1.,dist)));
  float pulse=fract(time*.271+.038);
  float ping=1.-smoothstep(.0015,.008,abs(local-.033-.274*pulse));
  fieldInk+=(daytime?vec3(-.226,-.24,-.28):key*.21)*ping*(1.-pulse);
  // 站点的斜线环与轨道都落在同一张地面上。指针只改变其上方的方位。
  float measured=length(plane-cursor.xy);
  float band=smoothstep(.061,.076,measured)*(1.-smoothstep(.127,.133,measured));
  float hatch=softStroke((plane.x-plane.y)*58.,.42);
  fieldInk=mix(fieldInk,daytime?vec3(.145,.208,.219):key,band*hatch*(daytime?.43:.244));
  float fade=1.-smoothstep(.54,1.025,length(plane*vec2(.94,plane.y<0.?.939:1.281)));
  if(fittings)fade*=1.-smoothstep(.423,.63,-plane.y);
  return vec4(clamp(fieldInk,0.,1.),fade);
}`
