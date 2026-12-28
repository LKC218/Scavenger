import * as T from 'three';
import { createPuppets } from './微缩丧尸.mjs';

const { smoothstep: ease, clamp } = T.MathUtils;
const { sin, cos, PI } = Math;
const windowed = (t, a, b, c, d) => ease(t, a, b) * (1 - ease(t, c, d));

// 共用展台时钟。首轮展示两个片段，以后每轮独立抽取，换站、转盘和页面遮挡不占用片长。
function schedule(period) {
  let cycle = -1;
  let enabled = [];
  return time => {
    const next = Math.floor(time / period);
    if (next !== cycle) {
      cycle = next;
      enabled = [next === 0 || Math.random() < 0.67, next === 0 || Math.random() < 0.67];
    }
    return enabled;
  };
}

export function airbaseStories(group, car, apron, period, walls) {
  const cast = createPuppets(group, [
    ['逆风地勤', 'crew', 0.94], ['领跑员', 'works', 0.87], ['跟班', 'civil', 0.91], ['哨兵', 'guard', 0.9],
  ]);
  const draw = schedule(period);
  function stage(time, play) {
    const t = time % period;
    const [wash, chase] = draw(time);
    // 人偶站在风向袋与跑道边线之间，向后翻进矮树篱，再从同一位置爬出。
    const brace = wash ? windowed(t, 1.1, 2.6, 2.7, 3.15) : 0;
    const fly = wash ? clamp((t - 2.7) / 0.97, 0, 1) : 0;
    const lost = wash ? windowed(t, 2.7, 3.73, 6.06, 9.32) : 0;
    const crawl = wash ? windowed(t, 3.48, 3.89, 5.0, 6.42) : 0;
    const hop = sin(PI * fly);
    play(0, {
      x: 1.46 - 2.76 * lost, z: 3.58 - 0.36 * lost, y: apron + 1.3 * hop,
      yaw: 1.33 - 0.94 * crawl, bend: -2 * PI * ease(fly, 0, 1),
      lean: 0.23 + 0.59 * brace, roll: -0.29 * hop, kick: hop, crouch: crawl,
      phase: time * 9, pace: 0.58 * lost + 0.44 * brace, reach: brace + hop,
    });
    // 两条错开的追车路线贴着实际车身位置折返。车掉头时沿外侧绕行，第二只稍晚绊倒。
    const turn = ease(t, 13.2, 16.35) - ease(t, 25.35, period);
    for (let i = 0; i < 2; i++) {
      const local = t - i * 0.39;
      const trip = chase ? windowed(local, 16.57, 17.11, 17.8, 18.97) : 0;
      const miss = chase ? windowed(local, 16.55, 17.8, 18.97, 22.14) : 0;
      const run = windowed(t, 3.77, 5.67, 12.43, 13.7) + windowed(t, 16.0, 17.3, 24, 25.3);
      const side = i ? -1 : 1;
      // 新车尾斗与后视镜更宽，外侧追兵多绕半步，内侧避开机库门墩。
      const gap = 1.63 + 0.86 * i + 0.32 * run;
      const detour = (i ? 0.91 : 1.09) * sin(PI * turn);
      play(i + 1, {
        x: car.position.x - gap * cos(PI * turn) + 0.81 * miss,
        z: car.position.z + side * (0.37 + detour),
        y: apron, yaw: PI * (0.5 - turn) - side * 0.19, phase: time * (i ? 8.5 : 9.4) + i * 1.7,
        pace: (0.14 + 0.78 * run + 0.46 * sin(PI * turn)) * (1 - trip),
        bend: 1.36 * trip, lean: 0.3 - 0.24 * trip, kick: 0.54 * trip, reach: 0.48 + 0.45 * trip,
      });
    }
    const walk = 0.39 * time;
    play(3, { x: 4.35 + 0.69 * sin(walk), y: apron, z: 2.91 + 0.48 * cos(walk),
      yaw: walk + PI * 0.5, pace: 0.39 });
    if (wash && t > 1.1 && t < 6.42) return '尾流翻滚';
    if (chase && t > 16 && t < 19.4) return '追车绊倒';
    return '机坪巡游';
  }
  return direct(cast, stage, walls, 3, [['尾流翻滚', 1.1], ['追车绊倒', 14.8]]);
}

export function lakeStories(group, crane, buoy, anchor, bridgeZ, deckY, walls) {
  const cast = createPuppets(group, [
    ['吊钩工友', 'crew', 1.07], ['抱标泳手', 'works', 1.04], ['桥头客', 'guard', 0.94], ['巡桥员', 'civil', 0.92],
  ]);
  const draw = schedule(24);
  const tip = new T.Vector3();
  const [bx, bz] = anchor;
  function stage(time, play) {
    const t = time % 24;
    const [hook, float] = draw(time);
    const grab = hook ? windowed(t, 1.5, 2.5, 4.6, 6.2) : 0;
    // 每帧从吊钩本体取世界坐标，升降和回转无需复制一份运动曲线。
    tip.set(0, crane.hookY, 0);
    crane.trolley.localToWorld(tip);
    play(0, {
      x: tip.x, y: tip.y, z: tip.z, yaw: -1.22 + 0.41 * sin(time * 1.5),
      hook: true, lean: 0.41, bend: 0.23 * sin(time * 2.5) - 0.47 * grab,
      roll: 0.21 * cos(time * 2.4) + 0.3 * grab, reach: grab * 1.83,
      phase: 10 * time, kick: 0.15 + 0.84 * grab,
    });
    // 浮标杆沿半径向上收窄，爬高时随之靠拢。失手后的小回弹低于水线。
    const climb = float ? windowed(t, 8.1, 10.6, 10.94, 11.43) : 0;
    const slip = float ? windowed(t, 11.16, 11.49, 11.57, 12.4) : 0;
    const a = 1.93 + 0.49 * sin(time * 0.49);
    const radius = 0.47 - 0.13 * climb + 0.035 * slip;
    play(1, {
      x: bx + radius * cos(a), z: bz + radius * sin(a), y: buoy.position.y + 0.081 + 0.46 * climb - 0.24 * slip,
      swim: true, yaw: -PI * 0.5 - a, lean: 0.27, kick: 0.2 + 0.7 * climb, phase: time * 9,
    });
    for (let i = 0; i < 2; i++) {
      const walk = time * (i ? 0.23 : 0.32);
      const across = Math.cos(walk);
      play(i + 2, {
        x: (i ? 7.3 : -6.2) + sin(walk) * 3.6, z: bridgeZ + (i ? -0.67 : 0.59),
        y: deckY, yaw: Math.atan(across * 6), pace: Math.abs(across) * 0.73, phase: time * (i ? 5 : 6.4),
      });
    }
    if (grab) return '吊钩扑空';
    if (climb || slip) return '浮标打滑';
    return '湖畔巡游';
  }
  return direct(cast, stage, walls, 2, [['吊钩扑空', 1], ['浮标打滑', 7.8]]);
}

// 只对投影落入指针附近的几个候选做遮挡复核，不在常规渲染循环中遍历建筑三角形。
function direct(cast, stage, walls, walker, cues) {
  const { actors } = cast;
  const ray = new T.Raycaster();
  const screen = new T.Vector3();
  const aim = new T.Vector3();
  let focus = -1, since = 0, tapped = -1, tapAt = -10, dizzyAt = -10;
  let time = 0, lastInput = 0, watchAt = 38 + 12 * Math.random();
  let scene = '', reaction = '', lastYaw = 0, glanceTime = -1;
  let hover = null, zoomSubject = -1;
  const gaze = actors.map(() => 0);
  let lastPick = -1;
  function pick(camera, u, v, w, h) {
    let closest = Infinity, id = -1;
    actors.forEach(({ center, size }, i) => {
      screen.copy(center).project(camera);
      if (Math.abs(screen.z) > 1) return;
      const d = Math.hypot(((screen.x + 1) * 0.5 - u) * w, ((1 - screen.y) * 0.5 - v) * h);
      const r = Math.max(11, h * size * camera.projectionMatrix.elements[5] * 0.32 / camera.position.distanceTo(center));
      if (d < closest && d < r) {
        closest = d;
        id = i;
      }
    });
    if (id !== -1) {
      aim.subVectors(actors[id].center, camera.position);
      ray.far = aim.length() - 0.16;
      ray.set(camera.position, aim.normalize());
      if (ray.intersectObjects(walls, false).length) return -1;
    }
    return id;
  }
  function reset(now) {
    time = now;
    lastPick = -1;
    focus = tapped = -1;
    hover = null;
    zoomSubject = -1;
    gaze.fill(0);
    dizzyAt = tapAt = -10;
    glanceTime = -1;
    lastInput = time;
    lastYaw = 0;
  }
  function update(t, dt, camera, view) {
    time = t;
    if (!view.still && view.dragging && Math.abs(view.yaw - lastYaw) > dt * 1.32 && time - dizzyAt > 4) dizzyAt = time;
    lastYaw = view.yaw;
    if (view.reduced) {
      focus = tapped = -1;
      dizzyAt = -10;
    } else if (!view.still && time - lastPick >= 0.21) {
      const hit = hover ? pick(camera, ...hover) : -1;
      const target = hit >= 0 ? hit : view.zoom > 1.23 ? zoomSubject : -1;
      if (focus !== target) since = time;
      focus = target;
      lastPick = time;
    }
    if (glanceTime >= 0) glanceTime += dt;
    const peek = glanceTime < 0 ? 0 : windowed(glanceTime, 0.8, 1.68, 2.45, 3.2);
    const idle = view.reduced || !scene.endsWith('巡游') ? 0 : windowed(time - lastInput - watchAt, 0, 1, 2, 3.5);
    if (time - lastInput > watchAt + 3.5) {
      watchAt = 45 + 25 * Math.random();
      lastInput = time;
    }
    reaction = '';
    scene = stage(time, (i, pose) => {
      const tap = i === tapped ? windowed(t - tapAt, 0, 0.13, 0.28, 0.91) : 0;
      const look = focus === i ? ease(t - since, 0.21, 0.84) : 0;
      const reach = i === focus ? windowed(t - since, 1.65, 2.28, 3.24, 4.05) : 0;
      const dizzy = i === walker ? windowed(t - dizzyAt, 0, 0.49, 0.86, 1.71) : 0;
      const rare = i === walker ? Math.max(idle, peek) : 0;
      if (tap || dizzy || rare || look) {
        reaction = actors[i].name + (tap ? '受惊' : dizzy ? '摔倒' : rare ? '偷看' : reach ? '伸手' : '回望');
        pose.reach = (pose.reach || 0) + 0.83 * reach;
        if (!pose.hook && !pose.swim) {
          pose.x -= sin(pose.yaw) * tap * 0.32;
          pose.z -= cos(pose.yaw) * tap * 0.32;
          pose.roll = (pose.roll || 0) + dizzy * 1.4;
          pose.pace = (pose.pace || 0) * (1 - dizzy);
        }
      }
      if (view.reduced) gaze[i] = 0;
      else if (!view.still) gaze[i] = Math.max(look, gaze[i] - 3.8 * dt);
      actors[i].pose(pose, t, Math.max(gaze[i], rare, tap), tap, camera.position);
    });
    cast.flush();
  }
  return {
    update, reset, cues,
    focusAt(camera, position) {
      zoomSubject = position ? pick(camera, ...position) : -1;
      // 从悬停转入近看时，重新计一次停留时间，避免伸手动作在变焦途中结束。
      since = lastInput = time;
      hover = null;
      return actors[zoomSubject]?.center.clone();
    },
    pause(allow) {
      glanceTime = allow && Math.random() < 0.12 ? 0 : -1;
    },
    point(camera, position, tap) {
      hover = position;
      lastInput = time;
      if (position && tap) {
        const i = pick(camera, ...position);
        if (i !== -1) {
          tapped = i;
          tapAt = time;
        }
      }
    },
    stats(camera) {
      return {
        scene, reaction, time,
        actors: actors.map(({ name, center }) => {
          screen.copy(center).project(camera);
          return { name, u: (screen.x + 1) / 2, v: (1 - screen.y) / 2 };
        }),
      };
    },
  };
}

