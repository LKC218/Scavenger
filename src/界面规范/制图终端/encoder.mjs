// 制图终端外圈机械方位齿轮（纯程序化雷达刻度齿 + 9km 分段测距环，与双指针双向联动）。
const tau = 2 * Math.PI;
const xy = (r, t) => (r * Math.sin(t)).toFixed(1) + ',' + (-r * Math.cos(t)).toFixed(1);

function radarWave(phase, angle) {
  return (
    Math.sin(angle * 3 + phase) * 0.42
    + Math.cos(angle * 6 - phase * 1.4) * 0.28
    + Math.sin(angle * 12 + phase * 0.6) * 0.14
    + 0.45
  );
}

function mount(svg, site) {
  let ticks = '';
  let pulses = '';
  let knurl = '';
  let marks = '';
  const phase = (site % 3) * 1.047;
  const profiles = [];

  for (let level = 0; level < 5; level++) {
    const baseR = 554 + level * 22;
    let ring = '';
    const count = 360;
    for (let i = 0; i < count; i++) {
      const t = (i * tau) / count;
      const amp = radarWave(phase + level * 0.35, t);
      const dist = baseR + amp * (18 + level * 3.5);
      ring += (i ? 'L' : 'M') + xy(dist, t);
      if (level !== 3) continue;
      ticks += 'M' + xy(735, t) + 'L' + xy(i % 15 === 0 ? 781 : i % 5 === 0 ? 765 : 749, t);
      if (i % 3 === 0) pulses += 'M' + xy(523, t) + 'L' + xy(534 + amp * 34, t);
      if (i % 15 === 0) {
        knurl += 'M' + xy(787, t) + 'L' + xy(796, t);
        const [mx, my] = xy(722, t).split(',');
        marks += '<circle cx="' + mx + '" cy="' + my + '" r="3.8"/>';
      }
    }
    profiles.push('<path d="' + ring + 'Z"/>');
  }

  let sectors = '';
  for (let s = 0; s < 6; s++) {
    const a = (s * 60 + 30) * Math.PI / 180;
    sectors += 'M' + xy(652, a) + 'L' + xy(710, a);
  }

  svg.innerHTML =
    '<g class="contour-wheel" fill="none" stroke="#f4f8ff" stroke-width="1.7">'
      + '<circle r="524" stroke-width="1" opacity=".48"/><circle r="734" opacity=".42"/>'
      + '<circle r="779" opacity=".5"/>'
      + '<path d="' + ticks + '" opacity=".76"/><path d="' + knurl + '" stroke-width="5"/>'
      + '<path d="' + sectors + '" stroke-width="2.2" opacity=".42"/>'
      + '<g stroke="none" fill="var(--yellow)">' + marks + '</g></g>'
    + '<g class="contour-ribs" stroke="#d5e6f8" fill="none">'
      + '<path d="' + pulses + '" stroke-width="3.4" opacity=".68"/>'
      + '<g opacity=".44" stroke-width="1.6">' + profiles.join('') + '</g>'
      + '<g opacity=".78"><g transform="translate(4 2)" stroke="#68f3f5" stroke-width="3.2">' + profiles[2] + '</g>'
      + '<g transform="translate(-3 -2)" stroke="#ff684a" stroke-width="2.3">' + profiles[2] + '</g>'
      + '<g stroke="white" stroke-width="1.9">' + profiles[2] + '</g></g></g>';
}

export function encoder(host) {
  let previous = -1;
  let ribs;
  let wheel;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-800 -800 1600 1600');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'contour-gear');
  host.prepend(svg);
  return (site, position, lag) => {
    if (previous !== site) {
      previous = site;
      mount(svg, site);
      ribs = svg.querySelector('.contour-ribs');
      wheel = svg.querySelector('.contour-wheel');
    }
    ribs.setAttribute('transform', 'rotate(' + (position * 0.493).toFixed(2) + ')');
    wheel.setAttribute('transform', 'rotate(' + (-lag * 0.337).toFixed(2) + ')');
  };
}
