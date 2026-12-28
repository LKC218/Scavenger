// AC-130 展示和实战共用。新部件用校正后的机体系，+Z 朝前，+X 朝左。
// 归档中的旧桨叶和炮管已焊入机身。仅重建当前实例的索引，保留桨毂、翼梁和舱门。
import { GUNSHIP_GUNS, GUNSHIP_MOUNTS } from './固定翼炮艇档案.mjs';

const HUBS = [[-10.02,3.92],[-4.58,3.70],[4.58,3.70],[10.02,3.92]];
const BASE_HUBS = [[-10.15,3.97],[-5.06,3.78],[5.06,3.78],[10.15,3.97]];
const STEEL = 0x525c62, DARK = 0x282f35, RIM = 0x899296, BODY = 0x6d767b;

function stripBakedParts(T, hull, slug, hubs, propZ) {
  const base = slug === 'US_AC130_Base', spooky = slug === 'US_AC130U';
  // 原始坐标和运行时正好相反。按各批次管口包围盒裁面，保留其他材质、底座和机侧天线。
  function barrel(x, y, z) {
    if (x > -1.96 || x < -4.68 || y < 1.39 || y > 2.06) return false;
    if (base) return (Math.abs(z + 5.477) < .205 && Math.abs(y - 1.60) < .20)
      || (x < -2.34 && Math.abs(z - 4.965) < .21 && Math.abs(y - 1.82) < .23);
    if (spooky && x < -2.055 && Math.abs(z - .61) < .15 && Math.abs(y - 1.65) < .18) return true;
    return (x < (spooky ? -2.38 : -2.10) && Math.abs(z + 7.42) < .16 && Math.abs(y - 1.6) < .16)
      || (x < -1.98 && x > -3.64 && Math.abs(z - 2.036) < .18 && Math.abs(y - 1.78) < .20);
  }
  const privateGeo = new Map(), point = new T.Vector3();
  let blades = 0, guns = 0;
  hull.traverse(mesh => {
    if (!mesh.isMesh || mesh.userData.isStylizedOutline || !mesh.geometry.index) return;
    const g = mesh.geometry, pos = g.attributes.position, index = g.index;
    const part = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const { x, y, z } = point.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(z + propZ) < (base ? .195 : .094)) {
        const hub = hubs[Math.abs(x) > 7.3 ? 3 : 2];
        const r = Math.hypot(Math.abs(x) - hub[0], y - hub[1]);
        if (r > .32 && r < 2.18) part[i] = 1;
      } else if (barrel(x, y, z)) part[i] = 2;
    }
    const keep = [];
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i), b = index.getX(i+1), c = index.getX(i+2);
      if (part[a] && part[a] === part[b] && part[b] === part[c]) {
        if (part[a] === 1) blades++; else guns++;
      } else keep.push(a,b,c);
    }
    if (keep.length === index.count) return;
    const copy = g.clone();
    copy.setIndex(keep);
    privateGeo.set(g,copy);
    mesh.geometry = copy;
  });
  hull.traverse(obj => {
    if (obj.userData.isStylizedOutline && privateGeo.has(obj.geometry)) obj.geometry = privateGeo.get(obj.geometry);
  });
  return { blades, guns, release() { for (const g of privateGeo.values()) g.dispose(); privateGeo.clear(); } };
}

// 同一刚体的表面合并为一份顶点色网格，避免每节炮管、每片叶尖各占一次绘制。
function batch(T) {
  const xyz = [], rgb = [], normals = [];
  function add(g, tint, x, y, z, rotation = 0) {
    g.rotateZ(rotation).translate(x,y,z);
    const col = new T.Color(tint), { position: p, normal: n } = g.attributes;
    for (let j = 0; j < (g.index?.count ?? p.count); j++) {
      const i = g.index ? g.index.getX(j) : j;
      xyz.push(p.getX(i),p.getY(i),p.getZ(i));
      normals.push(n.getX(i),n.getY(i),n.getZ(i));
      rgb.push(col.r,col.g,col.b);
    }
    g.dispose();
  }
  return {
    add,
    tube(x,y,z,len,r,tint,end=r,open=false) {
      add(new T.CylinderGeometry(end,r,len,16,1,open),tint,x,y,z,-Math.PI/2);
    },
    finish() {
      const g = new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
      g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
      g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      return g;
    },
  };
}

function propeller(T, blades) {
  const b = batch(T);
  // 沿半径逐段扫掠，桨根有明显扭角，最外两段是浅色警示带与深色包边。
  const sections = blades === 4
    ? [[.22,0,.08,.09],[.52,0,.15,.074],[.88,0,.203,.064],[1.46,0,.201,.05],
      [1.91,0,.185,.032],[2.05,0,.17,.019],[2.13,0,.14,.012]]
    : [[.22,0,.078,.075],[.52,0,.112,.062],[.88,-.03,.175,.05],
      [1.46,-.095,.163,.032],[1.88,-.22,.115,.018],[2.012,-.30,.083,.012],[2.064,-.345,.034,.01]];
  for (let j = 0; j < blades; j++) {
    const turn = j * 2 * Math.PI / blades;
    for (let k = 1; k < sections.length; k++) {
      const edge = ([y,x,w,d]) => [[x-w,y,-d],[x+w,y,d],[x+w,y,d+.032],[x-w,y,-d+.032]];
      const a = edge(sections[k-1]), c = edge(sections[k]), points = [];
      for (let i = 0; i < 4; i++) {
        const n = (i+1)%4;
        points.push(...a[i],...c[i],...a[n], ...c[i],...c[n],...a[n]);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(points,3));
      g.computeVertexNormals();
      b.add(g,k === 5 ? 0xd3d5c8 : k === 1 ? STEEL : 0x22292e,0,0,0,turn);
    }
  }
  return b.finish();
}

export function buildGunshipRig(T, hull, body, slug = 'US_AC130J') {
  const base = slug === 'US_AC130_Base', spooky = slug === 'US_AC130U';
  const hubs = base ? BASE_HUBS : HUBS, propZ = base ? 3.52 : 6.04, blades = spooky ? 4 : 6;
  const cut = stripBakedParts(T,hull,slug,hubs,propZ);
  const material = new T.MeshStandardMaterial({ vertexColors:true, metalness:.23, roughness:.61 });
  const root = new T.Group();
  root.name = slug.slice(3) + '_moving_parts';
  body.add(root);
  function mount(name, g, count = 0) {
    const mesh = count ? new T.InstancedMesh(g,material,count) : new T.Mesh(g,material);
    mesh.name = name;
    mesh.castShadow = Boolean(count);
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  }
  const props = mount(spooky ? 'four_blade_propellers' : 'six_blade_propellers',propeller(T,blades),4);
  props.instanceMatrix.setUsage(T.DynamicDrawUsage);
  props.boundingSphere = new T.Sphere(new T.Vector3(0,3.81,propZ),12.5);
  const mat = new T.Matrix4(), fittings = batch(T);
  // 桨毂接缝、短舱进气唇口和暗腔。和炮架共用一批，不逐发动机追加绘制。
  for (const [x,y] of hubs) {
    fittings.add(new T.TorusGeometry(.348,.041,6,24),DARK,x,y,propZ+.03);
    fittings.add(new T.TorusGeometry(.288,.019,6,24),RIM,x,y,propZ+.27);
    fittings.add(new T.TorusGeometry(.225,.03,6,20).scale(1.23,.67,1),STEEL,x,y-.44,propZ-.247);
    fittings.add(new T.CircleGeometry(.226,20).scale(1.23,.67,1),0x151d23,x,y-.44,propZ-.25);
  }
  // 低可视度机型标记沿垂尾两侧排布。仅表示 130 系列，不引用真实部队机号。
  if (!base) for (const side of [-1,1]) {
    const x = side > 0 ? .15 : -.267;
    function stripe(y,z,h,w,tint) {
      fittings.add(new T.BoxGeometry(.016,h,w),tint,x,y,z);
    }
    stripe(9.97,-11.68,.093,1.52,STEEL);
    stripe(9.82,-11.68,.042,1.52,RIM);
    for (const [digit,segments] of ['bc','abcdg','abcdef'].entries()) {
      const z = -11.68 + side*(1-digit)*.46;
      for (const seg of segments) {
        const col = 'bc'.includes(seg) ? -1 : 'ef'.includes(seg) ? 1 : 0;
        const row = 'afb'.includes(seg) ? 1 : seg === 'g' ? 0 : -1;
        stripe(9.17 + row*(col ? .155 : .308), z + side*col*.145,
          col ? .314 : .084, col ? .084 : .328,0x394349);
      }
    }
  }
  const guns = GUNSHIP_GUNS[slug].map(({ id, caliberMm }) => {
    const { x, y, z, length, recoil, duration } = GUNSHIP_MOUNTS[slug][id];
    const rotary = caliberMm === 25, heavy = caliberMm === 105;
    const r = heavy ? .215 : caliberMm === 40 ? .147 : .126;
    fittings.tube(x,y,z,.34,r*1.76,STEEL);
    fittings.tube(x+.16,y,z,.17,r*1.57,DARK);
    fittings.tube(x+.246,y,z,.035,r*1.42,RIM);
    const b = batch(T);
    if (rotary) {
      // 五管和套环共用刚体。只在演示或真实射击时转动，停火后自然滑停。
      b.tube(.16,0,0,.32,.151,STEEL);
      for (let i=0; i<5; i++) {
        const a=i*2*Math.PI/5, dy=.079*Math.cos(a), dz=.079*Math.sin(a);
        b.tube((length+.26)/2,dy,dz,length-.26,.032,STEEL);
        b.tube(length-.03,dy,dz,.06,.034,RIM);
        b.tube(length+.002,dy,dz,.006,.022,0x080b0d);
      }
      for (const a of [.35,.63]) b.tube(a,0,0,.06,.12,DARK);
    } else {
      const sleeve = Math.min(1, length*.5);
      b.tube(sleeve*.42,0,0,sleeve*1.08,r*1.2,BODY,r);
      b.tube(sleeve*.98,0,0,.14,r*1.1,DARK);
      b.tube((length+sleeve)/2,0,0,length-sleeve,r*.79,STEEL,r*.64);
      for (const a of [.39,.68,.87]) b.tube(sleeve*a,0,0,.038,r*1.24,RIM);
      b.tube(length-.139,0,0,.242,r*.81,DARK);
      b.tube(length-.036,0,0,.072,r*.84,RIM);
      b.tube(length+.003,0,0,.012,r*.6,0x080b0d);
    }
    const barrel = mount(heavy ? 'M102_105' : rotary ? 'GAU12_25' : caliberMm === 40 ? 'Bofors_40' : 'Bushmaster_30',b.finish());
    const pivot = new T.Group();
    pivot.position.set(x,y,z); root.add(pivot); pivot.add(barrel);
    const tip = new T.Object3D();
    tip.position.x = length; barrel.add(tip);
    return { id, barrel, pivot, tip, recoil, duration, rotary, age:10 };
  });
  const sensorMount = base ? [0,.71,11.03] : [.62,.67,12.90];
  const eyes = [sensorMount,base ? [1.99,.56,4.34] : [1.32,.62,-4.85]].map(([x,y,z],i) => {
    fittings.add(new T.CylinderGeometry(.36,.31,.45,16),STEEL,x,y+.32,z);
    const b = batch(T);
    b.add(new T.SphereGeometry(.445,20,12),BODY,0,0,0);
    b.tube(.35,0,0,.098,.274,DARK);
    b.tube(.404,0,0,.026,.237,RIM);
    b.tube(.425,0,0,.026,.212,0x111c23);
    b.tube(.449,.04,.035,.048,.127,0x24545d);
    b.tube(.446,-.096,-.09,.042,.061,0x647785);
    b.tube(.475,.085,.09,.01,.038,0xaad2d0);
    const eye = mount('EO_IR_'+i,b.finish());
    eye.position.set(x,y,z);
    return eye;
  });
  mount('port_fittings',fittings.finish());
  const target = new T.Vector3(), muzzle = new T.Vector3(), delta = new T.Vector3();
  let phase = 0, demoTime = 0, live = false;
  function spin(angle) {
    for (let i = 0; i < hubs.length; i++) {
      const [x,y] = hubs[i];
      props.setMatrixAt(i,mat.makeRotationZ(angle + i*.38).setPosition(x,y,propZ));
    }
    props.instanceMatrix.needsUpdate = true;
  }
  function move(gun, dt, yaw, elevation, spinDt = dt) {
    const { barrel, pivot, recoil, duration, rotary } = gun;
    gun.age += dt;
    const f = gun.age / duration;
    const kick = f >= 1 ? 0 : f < .10 ? f * 10 : (1-f)**2 / .81;
    barrel.position.x = -recoil*kick;
    if (rotary) barrel.rotation.x = (barrel.rotation.x + spinDt*14*T.MathUtils.clamp((.65-gun.age)*4,0,1)) % (2*Math.PI);
    pivot.rotation.set(0,yaw,elevation,'YZX');
  }
  function aimGun(g,dt,shooting) {
    delta.subVectors(target,g.pivot.position);
    const yaw = Math.atan2(-delta.z,delta.x);
    const elevation = Math.atan2(delta.y,Math.hypot(delta.x,delta.z));
    // 跟随时限幅，已获准击发时用当前炮位精确对准结算点，避免快速横移时相差一帧。
    move(g,dt,shooting ? yaw : T.MathUtils.clamp(yaw,-.83,.83),shooting ? elevation : T.MathUtils.clamp(elevation,-.75,.09));
  }
  function aimEyes(yaw,pitch) {
    eyes[0].rotation.set(0,yaw,pitch,'YZX');
    eyes[1].rotation.set(0,yaw+.12,pitch-.06,'YZX');
  }
  function reset() {
    spin(0); phase = demoTime = 0;
    aimEyes(-.82,-.42);
    for (const gun of guns) { gun.age = 10; gun.barrel.rotation.x = 0; move(gun,0,0,-.07); }
    live = false;
  }
  reset();
  return {
    sensorMount,
    demo(dt,on) {
      if (!on) { if (live) reset(); return; }
      live = true;
      const t = demoTime = (demoTime + dt) % 6;
      phase = (phase + dt * 4.2) % (Math.PI*2);
      spin(phase);
      aimEyes(-.62+.85*Math.sin(t*Math.PI/3),-.54+.26*Math.cos(t*Math.PI/1.5));
      guns[0].age = t >= 1.2 && t < 2.4 ? (t-1.2)%.24 : 10;
      if (spooky) guns[1].age = t >= 2.55 && t < 3.5 ? (t-2.55)%.6 : 10;
      guns.at(-1).age = t >= 3.5 ? t-3.5 : 10;
      for (const g of guns) move(g,0,.15*Math.sin(t*Math.PI/3),-.18+.10*Math.cos(t*Math.PI/3),dt);
    },
    step(dt,side,ground) {
      phase = (phase + dt*9.8) % (Math.PI*2);
      spin(phase);
      const p = side.aim;
      target.set(p.x,ground,p.z);
      body.worldToLocal(target);
      for (const g of guns) aimGun(g,dt,false);
      if (side.focus) {
        target.set(side.focus.x,ground,side.focus.z);
        body.worldToLocal(target);
      }
      aimEyes(Math.atan2(-target.z,target.x),Math.atan2(target.y,Math.hypot(target.x,target.z)));
    },
    fire(id,point) {
      const g = guns.find(gun=>gun.id === id);
      if (!g) return null;
      g.age = 0;
      if (point) {
        target.set(point.x,point.y,point.z);
        body.worldToLocal(target);
        aimGun(g,0,true);
      }
      g.tip.getWorldPosition(muzzle);
      return { x:muzzle.x, y:muzzle.y, z:muzzle.z };
    },
    snapshot() {
      return { removed:[cut.blades,cut.guns], phase, blades, guns:guns.map(g=>g.id), rotaryPhase:guns[0].barrel.rotation.x,
        recoil:guns.map(g=>Math.abs(g.barrel.position.x)), sensorYaw:eyes[0].rotation.y };
    },
    dispose() {
      cut.release();
      props.dispose();
      root.traverse(o=>o.geometry?.dispose());
      material.dispose();
      root.removeFromParent();
    },
  };
}
