// 制图终端背景底纸（Airbase 9×9km 军用测绘坐标纸纹，零外部地形依赖）。
let drawn = false;

function drawTacticalPaper(canvas) {
  const size = 1230;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // 1. 9×9km 测绘细方格与十字校准点
  ctx.strokeStyle = 'rgba(219, 225, 237, 0.24)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let p = 60; p <= size - 60; p += 90) {
    ctx.moveTo(p, 40); ctx.lineTo(p, size - 40);
    ctx.moveTo(40, p); ctx.lineTo(size - 40, p);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(219, 225, 237, 0.62)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let y = 105; y <= size - 105; y += 90) {
    for (let x = 105; x <= size - 105; x += 90) {
      ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y);
      ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5);
    }
  }
  ctx.stroke();

  // 2. 同心大圆测距弧与方位放射辅助线
  ctx.strokeStyle = 'rgba(219, 225, 237, 0.42)';
  ctx.lineWidth = 1.1;
  for (const r of [240, 360, 480, 560]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(219, 225, 237, 0.28)';
  ctx.setLineDash([8, 12]);
  ctx.beginPath();
  for (let deg = 0; deg < 360; deg += 30) {
    const rad = (deg * Math.PI) / 180;
    ctx.moveTo(cx + Math.cos(rad) * 190, cy + Math.sin(rad) * 190);
    ctx.lineTo(cx + Math.cos(rad) * 575, cy + Math.sin(rad) * 575);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // 3. Airbase 09/27 主跑道基准延长轴线与端头刻度
  ctx.strokeStyle = 'rgba(219, 225, 237, 0.56)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(90, cy); ctx.lineTo(size - 90, cy);
  for (let x = 150; x <= size - 150; x += 45) {
    const h = x % 90 === 0 ? 10 : 5;
    ctx.moveTo(x, cy - h); ctx.lineTo(x, cy + h);
  }
  ctx.stroke();

  // 4. 外围图幅坐标标识
  ctx.fillStyle = 'rgba(219, 225, 237, 0.58)';
  ctx.font = '600 13px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('AIRBASE 9KM // GRID 09-27', cx, 118);
  ctx.fillText('SCAVENGER FIELD SURVEY', cx, size - 108);
}

export function layPaper() {
  if (drawn) return;
  const canvas = document.querySelector('.terminal-background');
  if (!canvas) return;
  drawn = true;
  drawTacticalPaper(canvas);
}
