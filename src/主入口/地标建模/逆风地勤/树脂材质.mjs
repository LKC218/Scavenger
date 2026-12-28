import * as T from 'three';
import { SPEC, SURFACE, SHAPES } from './规格.mjs';

// 三个部件共用一个着色程序，材质号随顶点传递。局部纹理坐标固定在模型上，不使用屏幕噪声。
export function createCrewMaterial() {
  const [big, small] = SPEC.eyes;
  const eye = e => new T.Vector4(e.x, e.y, e.z, e.r);
  const mat = new T.ShaderMaterial({
    defines: Object.fromEntries(Object.entries(SURFACE).map(([name,key])=>['MAT_'+name.toUpperCase(),key])),
    uniforms: {
      uBig: { value: eye(big) },
      uSmall: { value: eye(small) },
      uTips: { value: SPEC.fingers.map(([, , x,y,r])=>new T.Vector3(x,y,r)) },
      uWeights: { value: new Float32Array(SHAPES.length) },
      uLook: { value: new T.Vector4() },
      uLids: { value: new T.Vector2() },
      uWrist: { value: new T.Vector3() },
      uPressure: { value: 0 },
      uPress: { value: 0 },
      uOriginY: { value: SPEC.originY },
    },
    vertexShader: `
      attribute vec4 pigment;
      attribute float occlusion;
      ${SHAPES.map(key=>'attribute vec3 '+key+'Delta, '+key+'Normal;').join('\n')}
      uniform float uWeights[${SHAPES.length}];
      uniform vec4 uBig, uSmall;
      uniform vec3 uWrist;
      uniform vec2 uLids;
      uniform float uOriginY, uPressure;
      varying vec3 vN, vP, vBase;
      varying float vOcclusion;
      flat varying int vKind;
      void main() {
        vBase = pigment.rgb;
        vKind = int(pigment.w*255.0+0.5);
        vP = vec3(position.x,uOriginY-position.y,position.z);
        vec3 q = position, n = normal;
        vOcclusion = occlusion;
        if (vKind==MAT_LOWER || vKind==MAT_LID || vKind==MAT_LASH) {
          bool large = vP.x < 20.;
          vec3 c = (large ? uBig : uSmall).xyz;
          c.y = uOriginY - c.y;
          float closure = large ? uLids.x : uLids.y;
          float wink = smoothstep(1.67,2.79,closure);
          float a = mix(closure,1.423,wink) - 1.55;
          if (vKind==MAT_LOWER) {
            float tilt = ((q.x-c.x)/(large?uBig.w:uSmall.w)) * (large?-1.:1.);
            a = 1.55 - mix(.10,1.687-.20*tilt,wink);
          }
          mat2 R = mat2(cos(a),sin(a),-sin(a),cos(a));
          q.yz = c.yz + R*(q.yz-c.yz);
          n.yz = R*n.yz;
          vOcclusion = .95;
        } else if(vKind==MAT_FOREARM) {
          // 以延伸到腕带里的臂轴为锚点，肘部只承担部分位移，袖口保持接缝。
          float w = smoothstep(.02,.94,pigment.r);
          vBase.r = .71;
          q += uWrist * w;
        } else if(vKind==MAT_FINGER || vKind==MAT_NAIL) {
          float distal = smoothstep(52.,136.,-vP.y);
          float loose = (1.-uPressure);
          q.x *= 1. - loose*distal*.15;
          q.z += loose*(distal*32. - 4.*smoothstep(12.,26.,q.z));
          q.z -= uPressure*max(0.,q.z-22.)*.92;
          n.xy *= 1.-.68*uPressure*smoothstep(17.,26.,vP.z);
        } else if(vKind==MAT_CHEEK || vKind==MAT_ENAMEL || vKind==MAT_TONGUE || vKind==MAT_RESIN) {
          ${SHAPES.map((key,i)=>'q += '+key+'Delta*(uWeights['+i+']/256.); n += '+key+'Normal*(uWeights['+i+']/63.5);').join('\n')}
          vP = vec3(q.x,uOriginY-q.y,q.z);
        }
        vN = normalMatrix*n;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(q,1.);
      }`,
    fragmentShader: `
      uniform vec4 uBig, uSmall;
      uniform vec3 uTips[5];
      uniform vec4 uLook;
      uniform vec2 uLids;
      uniform float uPressure, uPress;
      varying vec3 vN, vP, vBase;
      varying float vOcclusion;
      flat varying int vKind;
      float sat(float v){ return clamp(v,0.,1.); }
      float hash(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float dab(vec2 p, float r){
        return 1.-smoothstep(r*.58,r+0.5,length(p));
      }
      float spot(vec2 p, vec2 center, float r){return dab(p-center,r);}
      float sunDot(vec3 n, vec3 light, float gloss){
        return pow(sat(dot(n,normalize(light+vec3(0.,0.,1.)))),gloss);
      }
      void main(){
        vec3 n=normalize(vN);
        vec3 p=vP;
        vec3 base=vBase;
        vec3 light=normalize(vec3(-.52,.76,.64));
        vec3 bounce=normalize(vec3(.66,.04,.83));
        float facing=sat(n.z);
        float rim=pow(1.-facing,3.);
        float rough=.7;
        float ao=smoothstep(.05,1.,vOcclusion);
        float grain=hash(floor(p*1.65))-.5;
        float flakes=hash(floor(p*.38));
        float speckle=hash(floor(p*.19));
        float glint=0.;
        float skin=0.;
        if (vKind==MAT_CHEEK || vKind==MAT_SKIN || vKind==MAT_FINGER || vKind==MAT_FOREARM || vKind==MAT_LID || vKind==MAT_NOSE || vKind==MAT_LOWER) {
          skin=1.;
          rough=.78;
          base*=1.+.065*grain+.033*(flakes-.5)+.024*(speckle-.5);
          if (vKind==MAT_NOSE) {
            base=mix(vec3(.64,.625,.34),base,smoothstep(146.,155.,p.z));
            float dent=length((vec2(abs(p.x-26.),p.y)-vec2(7.6,289.))*vec2(1.,1.13));
            base*=.52+.48*smoothstep(2.,7.8,dent);
            rough=.39;
            glint+=.52*sunDot(n,light,70.)+.09*spot(p.xy,vec2(22.,275.),5.2);
          }
          if(vKind==MAT_LID || vKind==MAT_LOWER) {
            rough=.55;
            glint+=.041*sunDot(n,light,43.);
          }
          if(vKind==MAT_CHEEK && p.z>42.) {
            vec2 q=p.xy;
            vec2 stain=q-vec2(-68.,321.);
            stain.y+=stain.x*.61;
            float mark=1.-smoothstep(.14,1.2,length(stain*vec2(.042,.068))+.48*(flakes-.5)+.46*grain);
            mark+=.29*dab((stain-vec2(-5.,8.))*vec2(.76,.9),15.+speckle*7.);
            base=mix(base,vec3(.18,.14,.165),sat(mark)*(.71+grain*.37));
            vec2 f=vec2(abs(q.x-15.),q.y+min(0.,q.x)*.08);
            float dots=spot(f,vec2(44.,298.),2.7)+spot(f,vec2(54.,302.),1.85)
                    +spot(f,vec2(65.,297.),2.1)+spot(f,vec2(76.,292.),1.65)
                    +spot(f,vec2(37.,302.),1.4)+spot(f,vec2(59.,294.),1.3);
            base*=1.-.27*sat(dots);
            base*=1.-.05*step(.98,flakes)*sat((p.y-258.)/30.);
            base*=1.-.18*spot(q,vec2(27.,293.),18.);
            base*=1.-.1*spot(q,vec2(3.,349.),26.);
            vec4 e = q.x<21. ? uBig:uSmall;
            float edge = length(p-e.xyz)-e.w;
            base*=.44+.56*smoothstep(-.62,6.5,edge);
            // 笑肌和眼皮交界的次级弧线，接近侧脸时由实际曲面遮住。
            float fold=abs(length((q-e.xy)*vec2(.94,1.))-e.w-3.6);
            base*=1.-.085*(1.-smoothstep(.15,2.5,fold))*smoothstep(e.y+10.,e.y+21.,q.y);
            ao=mix(ao,.98,.6*(1.-smoothstep(0.,15.,edge)));
            ao*=mix(.19,1.,smoothstep(176.,253.,p.y));
            float blush=spot(q,vec2(71.,311.),41.)*uPress;
            base=mix(base,vec3(.84,.61,.385),blush*.57);
            glint+=blush*(.047+grain*.046);
            base=mix(base,vec3(.84,.62,.39),.20*spot(q,vec2(-54.,303.),27.));
          }
          // 头和手分件烘焙，颌下与腕带连接处补接触阴影。
          if(vKind==MAT_SKIN && p.y>340. && p.y<445.) {
            ao*=.24+.76*smoothstep(371.,446.,p.y);
          }
          if(vKind==MAT_FINGER){
            ao*=1.-.56*smoothstep(47.,66.,p.y);
            float pad=smoothstep(13.,24.,p.z);
            float d=100.;
            for(int i=0;i<5;i++) {
              vec2 offset=(p.xy-uTips[i].xy)/uTips[i].z;
              offset.x+=.09*sin(4.*offset.y)+.09*offset.y;
              d=min(d,length(offset*vec2(1.,.89)));
            }
            float printMask=pad*(1.-smoothstep(.68,.95,d));
            float lines=sin(38.*d+grain*.21)*(1.-smoothstep(.063,.118,fwidth(d)));
            base=mix(base,vec3(.82,.68,.50),.38*pad+.19*printMask);
            base+=printMask*(.058*lines+.04*uPressure);
            glint+=printMask*uPressure*(.026+.016*lines)+.2*pow(1.-abs(n.z),3.);
            float pads=spot((p.xy-vec2(28.,13.))*vec2(1.,.85),vec2(0.),26.)+spot(p.xy,vec2(-28.,14.),24.);
            base*=1.+.08*pads;
            glint+=.019*pads*pad;
            base*=1.-.088*spot(vec2(p.x*.45,p.y),vec2(0.,-43.),22.);
            float hinge=abs(sin((p.y+.22*p.x)*.12));
            base*=1.-pad*.12*(1.-smoothstep(.016,.19,hinge))*smoothstep(-125.,-95.,p.y)*(1.-smoothstep(-67.,-42.,p.y));
            float line=abs(p.y+9.+p.x*.28-.003*p.x*p.x);
            float arc=abs(length((p.xy-vec2(62.,22.))*vec2(.84,1.))-47.);
            float crease=min(line,arc);
            base*=1.-.11*(1.-smoothstep(.35,2.1,crease))*smoothstep(9.,22.,p.z)*(1.-smoothstep(31.,58.,length(p.xy)));
            rough=.64;
          }
        } else if(vKind==MAT_EYE) {
          vec4 e = p.x<20.?uBig:uSmall;
          vec3 d=(p-e.xyz)/e.w;
          vec2 aim = p.x<20.?uLook.xy:uLook.zw;
          vec3 gaze=vec3(aim,sqrt(max(.01,1.-dot(aim,aim))));
          float radius=length(normalize(d)-gaze);
          float pupil=1.-smoothstep(.295,.33,radius);
          float lid=p.x<20.?uLids.x:uLids.y;
          float clearance = d.y+cos(lid)*sqrt(max(0.,1.-d.x*d.x));
          base=mix(vec3(1.,.894,.707),vec3(.245,.21,.21),pupil);
          base=mix(base,vec3(.194,.171,.177),1.-smoothstep(.197,.248,radius));
          base*=1.-.13*spot(d.xy,aim,.13);
          base*=1.+.029*grain;
          glint=2.5*(1.-smoothstep(.036,.078,length(d.xy-aim+vec2(.105,.15))))
              +.23*(1.-smoothstep(.01,.045,length(d.xy-aim-vec2(.09,.105))));
          vec2 softbox=abs(vec2(n.x+.32,n.y-.42)+vec2(n.y,-n.x)*.29);
          glint+=.65*(1.-.84*pupil)*(1.-smoothstep(.093,.14,max(softbox.x,softbox.y*1.29)));
          glint+=.22*spot(vec2(n.x+.57,n.y-.41)*vec2(2.,1.),vec2(0.),.094);
          rough=.34;
          ao=mix(.68,1.,ao)*(.67+.33*smoothstep(-.16,.81,d.z));
          base*=.76+.24*smoothstep(-.09,.27,clearance);
          base+=.07*vec3(.8,.9,1.)*pupil*sat(n.y+.5);
        } else if(vKind==MAT_SHELL){
          rough=.43;
          float worn=1.-smoothstep(2.,8.,abs(p.y-179.-34.*(1.-sat((p.z+8.)/174.))));
          float wearNoise=.52*speckle+.28*flakes+.1*(grain+.5)+.1*hash(floor(p*.096));
          float chip=smoothstep(.795-worn*.21,.945-worn*.21,wearNoise);
          base=mix(base,vec3(.45,.385,.31),chip*(.47+.32*worn));
          base*=1.+grain*.106+.057*(flakes-.5);
          glint+=.23*sunDot(n,light,31.)+.047*worn*smoothstep(.34,.46,grain);
          if(p.z>60.) {
            float trim=p.y-156.-31.*(1.-pow(sat((p.z+8.)/180.),2.));
            glint+=.21*(1.-smoothstep(.55,2.,abs(trim-5.)))*(.8+.5*grain);
          }
          if(p.z>50. && p.y<161.) {
            float shadow=min(abs(p.x-22.),abs(abs(p.x)-70.));
            ao*=.69+.31*smoothstep(0.,8.,shadow);
          }
        } else if(vKind==MAT_TEXTILE || vKind==MAT_FOAM || vKind==MAT_LEATHER || vKind==MAT_VEST) {
          float weave=sin(p.x*2.8+p.z)*sin(p.y*2.8);
          base*=1.+grain*.17+.063*weave;
          if (vKind==MAT_VEST && p.z>0.) {
            float edge=abs(p.x)-mix(39.,14.,smoothstep(415.,562.,p.y));
            float stitch=abs(fract(p.y/5.)-.5);
            float hem=abs(edge-6.);
            base*=1.-.27*(1.-smoothstep(.1,1.2,hem))*smoothstep(.13,.25,stitch);
            base+=.11*spot(vec2(hem,stitch*5.),vec2(1.,1.5),1.18);
          }
          if(vKind==MAT_LEATHER) base+=.04*sin(p.y*2.1+p.z*.36);
          rough=vKind==MAT_LEATHER?.52:.91;
        } else if(vKind==MAT_METAL || vKind==MAT_ENAMEL || vKind==MAT_NAIL || vKind==MAT_TONGUE){
          rough=vKind==MAT_METAL?.32:.5;
          base*=1.+.09*grain;
          if(vKind==MAT_TONGUE) {
            ao=.35+.65*ao;
            glint+=.055*sunDot(n,light,33.);
          }
          if(vKind==MAT_ENAMEL) base*=.92+.09*fract(p.x*.31+p.y*.014);
          if(vKind==MAT_METAL) glint+=.38*sunDot(n,light,43.);
        } else if(vKind==MAT_HAIR){
          base*=1.+.104*sin(p.x*1.7+p.z*.86-p.y*.22)+.098*grain;
          rough=.46;
          glint+=.048*sunDot(n,light,16.);
        }
        // 柔和棚光、冷色轮廓与掌侧反光。背光处只给皮肤少量暖色透光。
        float nl=dot(n,light);
        vec3 key=vec3(1.08,1.,.94)*(.77*sat((nl+.10)/1.10));
        vec3 fill=vec3(.215,.207,.22)+n.y*.095+vec3(.19,.17,.15)*sat(dot(n,bounce));
        vec3 color=pow(base,vec3(2.2))*(key+fill)*(.26+.74*ao);
        color+=skin*vec3(.078,.031,.015)*sat(.5-nl)*(.25+.75*ao);
        color+=vec3(.96,.96,1.)*sunDot(n,light,mix(132.,11.,rough))*(.152-.125*rough)*ao;
        color+=vec3(.86,.94,1.)*(rim*.105+.17*pow(sat(dot(n,normalize(vec3(.85,.33,-.31)))),6.))*(.13+.87*ao);
        gl_FragColor=vec4(color+glint,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  // 同一着色器也用于衣服与掌面，这两批不上传表情缓冲。
  for (const key of SHAPES) {
    mat.defaultAttributeValues[key+'Delta'] = [0,0,0];
    mat.defaultAttributeValues[key+'Normal'] = [0,0,0];
  }
  return mat;
}
