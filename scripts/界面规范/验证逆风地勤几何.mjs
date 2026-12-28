// 直接核对 Worker 同源的顶点、拓扑与装配。无浏览器、Three.js 或第三方模型依赖。
import assert from 'node:assert/strict';
import { buildCrew } from '../../src/主入口/地标建模/逆风地勤/构建.mjs';
import { SPEC, SURFACE, SHAPES } from '../../src/主入口/地标建模/逆风地勤/规格.mjs';

import { BEATS, DURATION, sampleCrew, beatIndex } from '../../src/主入口/地标建模/逆风地勤/贴脸表演.mjs';

const { parts } = buildCrew();
assert.deepEqual(parts, buildCrew().parts, '重复构建结果不一致');
const xyz = [0, 1, 2];
const point = (mesh, i) => xyz.map(k => mesh.positions[3*i+k]);
const material = (mesh, i) => mesh.channels[4*i+3];

function inspect(mesh) {
  const { positions, normals, index, channels, ao } = mesh;
  const count = positions.length / 3;
  assert.ok(index instanceof Uint16Array && index.length%3 === 0 && count < 65536);
  assert.ok(positions.every(Number.isFinite) && normals.length === positions.length);
  assert.equal(ao.length, count);
  assert.equal(channels.length, count*4);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const n = Math.hypot(...xyz.map(k => normals[i*3+k])) / 32767;
    assert.ok(Math.abs(n-1) < .0001);
    assert.ok(Object.values(SURFACE).includes(material(mesh,i)));
    for (const k of xyz) {
      min[k] = Math.min(min[k], positions[i*3+k]);
      max[k] = Math.max(max[k], positions[i*3+k]);
    }
  }
  assert.ok(index.every(i => i < count));
  assert.equal(new Set(index).size, count);
  // 三角形面积在构建时已由 Batch.finish() 逐面检查。
  return { vertices: count, triangles: index.length/3, min, max,
    bytes: Object.values(mesh).reduce((n, v) => n + v.byteLength, 0) };
}

// 单独检查掌面和指甲。按每条无向边的连接数、正反向及连通分量核对封闭性。
function surface(mesh, kind) {
  const edges = new Map(), roots = new Map();
  const root = v => {
    if (!roots.has(v)) roots.set(v, v);
    while (roots.get(v) !== v) v = roots.get(v);
    return v;
  };
  for (let i = 0; i < mesh.index.length; i+=3) {
    const tri = [...mesh.index.subarray(i, i+3)];
    if (material(mesh, tri[0]) !== kind) continue;
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k+1)%3];
      assert.equal(material(mesh, b), kind);
      roots.set(root(a), root(b));
      const key = Math.min(a,b)*65536 + Math.max(a,b);
      const row = edges.get(key) ?? [0,0];
      row[0]++;
      row[1] += a < b ? 1 : -1;
      edges.set(key,row);
    }
  }
  for (const [n, balance] of edges.values()) {
    assert.equal(n, 2, '非流形边或曲面未闭合');
    assert.equal(balance, 0, '相邻三角形绕序不一致');
  }
  return { components: new Set([...roots.keys()].map(root)).size, vertices: [...roots.keys()] };
}

const report = Object.fromEntries(Object.entries(parts).map(([name, mesh]) => [name, inspect(mesh)]));
const skin = surface(parts.hand, SURFACE.finger), nails = surface(parts.hand, SURFACE.nail);
assert.equal(skin.components, 1);
assert.equal(nails.components, 5);
assert.equal(SPEC.fingers.length, 5);
for (const [, , x, y] of SPEC.fingers) {
  const atTip = ([a,b,c]) => Math.hypot(a-x, SPEC.originY-b-y) < 9 && c > 24;
  assert.ok(skin.vertices.some(i => atTip(point(parts.hand,i))), '指腹未接触正面');
}
const [px,py,pz] = SPEC.palm;
const sleeve = Array.from({ length:report.body.vertices }, (_,i) => point(parts.body,i));
assert.ok(sleeve.some(([a,b,c]) => Math.hypot(a-px,b+py+66-SPEC.originY,c-pz) < 1), '右前臂未对接腕带');
const { top, jaw } = SPEC.reference;
const chin = Math.min(...Array.from({length: report.head.vertices}, (_,i) =>
  material(parts.head, i) === SURFACE.cheek ? parts.head.positions[i*3+1] : Infinity));
const height = report.head.max[1]-chin;
assert.ok(Math.abs(height / (jaw-top) - 1) < .025);
const triangles = Object.values(report).reduce((n, p) => n+p.triangles, 0);
assert.ok(triangles+2 <= 24000);
// 形态使用同一组索引，只向 GPU 上传压缩差量。覆盖端点和插值中的定位、法线与回环。
const {head} = parts;
const bounds = {};
for (const name of SHAPES) {
  const pos = head[name+'Delta'], norm = head[name+'Normal'];
  assert.ok(pos instanceof Int16Array && norm instanceof Int8Array);
  assert.equal(pos.length,head.positions.length);
  assert.equal(norm.length,head.normals.length);
  let maxDelta = 0, maxTongueY = -Infinity;
  for(let i=0;i<pos.length;i+=3) {
    const drift = Math.hypot(...xyz.map(k=>pos[i+k]/256));
    maxDelta = Math.max(maxDelta,drift);
    const len = Math.hypot(...xyz.map(k=>head.normals[i+k]/32767+norm[i+k]/63.5));
    assert.ok(Math.abs(len-1)<.015, name+' 压缩法线超差');
    const mat = material(head,i/3);
    if (mat === SURFACE.tongue) maxTongueY = Math.max(maxTongueY,SPEC.originY-head.positions[i+1]-pos[i+1]/256);
    if ([SURFACE.eye,SURFACE.lid,SURFACE.lower,SURFACE.shell,SURFACE.metal].includes(mat)) assert.equal(drift,0);
  }
  assert.ok(maxDelta>5 && maxDelta<90);
  if (['pout','sleep','notice'].includes(name)) assert.ok(maxTongueY<370,'闭口时舌头过低');
  bounds[name] = {maxDelta,maxTongueY};
}
assert.deepEqual(sampleCrew(0),sampleCrew(DURATION));
for(const [index,[,t]] of BEATS.entries()){
  assert.equal(beatIndex(t),index);
  const p=sampleCrew(t);
  const loop=sampleCrew(t+DURATION);
  assert.ok(Math.abs(p.mist-loop.mist)<1e-10);
  assert.deepEqual(p,{...loop,mist:p.mist});
  const shape=['sleep','notice','smile','pout','press','slip'][index];
  assert.deepEqual([...p.weights],SHAPES.map(key=>Number(key===shape)));
}
const samples=DURATION*60;
let prev=sampleCrew(0);
for(let frame=1;frame<=samples;frame++){
  const pose=sampleCrew(frame/60);
  for(const values of [pose.head,pose.body,pose.wrist,pose.eyes,pose.weights]) assert.ok(values.every(Number.isFinite));
  assert.ok(pose.weights.every(w=>w>=0 && w<=1) && pose.weights.reduce((a,b)=>a+b)<=1.000001);
  assert.ok(pose.mist>=0 && pose.mist<=1 && pose.wrist[5]>=0 && pose.wrist[5]<=1);
  assert.ok(Math.abs(pose.body[1]-prev.body[1])<12 && Math.abs(pose.wrist[1]-prev.wrist[1])<12);
  assert.ok(Math.abs(pose.head[2]-prev.head[2])<.05);
  for (const k of [0,2]) assert.ok(Math.hypot(pose.eyes[k],pose.eyes[k+1])<1);
  prev=pose;
}
console.log(JSON.stringify({ duration:DURATION, samples, beats:BEATS, bounds, parts:report, triangles, skinComponents:skin.components, nails:nails.components,
  deterministic:true, headHeight:height, referenceHeight:jaw-top },null,2));
