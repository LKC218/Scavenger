// 两个入口共享同一份设备状态，只有打开诊断时才刷新硬件读数。
import { playUiSfx } from '/ui/交互控件.mjs';
function fallbackSteamInputHeuristic({ gamepads = [], hidConnected = false } = {}) {
  const pads = Array.isArray(gamepads) ? gamepads.filter(Boolean) : [];
  if (hidConnected || !pads.length) return { suspected: false, reasons: [] };
  const reasons = [];
  for (const pad of pads) {
    const id = String(pad.id || '').toLowerCase();
    if (/xinput|xbox 360|virtual|vjoy|steam/i.test(id)) {
      reasons.push('手柄被识别为通用手柄。如果 DualSense 无法授权，请检查 Steam 输入设置。');
    }
  }
  return { suspected: reasons.length > 0, reasons };
}

export function resolveDualSenseDiagnosticState({ gamepads = [], driverState = null, steamHeuristic = null } = {}) {
  const connectedPads = (gamepads || []).filter(p => p && p.connected);
  const dsPad = connectedPads.find(p => /dualsense|054c|0ce6|0df2|wireless controller/i.test(String(p.id || ''))) || connectedPads[0] || null;
  const dsConnected = Boolean(driverState?.connected);
  const transport = driverState?.transport || 'disconnected';

  if (dsConnected && transport === 'usb') {
    return {
      state: 'tier2_usb',
      badgeText: 'USB 增强模式',
      badgeTone: 'safe',
      title: 'DualSense 已通过 USB 连接',
      desc: '可使用自适应扳机、灯光、触控板和体感功能。',
      padName: dsPad?.id || driverState?.productName || 'DualSense USB',
      steamConflict: false,
    };
  }
  if (dsConnected && transport === 'bluetooth') {
    return {
      state: 'tier2_bt',
      badgeText: '蓝牙增强模式',
      badgeTone: 'safe',
      title: 'DualSense 已通过蓝牙连接',
      desc: driverState?.feature05Unlocked
        ? '蓝牙增强功能已就绪。'
        : '正在连接体感传感器和自适应扳机。',
      padName: dsPad?.id || driverState?.productName || 'DualSense BT',
      steamConflict: false,
    };
  }

  const detector = typeof steamHeuristic === 'function' ? steamHeuristic : fallbackSteamInputHeuristic;
  const steamHint = detector({
    gamepads: connectedPads,
    hidConnected: false,
  });
  if (connectedPads.length > 0 && steamHint?.suspected) {
    return {
      state: 'steam_conflict',
      badgeText: '疑似 Steam 冲突',
      badgeTone: 'warn',
      title: 'Steam 输入设置可能影响手柄连接',
      desc: (steamHint.reasons && steamHint.reasons[0]) || '已识别通用手柄。Steam 输入设置可能影响 DualSense 授权。',
      padName: dsPad?.id || '虚拟手柄',
      steamConflict: true,
    };
  }
  if (connectedPads.length > 0) {
    return {
      state: 'tier1_pending_hid',
      badgeText: '通用模式',
      badgeTone: 'select',
      title: '已连接通用手柄',
      desc: driverState?.supported === false
        ? '浏览器不支持增强功能，仍可使用通用手柄操作。'
        : '现在可以使用手柄。授权 DualSense 后还可使用自适应扳机和触控板。',
      padName: dsPad?.id || 'Standard Gamepad',
      steamConflict: false,
    };
  }
  return {
    state: 'none',
    badgeText: '未连接手柄',
    badgeTone: 'muted',
    title: '未检测到已连接手柄',
    desc: driverState?.supported === false
      ? '浏览器不支持增强功能，请连接手柄使用通用模式。'
      : '连接手柄即可使用。授权 DualSense 后还可使用自适应扳机、灯光和触控板。',
    padName: '无设备',
    steamConflict: false,
  };
}


export function diagnosticMarkup(ids,dualsenseLabUrl){
return `            <div class="ds-diag-card" id="${ids.dsDiagCard}" data-diag-state="none" data-preview="prompt">
              <div class="ds-diag-head">
                <strong id="${ids.dsDiagTitle}">DualSense 未连接</strong>
                <span class="ds-badge" id="${ids.dsStateBadge}" data-tone="muted">未连接</span>
              </div>
              <p class="settings-hint ds-diag-desc" id="${ids.dsDiagDesc}">接入标准手柄即可启用通用操控，授权 DualSense 解锁扳机与触控板。</p>

              <div class="ds-diag-kv-row">
                <div class="ds-diag-kv"><span>连接方式</span><b class="ui-mono" id="${ids.dsTransport}">未授权</b></div>
                <div class="ds-diag-kv"><span>电量</span><b class="ui-mono" id="${ids.dsBattery}">--</b></div>
                <div class="ds-diag-kv"><span>设备</span><b class="ui-mono" id="${ids.dsPadName}">无设备</b></div>
                <div class="ds-diag-kv"><span>增强功能</span><b class="ui-mono" id="${ids.dsFeat05}">--</b></div>
              </div>

              <div class="ds-steam-guide" id="${ids.dsSteamGuide}" hidden>
                <strong>检测到疑似 Steam Input 冲突</strong>
                <ol>
                  <li>在 Steam「设置 → 控制器」关闭 PlayStation 控制器输入支持。</li>
                  <li>重新插拔数据线，或点击下方重新授权 DualSense。</li>
                </ol>
              </div>

              <div class="ds-diag-actions">
                <button type="button" class="ds-action" id="${ids.dsAuth}">授权 DualSense</button>
                <button type="button" class="ds-action" id="${ids.dsReconnect}">重连</button>
                <button type="button" class="ds-action" id="${ids.dsZero}" title="停止扳机阻力、震动和灯光">停止反馈</button>
                <a class="ds-action" href="${dualsenseLabUrl}" target="_blank" rel="noopener">试验台 ↗</a>
              </div>
            </div>

<details id="${ids.expFold}"><summary>尚未开放</summary>
<button id="${ids.dsSpeakerToggle}" disabled role="switch" aria-checked="false">手柄扬声器</button></details>`
}
export function connectDiagnostics({ids,byId,dualsenseDriver,signal,notify,isActive}) {
  let activeDriver = dualsenseDriver || null;
  let activeSteamHeuristic = null;
  let dsModulePromise = null;
  let dsBoundDriver = null;
  let lastDiagSnapshot = resolveDualSenseDiagnosticState({
    gamepads: [],
    driverState: activeDriver?.getState?.() || null,
    steamHeuristic: activeSteamHeuristic,
  });

  function refreshDiagnostics() {
    let pads = [];
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
        pads = Array.from(navigator.getGamepads() || []);
      }
    } catch {
      pads = [];
    }
    const drvState = activeDriver?.getState?.() || { supported: typeof navigator !== 'undefined' && 'hid' in navigator, connected: false, transport: 'disconnected' };
    const diag = resolveDualSenseDiagnosticState({
      gamepads: pads,
      driverState: drvState,
      steamHeuristic: activeSteamHeuristic,
    });
    lastDiagSnapshot = { ...diag, driverState: drvState };

    const card = byId(ids.dsDiagCard);
    const badge = byId(ids.dsStateBadge);
    const titleEl = byId(ids.dsDiagTitle);
    const descEl = byId(ids.dsDiagDesc);
    const transportEl = byId(ids.dsTransport);
    const batEl = byId(ids.dsBattery);
    const padEl = byId(ids.dsPadName);
    const feat05El = byId(ids.dsFeat05);
    const steamEl = byId(ids.dsSteamGuide);
    const authBtn = byId(ids.dsAuth);
    const zeroBtn = byId(ids.dsZero);

    if (card) card.dataset.diagState = diag.state;
    if (badge) {
      badge.textContent = diag.badgeText;
      badge.dataset.tone = diag.badgeTone;
    }
    if (titleEl) titleEl.textContent = diag.title;
    if (descEl) descEl.textContent = diag.desc;
    if (transportEl) {
      transportEl.textContent = drvState.connected
        ? (drvState.transport === 'bluetooth' ? '蓝牙' : 'USB')
        : (drvState.supported === false ? '不支持增强功能' : '未授权');
    }
    if (batEl) {
      const bat = drvState.battery;
      const pct = bat?.levelPct ?? bat?.percent ?? null;
      if (drvState.connected && pct !== null && pct !== undefined) {
        batEl.textContent = `${pct}%${bat.charging ? ' ⚡' : ''}`;
      } else {
        batEl.textContent = '--';
      }
    }
    if (padEl) padEl.textContent = diag.padName;
    if (feat05El) {
      feat05El.textContent = !drvState.connected
        ? '--'
        : drvState.transport === 'usb'
          ? '已就绪'
          : (drvState.feature05Unlocked ? '已就绪' : '基础模式');
    }
    if (steamEl) steamEl.hidden = !diag.steamConflict;
    if (authBtn) {
      authBtn.disabled = drvState.supported === false;
      authBtn.textContent = drvState.connected ? '重新授权' : '授权 DualSense';
    }
    if (zeroBtn) zeroBtn.disabled = !drvState.connected;
    return lastDiagSnapshot;
  }


function bindDriverEvents(){
 if(!activeDriver||dsBoundDriver===activeDriver)return;
 dsBoundDriver=activeDriver;
 const off=activeDriver.onStateChange?.(()=>{if(isActive()) refreshDiagnostics()});
 if(off)signal.addEventListener('abort',off,{once:true});
}
bindDriverEvents();
  async function ensureDualSenseModule() {
    if (activeDriver && activeSteamHeuristic) return activeDriver;
    if (!dsModulePromise) {
      dsModulePromise = import('/src/交互系统/DualSense驱动.mjs')
        .then(mod => {
          if (signal.aborted) return null;
          if (!activeDriver) activeDriver = mod.getSharedDualSenseDriver?.() || null;
          if (!activeSteamHeuristic) activeSteamHeuristic = mod.detectSteamInputHeuristic || null;
          bindDriverEvents();
          if (!signal.aborted && isActive()) refreshDiagnostics();
          return activeDriver;
        })
        .catch(() => activeDriver);
    }
    return dsModulePromise;
  }


  byId(ids.dsAuth)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    try {
      await drv?.requestConnect?.();
      const st = drv?.getState?.();
      refreshDiagnostics();
      if (st?.connected) {
        playUiSfx('confirm', { resume: true });
        notify?.('DualSense 授权成功', `传输：${st.transport === 'bluetooth' ? '蓝牙' : 'USB'}`, 'ground');
      } else {
        notify?.('未完成 DualSense 授权', st?.lastError ? '请检查手柄连接和浏览器权限，再重新授权。' : '已取消授权或未选择设备', 'warn');
      }
    } catch (err) {
      refreshDiagnostics();
      notify?.('未完成 DualSense 授权', '请检查手柄连接和浏览器权限，再重新授权。', 'warn');
    }
  }, { signal });

  byId(ids.dsReconnect)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    const ok = await drv?.tryReconnect?.().catch(() => false);
    refreshDiagnostics();
    if (ok) {
      playUiSfx('confirm', { resume: true });
      notify?.('已重连已授权 DualSense 手柄', '', 'ground');
    } else {
      notify?.('未找到已授权在线手柄', '请先插线/配对并点击「授权 DualSense」', 'warn');
    }
  }, { signal });

  byId(ids.dsZero)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    if (!drv?.isConnected?.()) {
      notify?.('未能停止反馈', '请先连接并授权 DualSense', 'warn');
      return;
    }
    try { await drv.clearAllEffects({ immediate: true }); } catch { notify?.("未能停止反馈","请检查手柄连接","warn"); return; }
    refreshDiagnostics();
    notify?.('已发送停止反馈请求', '停止扳机阻力、震动和灯光', 'ground');
  }, { signal });


 return {refreshDiagnostics,ensureDualSenseModule,getDiagnosticsSnapshot:()=>({...lastDiagSnapshot})}
}
