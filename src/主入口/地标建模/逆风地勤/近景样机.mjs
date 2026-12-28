import * as T from 'three';
import { BEATS, DURATION, beatIndex, createPose, sampleCrew } from './贴脸表演.mjs';
import { SPEC, SHAPES } from './规格.mjs';
import { createCrewMaterial } from './树脂材质.mjs';

const keys = Object.keys(SPEC.views);
const clamp = T.MathUtils.clamp;

// 每次开启独立构建、转移所有权。取消时不留排队回调、Worker 或常驻纹理。
function generate(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./构建.mjs', import.meta.url), { type: 'module' });
    const stop = () => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => { stop(); reject(signal.reason); };
    worker.onmessage = e => { stop(); resolve(e.data); };
    worker.onerror = e => { stop(); reject(new Error(e.message || '逆风地勤建模失败')); };
    signal.addEventListener('abort', abort, { once: true });
  });
}

// Three r187 的异步编译结束后，首用仍会同步取链接日志和参数位置。
// 给两个程序分别留一次浏览器调度机会。缺少缓存接口时保留渲染器自身的首用路径。
async function prepareBindings(renderer, material, signal) {
  const program = renderer.properties?.get(material)?.currentProgram;
  if (!program?.getUniforms) return;
  await new Promise((resolve,reject)=>{
    const id = requestAnimationFrame(()=>{
      signal.removeEventListener('abort',cancel);
      resolve();
    });
    const cancel = ()=>{
      cancelAnimationFrame(id);
      reject(signal.reason);
    };
    signal.addEventListener('abort',cancel,{once:true});
  });
  signal.throwIfAborted();
  program.getUniforms();
}

function makeGeometry(part) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(part.positions, 3));
  g.setAttribute('normal', new T.BufferAttribute(part.normals, 3, true));
  g.setAttribute('pigment', new T.BufferAttribute(part.channels, 4, true));
  g.setAttribute('occlusion', new T.BufferAttribute(part.ao, 1, true));
  for (const key of SHAPES) {
    for (const suffix of ['Delta','Normal']) {
      const attr = key+suffix;
      if (part[attr]) g.setAttribute(attr,new T.BufferAttribute(part[attr],3));
    }
  }
  g.setIndex(new T.BufferAttribute(part.index, 1));
  g.computeBoundingSphere();
  return g;
}

export async function createCrewPreview(renderer, signal, openedAt, still) {
  const { parts, buildMs, bakeMs } = await generate(signal);
  signal.throwIfAborted();
  const builtAt = performance.now();
  const stage = new T.Scene();
  const orbit = new T.Group();
  const actor = new T.Group();
  orbit.add(actor);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  camera.position.z = 1200;
  stage.add(orbit);
  const material = createCrewMaterial();
  // 直接绘制时靠深度只减淡远景。静止时读回同一像素的预乘颜色，连同减淡层一次合成。
  const overlay = { value: null };
  const cached = { value: false };
  const backdrop = { value: false };
  let backdropAt = -Infinity;
  const haze = { value: new T.Vector3() };
  const prints = { value: SPEC.fingers.map(()=>new T.Vector3()) };
  const slide = { value: 0 };
  const veil = new T.Mesh(new T.PlaneGeometry(1,1), new T.ShaderMaterial({
    uniforms: { overlay, cached, backdrop, haze, prints, slide },
    transparent: true, premultipliedAlpha: true, depthWrite: false, toneMapped: false,
    vertexShader: 'void main(){ gl_Position = vec4(position.xy*2.,.999,1.); }',
    fragmentShader: `
      uniform sampler2D overlay;
      uniform bool cached, backdrop;
      uniform vec3 haze, prints[5];
      uniform float slide;
      void main(){
        vec4 fade=vec4(vec3(246.,245.,242.)/255.,1.)*.56;
        vec4 layer=cached || backdrop ? texelFetch(overlay,ivec2(gl_FragCoord.xy),0) : vec4(0.);
        // 背景上的呼气残痕停留在接触位置。前景由深度或合成图遮住。
        if (haze.z>0.) {
          vec2 q=(gl_FragCoord.xy-haze.xy)*vec2(.008,.014);
          float h=(1.-smoothstep(.28,1.,dot(q,q)))*haze.z;
          fade+=h*vec4(.36,.375,.39,.39);
          // 擦过后留在原处的几道短痕，只在掌心范围评估距离。
          if (gl_FragCoord.x<prints[4].x+prints[4].z*1.7 && gl_FragCoord.x>prints[0].x-prints[0].z*2.) {
            float trail=0.;
            for(int i=0;i<5;i++){
              vec2 d=(gl_FragCoord.xy-prints[i].xy)/prints[i].z;
              float along=clamp(-d.y,0.,slide);
              d+=vec2(-.094,1.)*along;
              float r=dot(d,d);
              float film=(1.-smoothstep(.09,1.28,r))*(1.-.13*along);
              trail=max(trail,film);
            }
            fade=mix(fade,vec4(.58,.597,.591,.737),trail*haze.z*.71);
          }
        }
        gl_FragColor=cached ? layer+(1.-layer.a)*fade : fade+(1.-fade.a)*layer;
      }`,
  }));
  veil.frustumCulled = false;
  stage.add(veil);
  const meshes = {};
  const last = { calls: 0, triangles: 0, peakCalls: 0, peakTriangles: 0 };
  let composition, changedAt = 0, cameraDirty = true;
  let setupCalls = 0, setupTriangles = 0;
  let firstDrawMs = null;
  let firstFrameMs = null;
  let mode, yaw, pitch, zoom;
  let disposed = false;
  const uniform = material.uniforms;
  const pose = createPose(), pivot = new T.Vector3(), anchor = new T.Vector3();
  const touch = sampleCrew(7.61);
  const finger = new T.Vector3();
  const cuffPivot = new T.Vector3(0,SPEC.originY-76,0);
  const touchRotation = new T.Euler(touch.wrist[3],0,touch.wrist[4]);
  let playing = !still, playhead = still ? BEATS[2][1] : 0;
  let stamp = null, performing = true, poseDirty = true;

  function playback(on) {
    if (on && mode==='hand') reset();
    playing = on;
    backdropAt = -Infinity;
    backdrop.value = false;
    stamp = null;
    if (playing && !performing) {
      performing = true;
      playhead = BEATS[2][1];
    }
    poseDirty = true;
    invalidate();
  }

  function seek(time) {
    if (!Number.isFinite(time)) return;
    if (mode === 'hand') reset();
    performing = true;
    playhead = ((time % DURATION)+DURATION)%DURATION;
    playback(false);
  }

  function animate(now) {
    if (!playing && !poseDirty) return;
    if (playing) {
      if (stamp !== null) playhead = (playhead+Math.max(0,now-stamp)/1000)%DURATION;
      stamp = Math.max(stamp ?? now,now);
      cached.value = false;
    }
    poseDirty = false;
    const {head,body,eyes,weights,wrist} = sampleCrew(performing ? playhead : BEATS[2][1],pose);
    uniform.uWeights.value = weights;
    uniform.uLids.value.set(eyes[4],eyes[5]);
    uniform.uLook.value.fromArray(eyes);
    uniform.uPress.value = weights[SHAPES.indexOf('press')];
    uniform.uPressure.value = performing ? wrist[5] : 1;
    const {hand,head:skull} = meshes;
    const [x,y,z] = SPEC.palm;
    const offset = uniform.uWrist.value;
    if (performing) {
      offset.set(wrist[0],-wrist[1],wrist[2]);
      actor.scale.setScalar(body[2]);
      actor.position.set(body[0],-body[1],0);
      hand.rotation.set(wrist[3],0,wrist[4]);
      skull.rotation.set(head[0],head[1],head[2],'ZXY');
    } else {
      offset.set(0,0,0);
      actor.scale.setScalar(1);
      actor.position.set(0,0,0);
      hand.rotation.set(0,0,0);
      skull.rotation.set(0,0,mode==='smile' ? SPEC.smileTilt : 0);
    }
    // 两个网格围绕腕带内同一点连接。手臂末端采用完全相同的平移。
    pivot.copy(cuffPivot).applyQuaternion(hand.quaternion);
    if (mode==='hand') hand.position.set(0,-SPEC.originY,0);
    else hand.position.set(x,cuffPivot.y-y,z).add(offset).sub(pivot);
    const py = SPEC.originY-SPEC.headPivot[1];
    pivot.set(0,py,0).applyQuaternion(skull.quaternion);
    skull.position.set(0,py-(performing?head[3]:0),performing?head[4]:0).sub(pivot);
  }

  function traceGlass() {
    const sx=renderer.domElement.width/(camera.right-camera.left);
    const sy=renderer.domElement.height/(camera.top-camera.bottom);
    if (!performing || !pose.mist || Math.abs(yaw)>=.35 || Math.abs(pitch)>=.35) {
      haze.value.z=0;
      return;
    }
    const opacity=pose.mist*(1-T.MathUtils.smoothstep(Math.max(Math.abs(yaw),Math.abs(pitch)),.12,.35));
    anchor.set(25,-89,166).applyEuler(orbit.rotation);
    haze.value.set((anchor.x-camera.left)*sx,(anchor.y-camera.bottom)*sy,opacity);
    // 将手滑起点投影到玻璃，暂停、倒放和跳到任意时刻都得到相同残痕。
    const [x,y,z]=SPEC.palm;
    const {wrist,body}=touch;
    pivot.set(x+wrist[0],cuffPivot.y-y-wrist[1],z+wrist[2]);
    slide.value=clamp((pose.wrist[1]-wrist[1]+pose.body[1]-body[1])/17,0,6);
    for(let i=0;i<prints.value.length;i++){
      const [,,tx,ty,r]=SPEC.fingers[i];
      finger.set(tx,SPEC.originY-ty,22).sub(cuffPivot).applyEuler(touchRotation).add(pivot).multiplyScalar(body[2]);
      finger.x+=body[0];
      finger.y-=body[1];
      finger.applyEuler(orbit.rotation);
      prints.value[i].set((finger.x-camera.left)*sx,(finger.y-camera.bottom)*sy,r*sy*body[2]);
    }
  }

  function invalidate() {
    cached.value = false;
    cameraDirty = true;
    changedAt = performance.now();
  }

  function releaseImage() {
    overlay.value?.dispose();
    overlay.value = null;
    backdropAt = -Infinity;
    backdrop.value = false;
    cached.value = false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const mesh of Object.values(meshes)) mesh.geometry.dispose();
    material.dispose();
    releaseImage();
    veil.geometry.dispose();
    veil.material.dispose();
    stage.clear();
  }

  function reset(next = 'smile') {
    invalidate();
    mode = next;
    const view = SPEC.views[next];
    yaw = view.yaw;
    pitch = view.pitch;
    zoom = 1;
    const palm = mode === 'hand';
    meshes.body.visible = meshes.head.visible = !palm;
    performing = false;
    playhead = BEATS[2][1];
    playback(false);
  }

  function frameModel({clean, aspect}) {
    const view = SPEC.views[mode];
    const palm = mode === 'hand';
    // 基线画布有最小宽度。按展台实际显示比例投影，竖屏把角色放在出击按钮下方。
    const below = !clean && aspect < .8;
    const fit = below ? Math.max(2.5, 1.14/aspect) : Math.max(1, (clean ? 1.14 : 1.72) / aspect);
    const span = view.span / zoom * fit * (!clean && !below && mode==='smile' && aspect<2 ? 1.037 : 1);
    const width = span*aspect;
    const center = palm ? view.x : SPEC.views.front.x*Math.cos(yaw) + SPEC.views.side.x*Math.sin(yaw);
    const anchor = clean || below ? .5 : .704;
    camera.left = center - width*anchor;
    camera.right = camera.left + width;
    const y = palm ? 0 : SPEC.originY;
    camera.top = y - view.y + span*(below ? .58 : .5);
    camera.bottom = camera.top - span;
    camera.updateProjectionMatrix();
    orbit.rotation.set(pitch,yaw,0,'XYZ');
    cameraDirty = false;
  }

  try {
    for (const [name, part] of Object.entries(parts)) {
      const mesh = new T.Mesh(makeGeometry(part), material);
      mesh.name = '逆风地勤-' + name;
      meshes[name] = mesh;
      actor.add(mesh);
    }
    reset();
    performing = true;
    playhead = still ? BEATS[2][1] : 0;
    playback(!still);
    await renderer.compileAsync(stage,camera);
    signal.throwIfAborted();
    await prepareBindings(renderer,material,signal);
    await prepareBindings(renderer,veil.material,signal);
  } catch (error) {
    dispose();
    throw error;
  }
  const readyAt = performance.now();
  const buffers = [...Object.values(meshes),veil].flatMap(({geometry:g})=>
    [g.index,...Object.values(g.attributes)].map(attr=>attr.array.byteLength));
  const bufferBytes = buffers.reduce((sum,size)=>sum+size,0);
  const resources = { buildMs, bakeMs, bufferBytes, compileAndSetupMs: readyAt-builtAt, readyMs: readyAt-openedAt };

  return {
    dispose,
    reset() {
      reset();
      performing = true;
      playhead = still ? BEATS[2][1] : 0;
      playback(!still);
    },
    seek,
    get playing() { return playing; },
    suspend() { stamp = null; backdropAt = -Infinity; },
    motion(stopped) {
      if (still === stopped) return;
      still = stopped;
      if (still || performing) playback(!still);
    },
    key(k) {
      if (k===' ') {
        playback(!playing);
        return true;
      }
      if (k==='[' || k===']') {
        const i = (beatIndex(playhead)+(k==='[' ? -1 : 1)+BEATS.length)%BEATS.length;
        seek(BEATS[i][1]);
        return true;
      }
      const name = keys[Number(k)-1];
      if (!name) return false;
      reset(name);
      return true;
    },
    turn(dx,dy) {
      invalidate();
      yaw = (yaw+dx) % (2*Math.PI);
      pitch = clamp(pitch+dy,-Math.PI/2,Math.PI/2);
    },
    dolly(delta) {
      invalidate();
      zoom = clamp(zoom*Math.exp(-delta*.001),0.65,1.95);
    },
    stats() {
      const image = overlay.value?.image;
      return { ...resources, ...last, firstDrawMs, firstFrameMs, mode, yaw, pitch, zoom,
        performing, playing, playhead, duration: DURATION, beat: BEATS[beatIndex(playhead)][0],
        backdrop: backdrop.value, cached: cached.value, colorBytes: image ? image.width*image.height*4 : 0,
        gpuGeometries: renderer.info.memory.geometries, gpuTextures: renderer.info.memory.textures };
    },
    prepare(comp, now) {
      setupCalls = setupTriangles = 0;
      animate(now);
      if (comp !== composition) {
        releaseImage();
        composition = comp;
        invalidate();
      }
      // 停止操作后只复制一次主画布解析过抗锯齿的透明前景。无需读回 CPU 或另建深度缓冲。
      if (disposed || playing || comp.clean || cameraDirty || cached.value || now-changedAt < 120) return;
      const {width,height} = renderer.domElement;
      overlay.value ??= new T.FramebufferTexture(width,height);
      orbit.visible = true;
      veil.visible = false;
      renderer.info.reset();
      renderer.render(stage,camera);
      setupCalls = renderer.info.render.calls;
      setupTriangles = renderer.info.render.triangles;
      renderer.copyFramebufferToTexture(overlay.value);
      renderer.info.reset();
      cached.value = true;
    },
    // 一张 RGBA8 图根据播放状态存前景或远景。背景包含阴影和水面，使用相同相位。
    reuseBackdrop(now) {
      backdrop.value = playing && now-backdropAt >= 0 && now-backdropAt < 1000/36;
      return backdrop.value;
    },
    captureBackdrop(now) {
      const {width,height} = renderer.domElement;
      overlay.value ??= new T.FramebufferTexture(width,height);
      renderer.copyFramebufferToTexture(overlay.value);
      backdropAt = now;
    },
    render(comp) {
      if (disposed) return;
      const {clean} = comp;
      if (clean) releaseImage();
      const started = firstDrawMs === null ? performance.now() : 0;
      if (clean || cameraDirty) frameModel(comp);
      if (!clean) traceGlass();
      veil.visible = !clean;
      orbit.visible = !cached.value;
      const auto = renderer.autoClear;
      renderer.info.reset();
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(stage,camera);
      } finally {
        renderer.autoClear = auto;
      }
      last.calls = renderer.info.render.calls + (clean ? 0 : setupCalls);
      last.triangles = renderer.info.render.triangles + (clean ? 0 : setupTriangles);
      last.peakCalls = Math.max(last.calls, last.peakCalls);
      last.peakTriangles = Math.max(last.triangles, last.peakTriangles);
      if (firstDrawMs === null) {
        const end = performance.now();
        firstDrawMs = end-started;
        firstFrameMs = end-openedAt;
      }
      return last;
    },
  };
}
