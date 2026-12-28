import { SPEC } from './规格.mjs';

export const TAU = Math.PI * 2;
export const mix = (a, b, u) => a + (b - a) * u;
export const unit = a => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const sin = Math.sin, cos = Math.cos;
export const oval = (v, power) => Math.sign(v) * Math.abs(v) ** power;

// 均匀三次样条。除位置外，半径和截面形状也按同一参数插值。
export function spline(ctrl, u, loop = false) {
  const n = ctrl.length;
  const t = u * (loop ? n : n - 1);
  const k = Math.floor(t), v = t - k;
  const get = i => ctrl[loop ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  const a = get(k - 1), b = get(k), c = get(k + 1), d = get(k + 2);
  return b.map((x, i) => x + 0.5 * v * (c[i] - a[i] + v * (2 * a[i] - 5 * x + 4 * c[i] - d[i]
    + v * (3 * (x - c[i]) + d[i] - a[i]))));
}

export class Batch {
  pos = [];
  index = [];
  channels = [];
  offsets = {};
  mark(name) { this.offsets[name] = this.index.length / 3; }

  vertex(point, color, kind = 0) {
    this.pos.push(...point);
    this.channels.push((color >> 16) & 255, (color >> 8) & 255, color & 255, kind);
    return this.pos.length / 3 - 1;
  }

  face(a, b, c, reverse = false) {
    if (a === b || b === c || a === c) return;
    if (reverse) this.index.push(a, c, b);
    else this.index.push(a, b, c);
  }

  join(a, b, closed = true, reverse = false, omit) {
    const count = a.length;
    for (let i = 0; i < count - (closed ? 0 : 1); i++) {
      if (omit && omit(i)) continue;
      const j = (i + 1) % count;
      this.face(a[i], a[j], b[j], reverse);
      this.face(a[i], b[j], b[i], reverse);
    }
  }

  // 截面首尾共用索引，收口极点只建一个顶点，避免接缝与退化面。
  loft(rows, sides, color, kind, point, { reverse = false, closed = true } = {}) {
    let last;
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k];
      const pts = Array.from({ length: sides }, (_, i) => point(row, i / (closed ? sides : sides - 1), k));
      const pole = pts.every(p => p.every((v, i) => Math.abs(v - pts[0][i]) < 1e-6));
      const ids = pole ? Array(sides).fill(this.vertex(pts[0], color, kind))
        : pts.map(p => this.vertex(p, color, kind));
      if (last) this.join(last, ids, closed, reverse);
      last = ids;
    }
  }

  ball(center, radii, color, kind, slices = 12, stacks = 8, power = 1, warp) {
    const [x, y, z] = center;
    const [rx, ry, rz] = radii;
    const rows = Array.from({ length: stacks + 1 }, (_, i) => (i / stacks - 0.5) * Math.PI);
    this.loft(rows, slices, color, kind, (a, u) => {
      const latitude = Math.abs(cos(a)) < 1e-10 ? 0 : cos(a);
      const dx = rx * oval(latitude * sin(TAU * u), power);
      const dy = ry * oval(sin(a), power);
      const dz = rz * oval(latitude * cos(TAU * u), power);
      return warp ? warp(dx, dy, dz) : [x + dx, y + dy, z + dz];
    });
  }

  // 沿弧长方向平行运输截面，首个短轴可指定方向。弯管、耳罩、头发、指节共用。
  sweep(points, sides, color, kind, { axis, power = 1, cap = true, warp } = {}) {
    let across = axis;
    let last;
    for (let k = 0; k < points.length; k++) {
      const c = points[k];
      const tangent = unit(sub(points[Math.min(points.length - 1, k + 1)].slice(0, 3),
        points[Math.max(0, k - 1)].slice(0, 3)));
      if (!across) across = Math.abs(tangent[0]) > 0.86 ? [0, 1, 0] : [1, 0, 0];
      const depth = unit(cross(across, tangent));
      across = unit(cross(tangent, depth));
      const ids = [];
      for (let i = 0; i < sides; i++) {
        const a = TAU * i / sides;
        const x = c[3] * oval(sin(a), power), z = (c[4] ?? c[3]) * oval(cos(a), power);
        const pt = [0, 1, 2].map(j => c[j] + x * across[j] + z * depth[j]);
        ids.push(this.vertex(warp ? warp(pt, k, a) : pt, color, kind));
      }
      if (last) this.join(last, ids);
      if (cap && (k === 0 || k === points.length - 1)) {
        const id = this.vertex(c.slice(0, 3), color, kind);
        for (let i = 0; i < sides; i++) this.face(ids[i], ids[(i + 1) % sides], id, !k);
      }
      last = ids;
    }
  }

  tube(ctrl, segments, sides, color, kind, options) {
    this.sweep(Array.from({ length: segments + 1 }, (_, i) => spline(ctrl, i / segments)),
      sides, color, kind, options);
  }

  finish() {
    const n = this.pos.length / 3;
    if (n > 65535) throw Error('近景部件超出 16 位索引范围');
    const positions = new Float32Array(this.pos);
    const normals = new Float32Array(positions.length);
    const index = new Uint16Array(this.index);
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k] * 3, b = index[k + 1] * 3, c = index[k + 2] * 3;
      const ax = positions[b] - positions[a], ay = positions[b + 1] - positions[a + 1], az = positions[b + 2] - positions[a + 2];
      const bx = positions[c] - positions[a], by = positions[c + 1] - positions[a + 1], bz = positions[c + 2] - positions[a + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const area = Math.sqrt(x*x + y*y + z*z);
      if (area < 1e-6) throw Error('近景几何退化面 ' + k / 3);
      const weight = 1 / Math.sqrt(area);
      x *= weight;
      y *= weight;
      z *= weight;
      for (const p of [a, b, c]) {
        normals[p] += x;
        normals[p + 1] += y;
        normals[p + 2] += z;
      }
      index[k + 1] = c / 3;
      index[k + 2] = b / 3;
    }
    const packed = new Int16Array(normals.length);
    for (let i = 0; i < positions.length; i += 3) {
      const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (!(len > 1e-6)) throw Error('近景顶点未连接 ' + i / 3);
      positions[i + 1] = SPEC.originY - positions[i + 1];
      packed[i] = 32767 * normals[i] / len;
      packed[i + 1] = -32767 * normals[i + 1] / len;
      packed[i + 2] = 32767 * normals[i + 2] / len;
    }
    return { positions, normals: packed, index, channels: new Uint8Array(this.channels), ao: new Uint8Array(n).fill(255) };
  }
}
