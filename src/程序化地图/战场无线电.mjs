// 战场二维无线电。音频时间负责淡出，单调时钟负责操作窗口，模拟倍率不改变语速。
import { isSpecialUnitSlug } from './特殊战备契约.mjs';
const BASE = '/public/assets/radio/v002/';
const SELECT = 1, MOVE = 2, RESULT = 3, ALERT = 4;
const TTL = [0, 650, 1700, 4500, 5500];
const ROLE = { ground: '地面载具', helicopter: '旋翼', fixed_wing: '固定翼' };
const WARM = ['地面载具点选', '地面载具前往', '旋翼点选', '旋翼前往', '固定翼点选', '固定翼前往'];

async function readAsset(file, signal) {
  const response = await fetch(BASE + file, { signal });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

export class RadioChannel {
  constructor(spatial) {
    this.spatial = spatial;
    this.buffers = new Map();
    this.abort = new AbortController();
    this.recent = [];
    this.queue = [];
    this.cooldown = new Map();
    this.sequence = 0;
    this.gain = 0;
  }

  // 只借用已由真实手势创建的上下文，绕过 listener.gain、声场和混响。
  connect(context) {
    if (this.output || this.closed) return;
    this.ctx = context;
    this.onStateChange = () => {
      if (!this.closed && this.ctx?.state === 'running') this.pump();
    };
    if (typeof context.addEventListener === 'function') {
      context.addEventListener('statechange', this.onStateChange);
    }
    this.output = context.createGain();
    this.output.gain.value = 0;
    this.output.connect(context.destination);
    this.sync();
    for (const name of WARM) this.load(name).catch(() => {});
  }

  load(name) {
    if (!this.manifest) {
      this.manifest = readAsset('manifest.json', this.abort.signal)
        .then(response => response.json())
        .then(data => {
          if (data.version !== 'v002' || !data.tracks) throw new Error('电台清单无效');
          return data.tracks;
        }).catch(error => {
          this.manifest = null;
          throw error;
        });
    }
    if (!this.buffers.has(name)) {
      const promise = this.manifest.then(async tracks => {
        const file = tracks[name]?.file;
        if (!/^[a-f0-9]{64}\.wav$/.test(file)) throw new Error('缺少音轨');
        const response = await readAsset(file, this.abort.signal);
        const data = await response.arrayBuffer();
        if (this.closed || !this.ctx) throw new Error('电台已关闭');
        return this.ctx.decodeAudioData(data);
      }).catch(error => {
        this.buffers.delete(name);
        throw error;
      });
      this.buffers.set(name, promise);
    }
    return this.buffers.get(name);
  }

  record(item, action) {
    this.recent.push({ seq: ++this.sequence, name: item.name, key: item.key, action, ms: Math.round(performance.now()) });
    if (this.recent.length > 60) this.recent.shift();
  }

  sync() {
    const { enabled, paused, volume, disposed } = this.spatial;
    const gain = enabled && !paused && !disposed && !this.closed ? volume * 0.8 : 0;
    if (this.gain !== gain && this.output) {
      this.gain = gain;
      this.output.gain.value = gain;
      if (!gain) this.clear(paused ? '暂停' : '静音');
    }
    if (this.queue.length || this.active) this.pump();
  }

  offer(name, priority, key, valid, keepPlaying = null) {
    const now = performance.now();
    const item = { name, priority, key, valid, keepPlaying,
      ready: now + (priority === SELECT ? 180 : 0), expires: now + TTL[priority] };
    if (!this.output || !this.gain) return this.record(item, '未解锁或静音');
    this.dropWhere(it => it.priority === SELECT, priority === SELECT ? '选区变化' : '已被取代');
    this.dropWhere(it => !it.valid(), '已失效');
    if (this.queue.some(it => it.key === key && it.name === name) ||
        (this.active?.item.key === key && this.active.item.name === name)) return this.record(item, '重复');
    if ((this.cooldown.get(name) || 0) > now) return this.record(item, '冷却');
    this.record(item, '待播');
    this.queue.push(item);
    this.queue.sort((a, b) => b.priority - a.priority);
    if (this.queue.length > 12) this.record(this.queue.pop(), '队列已满');
    // 远景首次编译可能相隔多帧。点选窗口独立唤醒一次，仍以时间戳复核有效期。
    if (priority === SELECT) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = setTimeout(() => { this.selectionTimer = 0; this.pump(); }, 181);
    }
    this.load(name).then(buffer => {
      if (!this.queue.includes(item)) return;
      item.buffer = buffer;
      this.pump();
    }).catch(error => this.dropWhere(it => it === item, '加载失败 ' + error.message));
    this.pump();
  }

  dropWhere(test, reason) {
    for (let i = this.queue.length - 1; i >= 0; --i) {
      if (!test(this.queue[i])) continue;
      const [item] = this.queue.splice(i, 1);
      if (item.priority === SELECT && this.selectionTimer) {
        clearTimeout(this.selectionTimer);
        this.selectionTimer = 0;
      }
      this.record(item, reason);
    }
  }

  // 空间总线原限幅峰值为 0.95。人声期间压至六成，为不受镜头影响的报话留出余量。
  duck(speaking) {
    const gain = this.spatial.mix?.radioDuck?.gain;
    if (!gain) return;
    gain.setTargetAtTime(speaking ? 0.6 : 1, this.ctx.currentTime, speaking ? 0.018 : 0.10);
  }

  stop(reason, fade = false) {
    const active = this.active;
    if (!active) return;
    if (fade && active.fading) return;
    const { source, level, item } = active;
    this.record(item, reason);
    if (fade) {
      active.fading = true;
      const now = this.ctx.currentTime;
      try {
        level.gain.cancelScheduledValues?.(now);
        level.gain.setValueAtTime(1, now);
        level.gain.linearRampToValueAtTime(0, now + 0.035);
        source.stop(now + 0.035);
      } catch {
        // 节点已停止或状态失效时交由后续停播清理
      }
    } else {
      source.onended = null;
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
      try { level.disconnect(); } catch {}
      this.active = null;
      this.duck(false);
    }
  }

  pump() {
    const now = performance.now();
    this.dropWhere(it => now > it.expires, '过期');
    this.dropWhere(it => !it.valid(), '已失效');
    const next = this.queue[0];
    if (this.active) {
      const { item, fading } = this.active;
      if (fading) return;
      if (next?.buffer && next.priority === ALERT && item.priority < ALERT) this.stop('告警插播', true);
      else if (item.keepPlaying && !item.keepPlaying()) this.stop('已取消', true);
      else if (item.priority === SELECT && next?.buffer && next.priority === MOVE) this.stop('前往优先', true);
      return;
    }
    if (!next?.buffer || this.ctx?.state !== 'running' || !this.gain) return;
    if (now < next.ready) {
      if (next.priority === SELECT) {
        clearTimeout(this.selectionTimer);
        this.selectionTimer = setTimeout(() => { this.selectionTimer = 0; this.pump(); }, Math.max(1, Math.ceil(next.ready - now) + 1));
      }
      return;
    }
    this.queue.shift();
    if (next.priority === SELECT && this.selectionTimer) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = 0;
    }
    const source = this.ctx.createBufferSource();
    const level = this.ctx.createGain();
    source.buffer = next.buffer;
    source.connect(level);
    level.connect(this.output);
    source.onended = () => {
      try { source.disconnect(); } catch {}
      try { level.disconnect(); } catch {}
      if (this.active?.source !== source) return;
      if (!this.active.fading) this.record(next, '播完');
      this.active = null;
      this.duck(false);
      this.pump();
    };
    this.active = { source, level, item: next };
    source.start();
    this.duck(true);
    this.record(next, '开播');
    if (next.priority <= MOVE) this.cooldown.set(next.name, now + (next.priority === SELECT ? 1100 : 850));
  }

  clear(reason = '重置') {
    if (this.selectionTimer) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = 0;
    }
    this.dropWhere(() => true, reason);
    this.stop(reason);
    this.cooldown.clear();
  }

  dispose() {
    this.closed = true;
    this.clear('退出');
    if (this.ctx && this.onStateChange && typeof this.ctx.removeEventListener === 'function') {
      this.ctx.removeEventListener('statechange', this.onStateChange);
    }
    this.onStateChange = null;
    this.abort.abort();
    this.buffers.clear();
    this.output?.disconnect();
    this.output = null;
    this.ctx = null;
    this.gain = 0;
  }

  snapshot() {
    return { gain: this.gain, connected: Boolean(this.output), playing: this.active?.item.name || null,
      queued: this.queue.map(it => it.name), recent: this.recent.map(it => ({ ...it })) };
  }
}

// 以指令对象、主航班和架次为边界。静默复位、非玩家航路及表现层触地不产生报话。
export class BattlefieldRadio {
  constructor(spatial, combat) {
    this.combat = combat;
    this.channel = new RadioChannel(spatial);
    this.reset();
  }

  reset() {
    this.channel.clear();
    this.jobs = new WeakMap();
    this.flights = new Map();
    this.sorties = new WeakSet();
  }

  live(u) {
    return !!u && !u.isSpecialUnit && !isSpecialUnitSlug(u) && !u.destroyed && u.alive !== false
      && !u.evacuated && !u.deployInbound?.locked && this.combat.heroUnits.includes(u);
  }

  select(id) {
    const u = this.combat.heroUnits.find(it => it.id === id);
    if (!this.live(u) || !ROLE[u.role]) return;
    const valid = () => this.live(u) && this.combat.selectedUnitId === id;
    this.channel.offer(ROLE[u.role] + '点选', SELECT, id, valid, valid);
  }

  command(result, planes = []) {
    if (result?.type !== 'move' || !result.accepted) return;
    const batch = { key: result.batchId, primary: this.combat.selectedUnitId, spoken: false };
    const started = [];
    for (const row of result.rows) {
      if (!row.valid) continue;
      const u = this.combat.heroUnits.find(it => it.id === row.unitId);
      if (!this.live(u)) continue;
      if (u.role === 'fixed_wing') {
        if (!planes.includes(u.id)) continue;
        const st = u.fixedWingController?.getUnitState(u);
        if (!st) continue;
        const center = st.orbitCenter;
        started.push({ u, valid: () => this.live(u) && st.orbitCenter === center &&
          !st.crashed && !st.evacuated && st.flightState !== 'rtb' && !st.activeStrike &&
          u.commandStatus?.status !== 'stopped' });
        continue;
      }
      const job = u.job?.id === row.commandId ? u.job : u.queue?.find(j => j.id === row.commandId);
      if (!job) continue;
      this.jobs.set(job, batch);
      if (u.job === job && u.waypoints.length && row.status !== 'pending') {
        started.push({ u, valid: () => this.live(u) && u.job === job });
      }
    }
    this.reportMove(batch, started);
  }

  reportMove(batch, started) {
    if (batch.spoken || !started.length) return;
    batch.spoken = true;
    const { u, valid } = started.find(it => it.u.id === batch.primary) || started[0];
    batch.speaker = u;
    this.channel.offer(ROLE[u.role] + '前往', MOVE, batch.key, valid,
      () => valid() || (this.live(u) && !u.job && u.commandStatus?.status === 'idle'));
  }

  advance(u, completed) {
    const prior = this.jobs.get(completed);
    const job = u.job;
    const next = this.jobs.get(job);
    if (next && !next.spoken && u.waypoints.length) {
      // 同一帧多个成员开始执行 Shift 队列时，等所有成员完成航点切换再选主报话人。
      next.started ??= [];
      next.started.push({ u, valid: () => this.live(u) && u.job === job });
      if (next.started.length === 1) queueMicrotask(() => {
        if (this.jobs.get(job) === next) this.reportMove(next, next.started.filter(it => it.valid()));
        next.started = null;
      });
    }
    if (job || prior?.speaker !== u || u.role !== 'helicopter' || u.commandStatus?.status !== 'idle') return;
    const idle = u.commandStatus;
    const valid = () => this.live(u) && !u.job && u.commandStatus === idle;
    this.channel.offer('旋翼到位', RESULT, prior.key, valid, valid);
  }

  stop(ids) {
    const units = this.combat.heroUnits.filter(u => ids.includes(u.id) && this.live(u));
    const u = units.find(it => it.id === this.combat.selectedUnitId) || units[0];
    if (u?.role !== 'helicopter' || u.commandStatus?.status !== 'stopped') return;
    const status = u.commandStatus;
    const valid = () => this.live(u) && !u.job && u.commandStatus === status;
    this.channel.offer('旋翼停止', MOVE, u.id, valid, valid);
  }

  bingo(u, st) {
    if (!st?.bingoLockedRtb || this.sorties.has(st)) return;
    this.sorties.add(st);
    const valid = () => this.live(u) && st.bingoLockedRtb && st.flightState === 'rtb';
    this.channel.offer('低油返航', ALERT, u.id, valid);
  }

  flight(type, { flightId, dropId, dropIds }) {
    if (!flightId) return;
    let flight = this.flights.get(flightId);
    if (type === 'scheduled') {
      if (!dropIds?.length) return;
      if (flight) {
        for (const id of dropIds) flight.pending.add(id);
        return;
      }
      flight = { pending: new Set(dropIds), danger: new Set(), landed: 0, warned: false };
      this.flights.set(flightId, flight);
      const valid = () => flight.pending.size > 0 && !flight.warned;
      this.channel.offer('空运受理', RESULT, flightId, valid, () => flight.pending.size > 0 || flight.landed > 0);
      return;
    }
    if (!flight?.pending.has(dropId)) return;
    if (type === 'danger') {
      flight.danger.add(dropId);
      if (!flight.warned) {
        flight.warned = true;
        const valid = () => flight.danger.size > 0;
        this.channel.offer('投送区危险', ALERT, flightId, valid, valid);
      }
    } else if (['safe', 'drogue_release', 'lapes_extract_release', 'cancelled', 'touchdown'].includes(type)) {
      if (flight.danger.delete(dropId)) this.channel.pump();
      if (type !== 'touchdown' && type !== 'cancelled') return;
      flight.pending.delete(dropId);
      if (type === 'touchdown') flight.landed++;
      if (!flight.pending.size) {
        this.flights.delete(flightId);
        this.channel.pump();
        if (flight.landed) this.channel.offer('投送完成', RESULT, flightId, () => true);
      }
    }
  }
}
