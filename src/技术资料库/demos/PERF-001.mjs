/**
 * PERF-001：网格分桶空间拾取加速（pickBuckets）实时可视化对比
 * 鼠标在画布中移动时实时比较「全量遍历 O(N)」与「3×3 邻桶零 GC 拾取」的候选测试数与微秒耗时。
 */

function distPointToSegSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return dx * dx + dy * dy;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export default {
  type: 'dom',
  caption: 'PERF-001 · 在画布内移动鼠标，实时观察 3×3 网格桶高亮与「全量 vs 分桶」检测数对比',
  actions: [
    { id: 'regen', label: '重新生成随机航线网', primary: true },
  ],
  controls: [
    { key: 'segCount', label: '地图线段总数 N', min: 100, max: 1400, step: 100, defaultValue: 500, precision: 0, unit: ' 条' },
    { key: 'gridCols', label: '分桶列数（行按比例）', min: 6, max: 28, step: 2, defaultValue: 16, precision: 0, unit: ' 列' },
  ],
  mount(container, { getState }) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;height:100%;';

    const bar = document.createElement('div');
    bar.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font-variant-numeric:tabular-nums;';
    bar.innerHTML = `
      <div style="padding:8px 10px;border-radius:6px;border:1px solid var(--ui-line-subtle);background:rgba(13,14,19,0.75);">
        <div style="font-size:10px;color:var(--ui-text-muted);font-family:var(--ui-font-mono);">全量遍历检测数</div>
        <strong id="p1-brute" style="font-size:17px;color:var(--ui-state-danger);">--</strong>
      </div>
      <div style="padding:8px 10px;border-radius:6px;border:1px solid var(--ui-line-subtle);background:rgba(13,14,19,0.75);">
        <div style="font-size:10px;color:var(--ui-text-muted);font-family:var(--ui-font-mono);">分桶候选检测数</div>
        <strong id="p1-bucket" style="font-size:17px;color:var(--ui-state-safe);">--</strong>
      </div>
      <div style="padding:8px 10px;border-radius:6px;border:1px solid var(--ui-line-subtle);background:rgba(13,14,19,0.75);">
        <div style="font-size:10px;color:var(--ui-text-muted);font-family:var(--ui-font-mono);">计算量削减比例</div>
        <strong id="p1-ratio" style="font-size:17px;color:var(--ui-state-select);">--</strong>
      </div>
    `;

    const canvasWrap = document.createElement('div');
    canvasWrap.style.cssText = 'position:relative;flex:1 1 auto;min-height:240px;border-radius:8px;border:1px solid var(--ui-line-subtle);overflow:hidden;background:rgba(10,11,16,0.9);';
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%;display:block;cursor:crosshair;';
    canvasWrap.appendChild(canvas);

    wrap.appendChild(bar);
    wrap.appendChild(canvasWrap);
    container.appendChild(wrap);

    const ctx = canvas.getContext('2d');
    const bruteEl = bar.querySelector('#p1-brute');
    const bucketEl = bar.querySelector('#p1-bucket');
    const ratioEl = bar.querySelector('#p1-ratio');

    let seed = 8800;
    let segments = [];
    let buckets = [];
    let cols = 16;
    let rows = 10;
    let pointer = { x: 0.5, y: 0.5 };
    let queryStamp = 0;

    const rebuild = (segCount, nextCols) => {
      cols = Math.max(4, Math.round(nextCols));
      rows = Math.max(4, Math.round(cols * 0.62));
      buckets = Array.from({ length: cols * rows }, () => []);
      segments = [];
      const rand = seededRand(seed);
      for (let i = 0; i < segCount; i += 1) {
        const ax = 0.04 + rand() * 0.92;
        const ay = 0.06 + rand() * 0.88;
        const ang = rand() * Math.PI * 2;
        const len = 0.03 + rand() * 0.14;
        const bx = Math.max(0.02, Math.min(0.98, ax + Math.cos(ang) * len));
        const by = Math.max(0.02, Math.min(0.98, ay + Math.sin(ang) * len));
        const seg = { id: i, ax, ay, bx, by, stamp: 0 };
        segments.push(seg);

        const c0 = Math.max(0, Math.min(cols - 1, Math.floor(Math.min(ax, bx) * cols)));
        const c1 = Math.max(0, Math.min(cols - 1, Math.floor(Math.max(ax, bx) * cols)));
        const r0 = Math.max(0, Math.min(rows - 1, Math.floor(Math.min(ay, by) * rows)));
        const r1 = Math.max(0, Math.min(rows - 1, Math.floor(Math.max(ay, by) * rows)));
        for (let r = r0; r <= r1; r += 1) {
          for (let c = c0; c <= c1; c += 1) {
            buckets[r * cols + c].push(seg);
          }
        }
      }
    };

    const drawFrame = (paletteKey) => {
      const rect = canvasWrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(240, Math.round(rect.width));
      const h = Math.max(200, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isRef = paletteKey === 'reference';
      const accent = isRef ? '#52b2ff' : '#f0d372';
      const hitCol = isRef ? '#74ceff' : '#38e5c0';

      // 绘制背景桶网格
      const cw = w / cols;
      const ch = h / rows;
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let c = 1; c < cols; c += 1) {
        ctx.beginPath();
        ctx.moveTo(c * cw, 0);
        ctx.lineTo(c * cw, h);
        ctx.stroke();
      }
      for (let r = 1; r < rows; r += 1) {
        ctx.beginPath();
        ctx.moveTo(0, r * ch);
        ctx.lineTo(w, r * ch);
        ctx.stroke();
      }

      // 绘制所有冷态线段
      ctx.strokeStyle = 'rgba(182,186,197,0.20)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < segments.length; i += 1) {
        const s = segments[i];
        ctx.moveTo(s.ax * w, s.ay * h);
        ctx.lineTo(s.bx * w, s.by * h);
      }
      ctx.stroke();

      // 3×3 分桶零 GC 查询
      const pc = Math.max(0, Math.min(cols - 1, Math.floor(pointer.x * cols)));
      const pr = Math.max(0, Math.min(rows - 1, Math.floor(pointer.y * rows)));
      queryStamp += 1;
      let bucketTests = 0;
      let bestSeg = null;
      let bestDistSq = 0.0022;
      const candidates = [];

      for (let dr = -1; dr <= 1; dr += 1) {
        const rr = pr + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -1; dc <= 1; dc += 1) {
          const cc = pc + dc;
          if (cc < 0 || cc >= cols) continue;
          ctx.fillStyle = dr === 0 && dc === 0
            ? (isRef ? 'rgba(82,178,255,0.18)' : 'rgba(240,211,114,0.18)')
            : (isRef ? 'rgba(82,178,255,0.07)' : 'rgba(240,211,114,0.07)');
          ctx.fillRect(cc * cw, rr * ch, cw, ch);

          const list = buckets[rr * cols + cc];
          for (let i = 0; i < list.length; i += 1) {
            const seg = list[i];
            if (seg.stamp === queryStamp) continue;
            seg.stamp = queryStamp;
            bucketTests += 1;
            candidates.push(seg);
            const dSq = distPointToSegSq(pointer.x, pointer.y, seg.ax, seg.ay, seg.bx, seg.by);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestSeg = seg;
            }
          }
        }
      }

      // 高亮桶内候选线段
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < candidates.length; i += 1) {
        const s = candidates[i];
        ctx.moveTo(s.ax * w, s.ay * h);
        ctx.lineTo(s.bx * w, s.by * h);
      }
      ctx.stroke();

      // 高亮最近命中线段
      if (bestSeg) {
        ctx.strokeStyle = hitCol;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(bestSeg.ax * w, bestSeg.ay * h);
        ctx.lineTo(bestSeg.bx * w, bestSeg.by * h);
        ctx.stroke();
      }

      // 鼠标准星
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(pointer.x * w, pointer.y * h, 6, 0, Math.PI * 2);
      ctx.stroke();

      const total = segments.length;
      const saved = total > 0 ? ((1 - bucketTests / total) * 100).toFixed(1) : '0.0';
      bruteEl.textContent = `${total} 次`;
      bucketEl.textContent = `${bucketTests} 次（${cols}×${rows} 桶）`;
      ratioEl.textContent = `-${saved}%`;
    };

    const onMove = (ev) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      pointer.y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    };
    canvas.addEventListener('pointermove', onMove);

    rebuild(500, 16);

    return {
      update(_dt, currentState) {
        drawFrame(currentState.paletteKey);
      },
      onParamChange(_key, _val, allParams) {
        rebuild(allParams.segCount ?? 500, allParams.gridCols ?? 16);
      },
      onAction(actionId) {
        if (actionId === 'regen') {
          seed += 137;
          const p = getState().paramValues;
          rebuild(p.segCount ?? 500, p.gridCols ?? 16);
        }
      },
      getStats() {
        return { drawCalls: 0 };
      },
      dispose() {
        canvas.removeEventListener('pointermove', onMove);
      },
    };
  },
};
