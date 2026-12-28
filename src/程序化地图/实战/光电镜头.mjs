import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { localRigToWorld } from '../固定翼底座.mjs';

// 在原有迷雾和调色之后输出亮度。热源只染色已参与本帧绘制的物体，沿用其深度、遮挡与实例裁剪。
function makeThermalPass() {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, polarity: { value: 1 } },
    vertexShader: `varying vec2 uv0;
      void main(){uv0=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform sampler2D tDiffuse;
      uniform float polarity;
      varying vec2 uv0;
      void main(){
        vec3 c=texture2D(tDiffuse,uv0).rgb;
        float y=dot(c,vec3(0.2126,0.7152,0.0722));
        float heat=smoothstep(0.61,0.985,y);
        float flame=smoothstep(0.19,0.70,c.r-c.b);
        float intensity=min(0.985,0.085+0.56*y+0.305*heat+0.21*flame);
        if(polarity<0.) intensity=1.-intensity;
        gl_FragColor=vec4(vec3(intensity),1.);
      }`,
  });
}

export function createSensor(rt) {
  const { camera, state, renderer, support, composer, combatSystem } = rt;
  const saved = camera.clone(), view = camera.clone(), pipView = camera.clone();
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), proj = new THREE.Vector3();
  let thermal, lastPip = -Infinity;
  const eye = {}, mount = [.62,.67,12.9];
  const mainLevel = { last:-Infinity }, pipLevel = { last:-Infinity };
  function bearing(cam = view) {
    // 从相机右轴读取屏幕朝向，正下视时也有确定的方位。
    const e = cam.matrixWorld.elements;
    return (Math.atan2(e[2], e[0]) * 180 / Math.PI + 360) % 360;
  }

  function levelView(cam, focus, ground) {
    const level = cam === view ? mainLevel : pipLevel;
    const x = focus.x - eye.x, z = focus.z - eye.z;
    const now = performance.now(), dt = (now - level.last) * .001;
    level.last = now;
    // 正常斜视以世界竖直为上。把地图北当作上方会令南视倒立、东西向横躺。
    cam.up.set(0,1,0);
    if (x*x + z*z <= ((eye.y-ground)*.05)**2) {
      // 近乎垂直时方位不确定，沿用上帧。退出该区域时逐渐恢复，避免穿越机腹瞬翻。
      if (dt >= .4) level.yaw = 0;
      else level.yaw ??= bearing(cam) * Math.PI/180;
    } else if (level.yaw != null && dt < .4) {
      const d = Math.atan2(x,-z) - level.yaw;
      const turn = Math.atan2(Math.sin(d),Math.cos(d));
      const step = dt * 2 * Math.PI;
      if (Math.abs(turn) > step) level.yaw += Math.sign(turn) * step;
      else level.yaw = null;
    } else level.yaw = null;
    if (level.yaw != null) cam.up.set(Math.sin(level.yaw),0,-Math.cos(level.yaw));
    cam.lookAt(focus.x, ground, focus.z);
  }

  const changed = [], uniforms = new Map(), originals = new WeakMap();
  const height = (x, z) => support.heightAt(x, z) || 0;
  function orient(st, focus, zoom, aspect, cam = view) {
    localRigToWorld(st.unit, st.unit.rig?.gunshipRig?.sensorMount ?? mount, eye);
    const half = 69 / zoom;
    cam.left = -half * aspect;
    cam.right = half * aspect;
    cam.top = half;
    cam.bottom = -half;
    cam.position.set(eye.x, eye.y, eye.z);
    levelView(cam, focus, height(focus.x, focus.z));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return cam;
  }

  function pick(x, y) {
    ray.setFromCamera(ndc.set(x * 2 - 1, 1 - y * 2), view);
    const { origin, direction } = ray.ray;
    if (direction.y > -0.025) return null;
    // 沿实际高度场取第一次交点，二分修正山坡遮挡。
    function above(t) {
      return origin.y + direction.y * t > height(origin.x + t * direction.x, origin.z + t * direction.z);
    }
    let a = 0, b = Math.max(0, (origin.y - (support.hf?.maxH ?? 260)) / -direction.y);
    while (b < 6000 && above(b)) { a = b; b += 8; }
    if (b >= 6000) return null;
    for (let i = 0; i < 11; i++) {
      const t = (a + b) / 2;
      if (above(t)) a = t;
      else b = t;
    }
    return { x: origin.x + b * direction.x, z: origin.z + b * direction.z };
  }

  function project(p, width, h, sensor) {
    proj.set(p.x, height(p.x, p.z) + 0.3, p.z).project(sensor ? view : camera);
    return { x: (proj.x + 1) * width * 0.5, y: (1 - proj.y) * h * 0.5 };
  }

  // 只保存当前帧可见材质的原值。弱引用不阻碍流式模型释放，复用 Color 避免每帧分配。
  // 540p 下小目标只占数个像素，单独提高可见实体的响应，避免与道路灰度混在一起。
  let heatLevel = .38;
  function lightMaterial(mat) {
    const scale = mat?.uniforms?.uAlbedoScale;
    if (scale && mat.name === 'ScavengerHordeImpostorAtlasShader') {
      if (!uniforms.has(scale)) uniforms.set(scale,scale.value);
      scale.value = 20;
    }
    if (!mat?.emissive) return;
    let entry = originals.get(mat);
    if (!entry) {
      entry = { color:new THREE.Color(), intensity:0, active:false };
      originals.set(mat,entry);
    }
    if (entry.active) return;
    entry.active = true;
    entry.color.copy(mat.emissive);
    entry.intensity = mat.emissiveIntensity;
    changed.push(mat);
    // 保留原光照的明暗，给爆闪留出高光余量。
    mat.emissive.setRGB(1,1,1);
    mat.emissiveIntensity = heatLevel;
  }
  function lightMesh(obj) {
    if (!obj.isMesh || obj.userData.isStylizedOutline || obj.name.includes('shadow') || obj.name.includes('footprint')) return;
    if (Array.isArray(obj.material)) obj.material.forEach(lightMaterial);
    else lightMaterial(obj.material);
  }
  function illuminate(root, level = .38) {
    heatLevel = level;
    root?.traverseVisible(lightMesh);
  }

  // 动态部署的炮艇可能直到退出光电才首次进入主视锥。按实战通道提前提交机身、
  // 座舱玻璃双面和实例桨叶的程序，不绘制、不强制读取编译状态。
  const prepared = new WeakSet();
  let viewMaterials;
  function prepareAirframe(node) {
    if (!node || prepared.has(node)) return;
    const target = renderer.getRenderTarget();
    const first = renderer.info.programs?.length;
    try {
      renderer.setRenderTarget(composer.renderTarget1);
      renderer.compile(node, camera, rt.scene);
      // 转过半圈后，视野里可能第一次出现非实例的普通实体、背面投影和透明裁剪投影。
      // 普通冷启动缓存随全精度升级释放，这三个程序由镜头持有，不复制机体贴图。
      if (!viewMaterials) {
        const geometry = new THREE.PlaneGeometry(), mask = new THREE.Texture();
        const cutout = new THREE.MeshDepthMaterial({ map:mask, alphaTest:.5, side:THREE.BackSide });
        viewMaterials = [cutout, new THREE.MeshDepthMaterial({ side:THREE.BackSide }),
          new THREE.MeshStandardMaterial()];
        try {
          const mesh = new THREE.Mesh(geometry, cutout);
          for (const material of viewMaterials) {
            mesh.material = material;
            renderer.compile(mesh, camera, rt.scene);
          }
        } finally {
          geometry.dispose();
          mask.dispose();
          cutout.map = null;
        }
      }
      rt.fn.prepareNewBindings(first);
      prepared.add(node);
    } finally {
      renderer.setRenderTarget(target);
    }
  }

  function prepareThermal() {
    if (thermal) return;
    const first = renderer.info.programs?.length;
    thermal = makeThermalPass();
    thermal.enabled = false;
    composer.addPass(thermal);
    // 选中炮艇时预编译两个全屏变体。只提交编译，不提交绘制或分配新渲染目标。
    const target = renderer.getRenderTarget(), geometry = new THREE.PlaneGeometry(2,2);
    // FullScreenQuad 只有位置和 UV。多余的法线会产生不同的 HAS_NORMAL 变体。
    geometry.deleteAttribute('normal');
    const quad = new THREE.Mesh(geometry, thermal.material);
    try {
      renderer.setRenderTarget(null);
      renderer.compile(quad,view);
      if (rt.dioramaGradePass?.material) {
        quad.material = rt.dioramaGradePass.material;
        renderer.setRenderTarget(composer.renderTarget2);
        renderer.compile(quad,view);
      }
      rt.fn.prepareNewBindings(first);
    } finally {
      renderer.setRenderTarget(target);
      geometry.dispose();
    }
  }

  function render(st, cam, mode) {
    const node = st.unit.node, lines = rt.tacticalLines3D.root;
    const visible = node.visible, marked = lines.visible;
    saved.copy(camera, false);
    try {
      rt.v.sensorRendering = true;
      camera.copy(cam, false);
      node.visible = false;
      lines.visible = false;
      if (mode) {
        prepareThermal();
        thermal.enabled = true;
        thermal.uniforms.polarity.value = mode === 1 ? 1 : -1;
        const lab = rt.v.airLabController;
        for (const t of lab?.staticTargets || []) if (t.alive) illuminate(t.group);
        illuminate(lab?.hordeMesh, .94);
        illuminate(combatSystem.hordeRenderer?.root, .94);
        for (const u of combatSystem.heroUnits) if (u !== st.unit && u.alive !== false) illuminate(u.node);
      }
      rt.fn.renderMainScene();
    } finally {
      if (thermal) thermal.enabled = false;
      for (const [uniform, value] of uniforms) uniform.value = value;
      uniforms.clear();
      for (const mat of changed) {
        const entry = originals.get(mat);
        mat.emissive.copy(entry.color);
        mat.emissiveIntensity = entry.intensity;
        entry.active = false;
      }
      changed.length = 0;
      rt.v.sensorRendering = false;
      camera.copy(saved, false);
      node.visible = visible;
      lines.visible = marked;
    }
  }

  function pip(st, mode, now, force) {
    if (!mode || rt.pipCamCtrl.isStaticMode()) return false;
    if (!force && now - lastPip < 125) return true;
    lastPip = now;
    const c = st.side, canvas = rt.pipCanvas, ctx = canvas.getContext('2d');
    const focus = mode === 2 ? c.impact || c.lastShot || c.aim : c.hold?.target || c.queue[0]?.target || st.orbitCenter;
    orient(st, focus, mode === 2 ? 4 : 1.6, state.internalWidth / state.internalHeight, pipView);
    render(st, pipView, 0);
    const src = renderer.domElement;
    const w = src.height * canvas.width / canvas.height;
    ctx.drawImage(src, (src.width - w) / 2, 0, w, src.height, 0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.strokeStyle = 'white';
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.moveTo(-17, 0); ctx.lineTo(17, 0);
    ctx.moveTo(0, -17); ctx.lineTo(0, 17);
    ctx.stroke(); ctx.restore();
    return true;
  }
  return {
    view, orient, bearing, pick, pip, project, prepareThermal, prepareAirframe,
    render: (st, mode) => render(st, view, mode),
    dispose() {
      viewMaterials?.forEach(material => material.dispose());
      if (thermal) { composer.removePass(thermal); thermal.dispose(); }
    },
  };
}
