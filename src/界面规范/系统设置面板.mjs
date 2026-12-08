/**
 * Scavenger 全站共享系统设置双刃模块（Code SSOT V2.3 · 方案 A 电影指挥刃）。
 * 由主入口 `/settings` 与 `/play` 战局暂停层 1:1 共享挂载，保持 4 模块 16 项偏好、右侧实时示意刃与 DualSense 五态诊断完全一致。
 */
import {
  DEFAULT_UI_PREFS,
  UI_GLASS_LABELS,
  UI_MOTION_LABELS,
  attachPointerSpotlight,
  bindAllUiSelects,
  enhanceSegmentedFlip,
  loadUiPrefs,
  playUiSfx,
  saveUiPrefs,
  scrambleText,
} from '/ui/交互控件.mjs';
import { readSemanticPalette } from '/ui/图标与标绘.mjs';

export const SETTINGS_CAT_META = Object.freeze({
  video: { eyebrow: '01 // VIDEO & OPTICS', title: '画面与视效', firstPreview: 'aspect' },
  hud: { eyebrow: '02 // HUD & SCALE', title: '界面与 HUD', firstPreview: 'radar' },
  audio: { eyebrow: '03 // AUDIO & MIX', title: '音频与混音', firstPreview: 'sfx' },
  gamepad: { eyebrow: '04 // INPUT & DUALSENSE', title: '操控与手柄', firstPreview: 'prompt' },
});

const CHEVRON_BACK_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3.5L5 8l4.5 4.5"/></svg>';
const SELECT_CHEV_SVG = '<svg class="ui-select-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
const SELECT_CHECK_SVG = '<svg class="ui-select-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3.1 3.1 6.5-6.8"/></svg>';

function fallbackSteamInputHeuristic({ gamepads = [], hidConnected = false } = {}) {
  const pads = Array.isArray(gamepads) ? gamepads.filter(Boolean) : [];
  if (hidConnected || !pads.length) return { suspected: false, reasons: [] };
  const reasons = [];
  for (const pad of pads) {
    const id = String(pad.id || '').toLowerCase();
    if (/xinput|xbox 360|virtual|vjoy|steam/i.test(id)) {
      reasons.push('检测到标准虚拟/Xbox 映射手柄，若实际接入为 PS5 DualSense 且无法授权 WebHID，通常被 Steam Input 拦截');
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
      badgeText: 'Tier 2 · USB WebHID',
      badgeTone: 'safe',
      title: 'Sony DualSense (USB-C WebHID) 已激活',
      desc: '已接管原生 USB 0x02 双向通道：自适应扳机、RGB 灯条、5 颗指示灯、触控板与高精度 IMU 均已就绪。',
      padName: dsPad?.id || driverState?.productName || 'DualSense USB',
      steamConflict: false,
    };
  }
  if (dsConnected && transport === 'bluetooth') {
    return {
      state: 'tier2_bt',
      badgeText: 'Tier 2 · 蓝牙 0x31',
      badgeTone: 'safe',
      title: 'Sony DualSense (Bluetooth 0x31) 已激活',
      desc: driverState?.feature05Unlocked
        ? '已完成 Feature Report 0x05 蓝牙校准解锁与 0xA2 IEEE CRC-32 全报文握手，无线完整功能就绪。'
        : '蓝牙 WebHID 已连接，正在同步完整 77B 传感器报告与扳机通道。',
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
      title: '检测到疑似 Steam Input / 虚拟手柄接管冲突',
      desc: (steamHint.reasons && steamHint.reasons[0]) || '标准手柄已识别，但疑似被 Steam Input 拦截原生 Sony DualSense HID 接口。',
      padName: dsPad?.id || '虚拟手柄',
      steamConflict: true,
    };
  }
  if (connectedPads.length > 0) {
    return {
      state: 'tier1_pending_hid',
      badgeText: 'Tier 1 · 标准手柄',
      badgeTone: 'select',
      title: '已识别标准手柄（Tier 1 通用模式）',
      desc: driverState?.supported === false
        ? '当前浏览器不支持 WebHID API，已自动平稳降级至 Tier 1 全量通用手柄操控。'
        : '全量实战与大厅操控立即可用；若使用 PS5 DualSense，可点击下方按钮授权 WebHID 解锁扳机与触控板增强。',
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
      ? '当前浏览器不支持 WebHID；接入任意标准手柄仍可启用 Tier 1 通用模式。'
      : '接入任意 Xbox / PlayStation 标准手柄即可启用 Tier 1 通用操作；授权 Sony DualSense WebHID 可解锁自适应扳机、灯条与触控板增强。',
    padName: '无设备',
    steamConflict: false,
  };
}

function escapeAttr(val) {
  return String(val ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildSettingsIds(idPrefix = 'set', idOverrides = {}) {
  const p = String(idPrefix || 'set');
  return {
    workspace: idOverrides.workspace ?? (p === 'set' ? 'settings-workspace' : `${p}-workspace`),
    gamepadPane: idOverrides.gamepadPane ?? (p === 'set' ? 'settings-gamepad-pod' : `${p}-gamepad-pod`),
    backBtn: idOverrides.backBtn ?? `${p}-back-btn`,
    resetPrefs: idOverrides.resetPrefs ?? `${p}-reset-prefs`,
    catNav: idOverrides.catNav ?? `${p}-cat-nav`,
    catInk: idOverrides.catInk ?? `${p}-cat-ink`,
    paneEyebrow: idOverrides.paneEyebrow ?? `${p}-pane-eyebrow`,
    paneTitle: idOverrides.paneTitle ?? `${p}-pane-title`,
    aspectSelect: idOverrides.aspectSelect ?? `${p}-aspect-select`,
    bloomToggle: idOverrides.bloomToggle ?? `${p}-bloom-toggle`,
    dofSeg: idOverrides.dofSeg ?? `${p}-dof-seg`,
    minimapThemeSeg: idOverrides.minimapThemeSeg ?? `${p}-minimap-theme-seg`,
    sizeSeg: idOverrides.sizeSeg ?? `${p}-size-seg`,
    motionSeg: idOverrides.motionSeg ?? `${p}-motion-seg`,
    hudGlassSeg: idOverrides.hudGlassSeg ?? `${p}-hud-glass-seg`,
    testSfx: idOverrides.testSfx ?? `${p}-test-sfx`,
    sfxToggle: idOverrides.sfxToggle ?? `${p}-sfx-toggle`,
    volRange: idOverrides.volRange ?? `${p}-vol-range`,
    volTxt: idOverrides.volTxt ?? `${p}-vol-txt`,
    vehAudioToggle: idOverrides.vehAudioToggle ?? `${p}-veh-audio-toggle`,
    vehVolRange: idOverrides.vehVolRange ?? `${p}-veh-vol-range`,
    vehVolTxt: idOverrides.vehVolTxt ?? `${p}-veh-vol-txt`,
    dsDiagCard: idOverrides.dsDiagCard ?? `${p}-ds-diag-card`,
    dsDiagTitle: idOverrides.dsDiagTitle ?? `${p}-ds-diag-title`,
    dsStateBadge: idOverrides.dsStateBadge ?? `${p}-ds-state-badge`,
    dsDiagDesc: idOverrides.dsDiagDesc ?? `${p}-ds-diag-desc`,
    dsTransport: idOverrides.dsTransport ?? `${p}-ds-transport`,
    dsBattery: idOverrides.dsBattery ?? `${p}-ds-battery`,
    dsPadName: idOverrides.dsPadName ?? `${p}-ds-pad-name`,
    dsFeat05: idOverrides.dsFeat05 ?? `${p}-ds-feat05`,
    dsSteamGuide: idOverrides.dsSteamGuide ?? `${p}-ds-steam-guide`,
    dsAuth: idOverrides.dsAuth ?? `${p}-ds-auth`,
    dsReconnect: idOverrides.dsReconnect ?? `${p}-ds-reconnect`,
    dsZero: idOverrides.dsZero ?? `${p}-ds-zero`,
    inputPromptSelect: idOverrides.inputPromptSelect ?? `${p}-input-prompt-select`,
    psSwapToggle: idOverrides.psSwapToggle ?? `${p}-ps-swap-toggle`,
    dsTriggerRange: idOverrides.dsTriggerRange ?? `${p}-ds-trigger-range`,
    dsTriggerTxt: idOverrides.dsTriggerTxt ?? `${p}-ds-trigger-txt`,
    dsHapticRange: idOverrides.dsHapticRange ?? `${p}-ds-haptic-range`,
    dsHapticTxt: idOverrides.dsHapticTxt ?? `${p}-ds-haptic-txt`,
    dsGyroToggle: idOverrides.dsGyroToggle ?? `${p}-ds-gyro-toggle`,
    expFold: idOverrides.expFold ?? `${p}-exp-fold`,
    dsSpeakerToggle: idOverrides.dsSpeakerToggle ?? `${p}-ds-speaker-toggle`,
    previewCol: idOverrides.previewCol ?? `${p}-preview-col`,
    previewAccent: idOverrides.previewAccent ?? `${p}-preview-accent`,
    previewStage: idOverrides.previewStage ?? `${p}-preview-stage`,
    previewTitle: idOverrides.previewTitle ?? `${p}-preview-title`,
    previewDesc: idOverrides.previewDesc ?? `${p}-preview-desc`,
    bloomGrad: idOverrides.bloomGrad ?? `${p}-bglow`,
  };
}

function buildSettingsMarkup({
  ids,
  mode,
  backLabel,
  backTitle,
  backGoto,
  headerNavHtml,
  dualsenseLabUrl,
}) {
  const isShell = mode === 'shell';
  const topbarCls = isShell ? 'ui-settings-topbar armory-topbar-float settings-topbar-float' : 'ui-settings-topbar';
  const leftCls = isShell ? 'ui-settings-topbar-left armory-float-left' : 'ui-settings-topbar-left';
  const rightCls = isShell ? 'ui-settings-topbar-right armory-float-right' : 'ui-settings-topbar-right';
  const gotoAttr = backGoto ? ` data-goto="${escapeAttr(backGoto)}"` : '';

  return `
    <header class="${topbarCls}" aria-label="系统设置轻导航">
      <div class="${leftCls}">
        <button type="button" class="ui-back-home" id="${ids.backBtn}"${gotoAttr} title="${escapeAttr(backTitle)}">
          <span class="ui-back-home-arrow" aria-hidden="true">${CHEVRON_BACK_SVG}</span>
          <span>${escapeAttr(backLabel)}</span>
        </button>
        ${headerNavHtml || ''}
      </div>
      <div class="${rightCls}">
        <div class="set-sync-badge"><span class="set-sync-dot" aria-hidden="true"></span><span>自动保存</span></div>
        <button type="button" class="ui-btn ui-btn--sm set-reset-btn" id="${ids.resetPrefs}" title="恢复全部参数默认 [R]">
          <span>恢复默认</span>
          <kbd class="ui-kbd">R</kbd>
        </button>
      </div>
    </header>

    <div class="settings-workspace" id="${ids.workspace}">
      <aside class="set-nav-col" aria-label="设置分类">
        <div class="set-nav-top">
          <div class="set-nav-head">
            <span class="ui-eyebrow">SYSTEM // CONFIG</span>
            <h2 class="ui-display">系统设置</h2>
          </div>
          <nav class="set-cat-nav" id="${ids.catNav}" role="tablist" aria-label="设置模块">
            <span class="set-cat-ink" id="${ids.catInk}" aria-hidden="true"></span>
            <button type="button" class="set-cat-btn ui-spotlight is-active" data-cat="video" role="tab" aria-selected="true">
              <span class="set-cat-idx ui-mono">01</span>
              <span class="set-cat-label"><strong>画面与视效</strong></span>
            </button>
            <button type="button" class="set-cat-btn ui-spotlight" data-cat="hud" role="tab" aria-selected="false">
              <span class="set-cat-idx ui-mono">02</span>
              <span class="set-cat-label"><strong>界面与 HUD</strong></span>
            </button>
            <button type="button" class="set-cat-btn ui-spotlight" data-cat="audio" role="tab" aria-selected="false">
              <span class="set-cat-idx ui-mono">03</span>
              <span class="set-cat-label"><strong>音频与混音</strong></span>
            </button>
            <button type="button" class="set-cat-btn ui-spotlight" data-cat="gamepad" role="tab" aria-selected="false">
              <span class="set-cat-idx ui-mono">04</span>
              <span class="set-cat-label"><strong>操控与手柄</strong></span>
            </button>
          </nav>
        </div>
      </aside>

      <section class="set-content-col" aria-label="设置项">
        <div class="set-content-head">
          <span class="ui-eyebrow set-pane-eyebrow" id="${ids.paneEyebrow}">01 // VIDEO &amp; OPTICS</span>
          <h3 class="ui-display" id="${ids.paneTitle}">画面与视效</h3>
        </div>

        <div class="set-content-scroll ui-scroll">
          <div class="set-cat-pane" data-pane="video">
            <div class="set-row ui-spotlight is-focused" data-preview="aspect" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">画幅模式</span>
                <span class="set-row-brief">540p 全屏自适应或 16:9 / 21:9</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-select set-ctrl-select" id="${ids.aspectSelect}" data-value="full">
                  <button type="button" class="ui-select-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-label="画幅模式">
                    <span class="ui-select-val"><span class="ui-select-txt">全屏 540p</span></span>
                    ${SELECT_CHEV_SVG}
                  </button>
                  <div class="ui-select-menu" role="listbox" hidden>
                    <button type="button" class="ui-select-option" role="option" data-val="full" aria-selected="true"><span class="ui-select-option-title">全屏 540p</span>${SELECT_CHECK_SVG}</button>
                    <button type="button" class="ui-select-option" role="option" data-val="16:9" aria-selected="false"><span class="ui-select-option-title">16:9</span>${SELECT_CHECK_SVG}</button>
                    <button type="button" class="ui-select-option" role="option" data-val="21:9" aria-selected="false"><span class="ui-select-option-title">21:9 超宽</span>${SELECT_CHECK_SVG}</button>
                  </div>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="bloom" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">HDR 辉光</span>
                <span class="set-row-brief">增强爆炸与曳光弹溢光</span>
              </div>
              <div class="set-row-ctrl">
                <button type="button" class="ui-toggle" id="${ids.bloomToggle}" role="switch" aria-checked="true" aria-label="HDR 辉光"></button>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="dof" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">远景景深</span>
                <span class="set-row-brief">仅柔化远景，前景与 HUD 锐利</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-size-seg set-seg-3" id="${ids.dofSeg}" role="group" aria-label="远景景深">
                  <button type="button" class="ui-size-seg-btn" data-dof="off">关闭</button>
                  <button type="button" class="ui-size-seg-btn active" data-dof="soft">柔和</button>
                  <button type="button" class="ui-size-seg-btn" data-dof="standard">标准</button>
                </div>
              </div>
            </div>
          </div>

          <div class="set-cat-pane" data-pane="hud" hidden>
            <div class="set-row ui-spotlight" data-preview="radar" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">雷达风格</span>
                <span class="set-row-brief">小雷达军图，大地图暗绿</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-size-seg set-seg-3" id="${ids.minimapThemeSeg}" role="group" aria-label="雷达风格">
                  <button type="button" class="ui-size-seg-btn active" data-mm-theme="auto">双态</button>
                  <button type="button" class="ui-size-seg-btn" data-mm-theme="military_glow">军图</button>
                  <button type="button" class="ui-size-seg-btn" data-mm-theme="phosphor_radar">暗绿</button>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="size" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">界面尺码</span>
                <span class="set-row-brief">原生字号与按钮高度</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-size-seg set-seg-3" id="${ids.sizeSeg}" role="group" aria-label="界面尺码">
                  <button type="button" class="ui-size-seg-btn" data-size="compact">紧凑</button>
                  <button type="button" class="ui-size-seg-btn active" data-size="lg">标准</button>
                  <button type="button" class="ui-size-seg-btn" data-size="xl">超大</button>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="motion" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">动效档位</span>
                <span class="set-row-brief">弹力过渡 / 极速 / 关闭</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-size-seg set-seg-3" id="${ids.motionSeg}" role="group" aria-label="动效档位">
                  <button type="button" class="ui-size-seg-btn active" data-motion="spring">弹力</button>
                  <button type="button" class="ui-size-seg-btn" data-motion="esports">极速</button>
                  <button type="button" class="ui-size-seg-btn" data-motion="reduced">关闭</button>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="hudGlass" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">HUD 材质</span>
                <span class="set-row-brief">L1 轻烟炭毛玻璃 / 极速实底</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-size-seg set-seg-2" id="${ids.hudGlassSeg}" role="group" aria-label="HUD 材质">
                  <button type="button" class="ui-size-seg-btn active" data-glass="glass">毛玻璃</button>
                  <button type="button" class="ui-size-seg-btn" data-glass="solid">极速实底</button>
                </div>
              </div>
            </div>
          </div>

          <div class="set-cat-pane" data-pane="audio" hidden>
            <div class="set-row ui-spotlight" data-preview="sfx" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">界面提示音</span>
                <span class="set-row-brief">菜单与编队确认音效</span>
              </div>
              <div class="set-row-ctrl">
                <button type="button" class="ui-btn ui-btn--sm" id="${ids.testSfx}">试听</button>
                <button type="button" class="ui-toggle" id="${ids.sfxToggle}" role="switch" aria-checked="true" aria-label="界面提示音"></button>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="sfxVol" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">提示音量</span>
              </div>
              <div class="set-row-ctrl">
                <div class="set-slider-wrap">
                  <input type="range" class="ui-range" id="${ids.volRange}" min="0" max="100" value="35" aria-label="提示音量" />
                  <span class="set-slider-val ui-mono" id="${ids.volTxt}">35%</span>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="vehAudio" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">载具引擎音</span>
                <span class="set-row-brief">战场 3D 空间引擎混音</span>
              </div>
              <div class="set-row-ctrl">
                <button type="button" class="ui-toggle" id="${ids.vehAudioToggle}" role="switch" aria-checked="true" aria-label="载具引擎音"></button>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="vehVol" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">引擎音量</span>
              </div>
              <div class="set-row-ctrl">
                <div class="set-slider-wrap">
                  <input type="range" class="ui-range" id="${ids.vehVolRange}" min="0" max="100" value="45" aria-label="引擎音量" />
                  <span class="set-slider-val ui-mono" id="${ids.vehVolTxt}">45%</span>
                </div>
              </div>
            </div>
          </div>

          <div class="set-cat-pane" data-pane="gamepad" id="${ids.gamepadPane}" hidden>
            <div class="ds-diag-card" id="${ids.dsDiagCard}" data-diag-state="none" data-preview="prompt">
              <div class="ds-diag-head">
                <strong id="${ids.dsDiagTitle}">DualSense 未连接</strong>
                <span class="ui-badge" id="${ids.dsStateBadge}" data-tone="muted">未连接</span>
              </div>
              <p class="settings-hint ds-diag-desc" id="${ids.dsDiagDesc}">接入标准手柄即可启用通用操控，授权 WebHID 解锁扳机与触控板。</p>

              <div class="ds-diag-kv-row">
                <div class="ds-diag-kv"><span>协议</span><b class="ui-mono" id="${ids.dsTransport}">未授权</b></div>
                <div class="ds-diag-kv"><span>电量</span><b class="ui-mono" id="${ids.dsBattery}">--</b></div>
                <div class="ds-diag-kv"><span>设备</span><b class="ui-mono" id="${ids.dsPadName}">无设备</b></div>
                <div class="ds-diag-kv"><span>蓝牙</span><b class="ui-mono" id="${ids.dsFeat05}">--</b></div>
              </div>

              <div class="ds-steam-guide" id="${ids.dsSteamGuide}" hidden>
                <strong>检测到疑似 Steam Input 冲突</strong>
                <ol>
                  <li>在 Steam「设置 → 控制器」关闭 PlayStation 控制器输入支持。</li>
                  <li>重新插拔数据线，或点击下方重新授权 WebHID。</li>
                </ol>
              </div>

              <div class="ds-diag-actions">
                <button type="button" class="ui-btn ui-btn--sm set-ds-auth-btn" id="${ids.dsAuth}">授权 DualSense</button>
                <button type="button" class="ui-btn ui-btn--sm" id="${ids.dsReconnect}">重连</button>
                <button type="button" class="ui-btn ui-btn--sm" id="${ids.dsZero}">清零</button>
                <a class="ui-btn ui-btn--sm ui-btn--ghost" href="${escapeAttr(dualsenseLabUrl)}" target="_blank" rel="noopener">试验台 ↗</a>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="prompt" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">按键图标</span>
              </div>
              <div class="set-row-ctrl">
                <div class="ui-select set-ctrl-select" id="${ids.inputPromptSelect}" data-value="auto">
                  <button type="button" class="ui-select-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-label="按键图标">
                    <span class="ui-select-val"><span class="ui-select-txt">自动</span></span>
                    ${SELECT_CHEV_SVG}
                  </button>
                  <div class="ui-select-menu" role="listbox" hidden>
                    <button type="button" class="ui-select-option" role="option" data-val="auto" aria-selected="true"><span class="ui-select-option-title">自动</span>${SELECT_CHECK_SVG}</button>
                    <button type="button" class="ui-select-option" role="option" data-val="kbm" aria-selected="false"><span class="ui-select-option-title">键鼠</span>${SELECT_CHECK_SVG}</button>
                    <button type="button" class="ui-select-option" role="option" data-val="ps5" aria-selected="false"><span class="ui-select-option-title">PS5</span>${SELECT_CHECK_SVG}</button>
                    <button type="button" class="ui-select-option" role="option" data-val="xbox" aria-selected="false"><span class="ui-select-option-title">Xbox</span>${SELECT_CHECK_SVG}</button>
                  </div>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="psSwap" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">○ / × 确认互换</span>
              </div>
              <div class="set-row-ctrl">
                <button type="button" class="ui-toggle" id="${ids.psSwapToggle}" role="switch" aria-checked="false" aria-label="确认取消互换"></button>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="trigger" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">扳机阻力</span>
              </div>
              <div class="set-row-ctrl">
                <div class="set-slider-wrap">
                  <input type="range" class="ui-range" id="${ids.dsTriggerRange}" min="0" max="100" value="80" aria-label="扳机阻力" />
                  <span class="set-slider-val ui-mono" id="${ids.dsTriggerTxt}">80%</span>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="haptic" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">手柄震动</span>
              </div>
              <div class="set-row-ctrl">
                <div class="set-slider-wrap">
                  <input type="range" class="ui-range" id="${ids.dsHapticRange}" min="0" max="100" value="70" aria-label="手柄震动" />
                  <span class="set-slider-val ui-mono" id="${ids.dsHapticTxt}">70%</span>
                </div>
              </div>
            </div>

            <div class="set-row ui-spotlight" data-preview="gyro" tabindex="0">
              <div class="set-row-meta">
                <span class="set-row-title">陀螺仪辅助</span>
              </div>
              <div class="set-row-ctrl">
                <button type="button" class="ui-toggle" id="${ids.dsGyroToggle}" role="switch" aria-checked="false" aria-label="陀螺仪辅助"></button>
              </div>
            </div>

            <details class="set-exp-fold" id="${ids.expFold}">
              <summary>预留选项</summary>
              <div class="set-row ui-spotlight" data-preview="speaker" tabindex="0">
                <div class="set-row-meta">
                  <span class="set-row-title">手柄扬声器</span>
                </div>
                <div class="set-row-ctrl">
                  <button type="button" class="ui-toggle" id="${ids.dsSpeakerToggle}" role="switch" aria-checked="false" aria-label="手柄扬声器"></button>
                </div>
              </div>
            </details>
          </div>
        </div>
      </section>

      <aside class="set-preview-col" id="${ids.previewCol}" aria-label="视觉示意">
        <div class="set-preview-accent" id="${ids.previewAccent}" aria-hidden="true"></div>
        <div class="set-preview-stage" id="${ids.previewStage}"></div>
        <div class="set-preview-body">
          <span class="ui-eyebrow">LIVE PREVIEW // 实时示意</span>
          <h4 id="${ids.previewTitle}">画幅模式</h4>
          <p class="set-preview-desc" id="${ids.previewDesc}"></p>
        </div>
      </aside>
    </div>
  `;
}

/**
 * 挂载共享系统设置双刃面板至指定宿主容器，供 `/settings` 与 `/play` 战局暂停层 1:1 复用。
 */
export function mountSystemSettingsPanel(containerEl, options = {}) {
  if (!containerEl) return null;

  const {
    mode = 'shell',
    idPrefix = 'set',
    idOverrides = {},
    backLabel = '返回大厅',
    backTitle = '返回作战大厅',
    backGoto = null,
    headerNavHtml = '',
    escStack = null,
    sizeCtrl = null,
    motionCtrl = null,
    glassCtrl = null,
    dualsenseDriver = null,
    dualsenseLabUrl = '/dev/dualsense-lab',
    isActive = () => true,
    notify = null,
    onBack = null,
    onPrefsApplied = null,
  } = options;

  const prefersReducedMotion = Boolean(
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
  );
  const ids = buildSettingsIds(idPrefix, idOverrides);
  containerEl.classList.add('ui-settings-shell');
  containerEl.innerHTML = buildSettingsMarkup({
    ids,
    mode,
    backLabel,
    backTitle,
    backGoto,
    headerNavHtml,
    dualsenseLabUrl,
  });

  const byId = id => document.getElementById(id);
  const ac = new AbortController();
  const { signal } = ac;

  bindAllUiSelects(containerEl, { escStack, dropupThreshold: 190 });
  const stopSpotlight = attachPointerSpotlight('.set-cat-btn, .set-row', containerEl);

  const dofFlip = enhanceSegmentedFlip(byId(ids.dofSeg));
  const mmFlip = enhanceSegmentedFlip(byId(ids.minimapThemeSeg));
  const sizeFlip = enhanceSegmentedFlip(byId(ids.sizeSeg));
  const motionFlip = enhanceSegmentedFlip(byId(ids.motionSeg));
  const hudGlassFlip = enhanceSegmentedFlip(byId(ids.hudGlassSeg));

  let prefs = loadUiPrefs();
  let activeCat = 'video';
  let activePreviewKey = 'aspect';
  let activeDriver = dualsenseDriver || null;
  let activeSteamHeuristic = null;
  let dsModulePromise = null;
  let dsBoundDriver = null;
  let lastDiagSnapshot = resolveDualSenseDiagnosticState({
    gamepads: [],
    driverState: activeDriver?.getState?.() || null,
    steamHeuristic: activeSteamHeuristic,
  });

  function isMotionReduced() {
    return prefersReducedMotion || Boolean(motionCtrl?.isReduced?.()) || prefs.motionLevel === 'reduced';
  }

  function updateCatInk() {
    const nav = byId(ids.catNav);
    const ink = byId(ids.catInk);
    const activeBtn = nav?.querySelector('.set-cat-btn.is-active');
    if (!nav || !ink || !activeBtn) return;
    ink.style.height = `${activeBtn.offsetHeight}px`;
    ink.style.transform = `translate3d(0, ${activeBtn.offsetTop}px, 0)`;
  }

  function syncFlips() {
    updateCatInk();
    dofFlip?.update?.();
    mmFlip?.update?.();
    sizeFlip?.update?.();
    motionFlip?.update?.();
    hudGlassFlip?.update?.();
  }

  function renderPreview(key = activePreviewKey, { animateAccent = true } = {}) {
    activePreviewKey = key || 'aspect';
    containerEl.querySelectorAll('.set-row').forEach(r => {
      r.classList.toggle('is-focused', r.dataset.preview === activePreviewKey);
    });
    const stage = byId(ids.previewStage);
    const titleEl = byId(ids.previewTitle);
    const descEl = byId(ids.previewDesc);
    if (!stage || !titleEl || !descEl) return;

    const pal = readSemanticPalette();
    const sfxVolPct = Math.round((prefs.volume ?? 0.35) * 100);
    const vehVolPct = Math.round((prefs.vehicleAudioVolume ?? 0.45) * 100);
    const trigPct = Math.round((prefs.dualsenseTriggerIntensity ?? 0.8) * 100);
    const hapPct = Math.round((prefs.dualsenseHapticIntensity ?? 0.7) * 100);

    const previewMap = {
      aspect: () => {
        const a = prefs.aspect || 'full';
        const w = a === '16:9' ? 176 : (a === '21:9' ? 236 : 260);
        const h = a === 'full' ? 136 : 100;
        const x = (280 - w) / 2;
        const y = (156 - h) / 2;
        const label = a === '16:9' ? '960×540' : (a === '21:9' ? '1280×540' : 'FULL 540P');
        return {
          title: '画幅模式',
          desc: '默认全屏 540p 零黑边，也可切换 16:9 或 21:9 超宽取景。',
          html: `<svg width="280" height="156" viewBox="0 0 280 156">
            <rect x="8" y="8" width="264" height="140" rx="6" fill="var(--ui-bg-canvas)" stroke="var(--ui-line-base)" stroke-dasharray="4 4"/>
            <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="var(--ui-state-select-fill)" stroke="${pal.select}" stroke-width="2"/>
            <text x="140" y="82" text-anchor="middle" fill="var(--ui-text-primary)" font-size="11.5" font-family="monospace" font-weight="700">${label}</text>
          </svg>`,
        };
      },
      bloom: () => {
        const on = Boolean(prefs.bloomEnabled);
        return {
          title: 'HDR 辉光',
          desc: '增强爆炸火光与曳光弹溢光，保持场景锐利。',
          html: `<svg width="260" height="148" viewBox="0 0 260 148">
            <defs><radialGradient id="${ids.bloomGrad}"><stop offset="0%" stop-color="#fff4c4" stop-opacity="${on ? 0.95 : 0.7}"/><stop offset="45%" stop-color="${pal.plane}" stop-opacity="${on ? 0.55 : 0}"/><stop offset="100%" stop-color="${pal.plane}" stop-opacity="0"/></radialGradient></defs>
            <rect x="18" y="106" width="224" height="22" rx="4" fill="var(--ui-bg-pod-2)"/>
            <circle cx="130" cy="74" r="${on ? 56 : 18}" fill="url(#${ids.bloomGrad})"/>
            <circle cx="130" cy="74" r="14" fill="#fff3c2"/>
            <line x1="42" y1="98" x2="112" y2="78" stroke="${pal.select}" stroke-width="${on ? 3.5 : 1.8}" stroke-linecap="round" opacity="${on ? 0.95 : 0.7}"/>
          </svg>`,
        };
      },
      dof: () => {
        const d = prefs.dofMode || 'soft';
        const label = d === 'off' ? '锐利' : (d === 'soft' ? '轻柔虚化' : '明显虚化');
        return {
          title: '远景景深',
          desc: '仅柔化远方地貌，前景单位与 HUD 始终锐利。',
          html: `<svg width="260" height="148" viewBox="0 0 260 148">
            <rect x="16" y="20" width="228" height="34" rx="5" fill="var(--ui-bg-pod-2)" opacity="${d === 'off' ? 1 : (d === 'soft' ? 0.58 : 0.34)}"/>
            <text x="130" y="41" text-anchor="middle" fill="var(--ui-text-secondary)" font-size="11">远景（${label}）</text>
            <rect x="16" y="64" width="228" height="62" rx="6" fill="var(--ui-bg-pod)" stroke="${pal.ground}" stroke-width="1.5"/>
            <text x="130" y="99" text-anchor="middle" fill="${pal.ground}" font-size="12" font-weight="700">前景与 HUD · 锐利</text>
          </svg>`,
        };
      },
      radar: () => {
        const m = prefs.minimapThemeMode || 'auto';
        const leftCol = m === 'phosphor_radar' ? '#103524' : '#252c26';
        const leftGrid = m === 'phosphor_radar' ? pal.ground : pal.select;
        const rightCol = m === 'military_glow' ? '#252c26' : '#0b261b';
        const rightGrid = m === 'military_glow' ? pal.select : pal.ground;
        return {
          title: '雷达风格',
          desc: '双态模式：小雷达军图微光，按 M 大地图自动切暗绿屏。',
          html: `<svg width="268" height="146" viewBox="0 0 268 146">
            <rect x="14" y="20" width="110" height="98" rx="7" fill="${leftCol}" stroke="${leftGrid}" stroke-opacity="0.7"/>
            <circle cx="69" cy="69" r="30" fill="none" stroke="${leftGrid}" stroke-opacity="0.35"/>
            <circle cx="62" cy="64" r="3.5" fill="${pal.select}"/>
            <text x="69" y="134" text-anchor="middle" fill="var(--ui-text-secondary)" font-size="10.5">小雷达</text>
            <rect x="144" y="20" width="110" height="98" rx="7" fill="${rightCol}" stroke="${rightGrid}" stroke-opacity="0.75"/>
            <circle cx="199" cy="69" r="34" fill="none" stroke="${rightGrid}" stroke-opacity="0.4"/>
            <line x1="199" y1="69" x2="225" y2="48" stroke="${rightGrid}" stroke-width="2"/>
            <text x="199" y="134" text-anchor="middle" fill="var(--ui-text-secondary)" font-size="10.5">大地图</text>
          </svg>`,
        };
      },
      size: () => {
        const sz = prefs.uiSize || 'lg';
        const h = sz === 'compact' ? 24 : (sz === 'xl' ? 40 : 32);
        const fs = sz === 'compact' ? 11 : (sz === 'xl' ? 14 : 12.5);
        return {
          title: '界面尺码',
          desc: '原生调整字号与按钮高度，无缩放发虚。',
          html: `<div style="height:${h}px;padding:0 18px;border-radius:var(--ui-r-sm);background:var(--ui-state-select);color:var(--ui-text-inverse);font-weight:800;font-size:${fs}px;display:flex;align-items:center">确认部署</div>`,
        };
      },
      motion: () => ({
        title: '动效档位',
        desc: '弹力带轻回弹，极速去过冲，关闭则全部瞬切。',
        html: '<div class="set-motion-demo-track"><div class="set-motion-demo-pill"></div></div>',
      }),
      hudGlass: () => {
        const isGlass = (prefs.hudGlassMode || 'glass') === 'glass';
        return {
          title: 'HUD 材质',
          desc: isGlass
            ? 'L1 轻烟炭毛玻璃（blur 10px + 微光顶边），顶栏与底舱一体通透。'
            : '极速实底模式：关闭常驻 HUD 模糊滤镜，最大化低配核显帧率余量。',
          html: `<div style="position:relative;width:248px;height:112px;border-radius:10px;overflow:hidden;border:1px solid var(--ui-line-base);background:linear-gradient(135deg,#6f7a58 0%,#9e9b76 46%,#3d5a58 100%)">
            <div style="position:absolute;inset:0;background:radial-gradient(circle at 28% 35%,rgba(240,211,114,0.48),transparent 42%),radial-gradient(circle at 75% 70%,rgba(56,229,192,0.38),transparent 46%)"></div>
            <div style="position:relative;margin:18px auto 0;width:196px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:${isGlass ? 'rgba(13,15,22,0.74)' : 'rgba(19,20,28,0.96)'};${isGlass ? 'backdrop-filter:blur(10px) saturate(1.16);-webkit-backdrop-filter:blur(10px) saturate(1.16);' : ''}box-shadow:inset 0 1px 0 rgba(255,255,255,0.13),0 8px 20px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:space-between;gap:8px">
              <span style="font-size:11.5px;font-weight:800;color:var(--ui-text-primary)">AIRBASE · 16/50</span>
              <span class="ui-mono" style="font-size:10px;padding:2px 6px;border-radius:999px;background:rgba(240,211,114,0.16);color:var(--ui-state-select);font-weight:800">${isGlass ? 'BLUR 10PX' : 'SOLID'}</span>
            </div>
          </div>`,
        };
      },
      sfx: () => {
        const on = Boolean(prefs.sfxEnabled);
        const bars = [0.35, 0.72, 1, 0.62, 0.88, 0.45, 0.78, 0.3]
          .map(v => `<span style="width:10px;height:${on ? Math.max(8, Math.round(v * (sfxVolPct / 100) * 64 + 8)) : 6}px;border-radius:3px;background:${on ? 'var(--ui-state-select)' : 'var(--ui-line-strong)'};transition:height 180ms"></span>`)
          .join('');
        return {
          title: '界面提示音',
          desc: '仅菜单与编队操作发声，实战高频选车静音。',
          html: `<div style="display:flex;align-items:flex-end;gap:6px;height:68px">${bars}</div>`,
        };
      },
      sfxVol: () => previewMap.sfx(),
      vehAudio: () => {
        const on = Boolean(prefs.vehicleAudioEnabled);
        const bars = [0.5, 0.9, 0.65, 1, 0.75, 0.55, 0.82, 0.4]
          .map(v => `<span style="width:10px;height:${on ? Math.max(8, Math.round(v * (vehVolPct / 100) * 64 + 8)) : 6}px;border-radius:3px;background:${on ? 'var(--ui-ch-ground)' : 'var(--ui-line-strong)'};transition:height 180ms"></span>`)
          .join('');
        return {
          title: '载具引擎音',
          desc: '3D 空间引擎混音，镜头拉高自动淡出。',
          html: `<div style="display:flex;align-items:flex-end;gap:6px;height:68px">${bars}</div>`,
        };
      },
      vehVol: () => previewMap.vehAudio(),
      prompt: () => {
        const modeVal = prefs.inputPromptMode || 'auto';
        const swap = Boolean(prefs.psConfirmSwap);
        const okLbl = modeVal === 'kbm' ? 'SPACE' : (modeVal === 'xbox' ? 'A 确认' : (swap ? '○ 确认' : '× 确认'));
        const backLbl = modeVal === 'kbm' ? 'ESC' : (modeVal === 'xbox' ? 'B 返回' : (swap ? '× 返回' : '○ 返回'));
        return {
          title: '按键图标',
          desc: '自动识别键鼠或手柄输入，也可手动锁定图标风格。',
          html: `<div style="display:flex;gap:12px;align-items:center">
            <span style="padding:8px 14px;border-radius:var(--ui-r-control);background:var(--ui-bg-pod-2);border:1px solid var(--ui-state-select);font-weight:800;color:var(--ui-state-select)">${okLbl}</span>
            <span style="padding:8px 14px;border-radius:var(--ui-r-control);background:var(--ui-bg-pod-2);border:1px solid var(--ui-line-strong);font-weight:700;color:var(--ui-text-primary)">${backLbl}</span>
          </div>`,
        };
      },
      psSwap: () => previewMap.prompt(),
      trigger: () => ({
        title: '扳机与震动',
        desc: '调节 DualSense R2 扳机阻尼与马达震动强度。',
        html: `<div style="width:220px;display:flex;flex-direction:column;gap:10px">
          <div style="font-size:11px;color:var(--ui-text-secondary);display:flex;justify-content:space-between"><span>扳机阻力</span><b style="color:var(--ui-state-select)">${trigPct}%</b></div>
          <div style="height:8px;border-radius:99px;background:var(--ui-bg-canvas);overflow:hidden"><div style="height:100%;width:${trigPct}%;background:var(--ui-state-select);transition:width 140ms"></div></div>
          <div style="font-size:11px;color:var(--ui-text-secondary);display:flex;justify-content:space-between"><span>马达震动</span><b style="color:var(--ui-ch-heli)">${hapPct}%</b></div>
          <div style="height:8px;border-radius:99px;background:var(--ui-bg-canvas);overflow:hidden"><div style="height:100%;width:${hapPct}%;background:var(--ui-ch-heli);transition:width 140ms"></div></div>
        </div>`,
      }),
      haptic: () => previewMap.trigger(),
      gyro: () => {
        const on = Boolean(prefs.dualsenseGyroEnabled);
        const col = on ? pal.heli : 'var(--ui-text-muted)';
        return {
          title: '陀螺仪辅助',
          desc: '支持武器库微视差与空袭落点手腕微调。',
          html: `<svg width="160" height="120" viewBox="0 0 160 120">
            <circle cx="80" cy="60" r="40" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="4 4"/>
            <line x1="80" y1="12" x2="80" y2="108" stroke="${col}" stroke-opacity="0.45"/>
            <line x1="32" y1="60" x2="128" y2="60" stroke="${col}" stroke-opacity="0.45"/>
            <circle cx="80" cy="60" r="6" fill="${on ? pal.select : 'var(--ui-text-muted)'}"/>
          </svg>`,
        };
      },
      speaker: () => ({
        title: '手柄扬声器',
        desc: '远期电台声效预留开关。',
        html: '<div style="font-size:12px;color:var(--ui-text-muted)">预留项</div>',
      }),
    };

    const item = (previewMap[activePreviewKey] || previewMap.aspect)();
    stage.innerHTML = item.html;
    titleEl.textContent = item.title;
    descEl.textContent = item.desc;
    const accentEl = byId(ids.previewAccent);
    if (accentEl) {
      accentEl.classList.remove('is-pulse');
      if (animateAccent && !isMotionReduced()) {
        void accentEl.offsetWidth;
        accentEl.classList.add('is-pulse');
      }
    }
  }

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
        ? (drvState.transport === 'bluetooth' ? 'Bluetooth (0x31)' : 'USB-C (0x02)')
        : (drvState.supported === false ? '不支持 WebHID' : '未授权');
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
          ? 'USB 直通'
          : (drvState.feature05Unlocked ? '0x05 已解锁' : '基础 9B');
    }
    if (steamEl) steamEl.hidden = !diag.steamConflict;
    if (authBtn) {
      authBtn.disabled = drvState.supported === false;
      authBtn.textContent = drvState.connected ? '切换/重新授权 WebHID' : '授权 DualSense (WebHID)';
    }
    if (zeroBtn) zeroBtn.disabled = !drvState.connected;
    return lastDiagSnapshot;
  }

  function bindDriverEvents() {
    if (!activeDriver || dsBoundDriver === activeDriver) return;
    dsBoundDriver = activeDriver;
    activeDriver.onStateChange?.(() => {
      if (!signal.aborted) refreshDiagnostics();
    });
    activeDriver.onInput?.(() => {
      if (!signal.aborted && isActive()) refreshDiagnostics();
    });
  }
  bindDriverEvents();

  async function ensureDualSenseModule() {
    if (activeDriver && activeSteamHeuristic) return activeDriver;
    if (!dsModulePromise) {
      dsModulePromise = import('/src/交互系统/DualSense驱动.mjs')
        .then(mod => {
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

  function syncFromPrefs(nextPrefs = loadUiPrefs()) {
    prefs = nextPrefs ? { ...prefs, ...nextPrefs } : loadUiPrefs();

    const aspectSel = byId(ids.aspectSelect);
    if (aspectSel && aspectSel.value !== prefs.aspect) aspectSel.value = prefs.aspect || 'full';

    const bloomToggle = byId(ids.bloomToggle);
    if (bloomToggle) bloomToggle.setAttribute('aria-checked', String(Boolean(prefs.bloomEnabled)));

    const dofSeg = byId(ids.dofSeg);
    if (dofSeg) {
      const activeDof = prefs.dofMode || 'soft';
      dofSeg.querySelectorAll('[data-dof]').forEach(btn => {
        const hit = btn.dataset.dof === activeDof;
        btn.classList.toggle('active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }

    const mmThemeSeg = byId(ids.minimapThemeSeg);
    if (mmThemeSeg) {
      const activeMmTheme = prefs.minimapThemeMode || 'auto';
      mmThemeSeg.querySelectorAll('[data-mm-theme]').forEach(btn => {
        const hit = btn.dataset.mmTheme === activeMmTheme;
        btn.classList.toggle('active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }

    const sizeSeg = byId(ids.sizeSeg);
    if (sizeSeg) {
      const activeSz = prefs.uiSize || 'lg';
      sizeSeg.querySelectorAll('[data-size]').forEach(btn => {
        const hit = btn.dataset.size === activeSz;
        btn.classList.toggle('active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }

    const motionSeg = byId(ids.motionSeg);
    if (motionSeg) {
      const activeMotion = prefs.motionLevel || 'spring';
      motionSeg.querySelectorAll('[data-motion]').forEach(btn => {
        const hit = btn.dataset.motion === activeMotion;
        btn.classList.toggle('active', hit);
        btn.classList.toggle('is-active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }

    const hudGlassSeg = byId(ids.hudGlassSeg);
    if (hudGlassSeg) {
      const activeGlass = prefs.hudGlassMode || 'glass';
      hudGlassSeg.querySelectorAll('[data-glass]').forEach(btn => {
        const hit = btn.dataset.glass === activeGlass;
        btn.classList.toggle('active', hit);
        btn.classList.toggle('is-active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }

    const sfxBtn = byId(ids.sfxToggle);
    if (sfxBtn) sfxBtn.setAttribute('aria-checked', String(Boolean(prefs.sfxEnabled)));

    const volRange = byId(ids.volRange);
    const volTxt = byId(ids.volTxt);
    const volPct = Math.round((prefs.volume ?? 0.35) * 100);
    if (volRange) volRange.value = String(volPct);
    if (volTxt) volTxt.textContent = `${volPct}%`;

    const vehToggle = byId(ids.vehAudioToggle);
    if (vehToggle) vehToggle.setAttribute('aria-checked', String(Boolean(prefs.vehicleAudioEnabled)));

    const vehVolRange = byId(ids.vehVolRange);
    const vehVolTxt = byId(ids.vehVolTxt);
    const vehPct = Math.round((prefs.vehicleAudioVolume ?? 0.45) * 100);
    if (vehVolRange) vehVolRange.value = String(vehPct);
    if (vehVolTxt) vehVolTxt.textContent = `${vehPct}%`;

    const promptSel = byId(ids.inputPromptSelect);
    if (promptSel && promptSel.value !== prefs.inputPromptMode) promptSel.value = prefs.inputPromptMode || 'auto';

    const swapToggle = byId(ids.psSwapToggle);
    if (swapToggle) swapToggle.setAttribute('aria-checked', String(Boolean(prefs.psConfirmSwap)));

    const trigRange = byId(ids.dsTriggerRange);
    const trigTxt = byId(ids.dsTriggerTxt);
    const trigPct = Math.round((prefs.dualsenseTriggerIntensity ?? 0.8) * 100);
    if (trigRange) trigRange.value = String(trigPct);
    if (trigTxt) trigTxt.textContent = `${trigPct}%`;

    const hapRange = byId(ids.dsHapticRange);
    const hapTxt = byId(ids.dsHapticTxt);
    const hapPct = Math.round((prefs.dualsenseHapticIntensity ?? 0.7) * 100);
    if (hapRange) hapRange.value = String(hapPct);
    if (hapTxt) hapTxt.textContent = `${hapPct}%`;

    const gyroToggle = byId(ids.dsGyroToggle);
    if (gyroToggle) gyroToggle.setAttribute('aria-checked', String(Boolean(prefs.dualsenseGyroEnabled)));

    const spkToggle = byId(ids.dsSpeakerToggle);
    if (spkToggle) spkToggle.setAttribute('aria-checked', String(Boolean(prefs.dualsenseSpeakerEnabled)));

    if (isActive()) {
      syncFlips();
      renderPreview(activePreviewKey, { animateAccent: false });
    }
  }

  function applyUpdate(patch, changedKeys, toastInfo = null, { sfxKey = 'toggle', sfxOpts = { resume: true } } = {}) {
    prefs = saveUiPrefs(patch);
    syncFromPrefs(prefs);
    if (sfxKey) playUiSfx(sfxKey, sfxOpts);
    onPrefsApplied?.(changedKeys, prefs);
    if (toastInfo && notify) {
      notify(toastInfo.title, toastInfo.detail || '', toastInfo.tone || 'select');
    }
    return prefs;
  }

  function switchCategory(catKey, { silent = false } = {}) {
    const key = Object.prototype.hasOwnProperty.call(SETTINGS_CAT_META, catKey) ? catKey : 'video';
    activeCat = key;
    containerEl.querySelectorAll(`#${ids.catNav} .set-cat-btn`).forEach(btn => {
      const hit = btn.dataset.cat === key;
      btn.classList.toggle('is-active', hit);
      btn.setAttribute('aria-selected', String(hit));
    });
    containerEl.querySelectorAll('.set-cat-pane').forEach(pane => {
      pane.hidden = pane.dataset.pane !== key;
    });
    const eyebrowEl = byId(ids.paneEyebrow);
    if (eyebrowEl) eyebrowEl.textContent = SETTINGS_CAT_META[key].eyebrow;
    const titleEl = byId(ids.paneTitle);
    if (titleEl) {
      if (silent || isMotionReduced()) {
        titleEl.textContent = SETTINGS_CAT_META[key].title;
      } else {
        scrambleText(titleEl, SETTINGS_CAT_META[key].title, 200);
      }
    }
    if (!silent) playUiSfx('toggle', { resume: true });
    renderPreview(SETTINGS_CAT_META[key].firstPreview, { animateAccent: !silent });
    syncFlips();
    requestAnimationFrame(syncFlips);
  }

  function resetDefaults() {
    prefs = saveUiPrefs({ ...DEFAULT_UI_PREFS });
    sizeCtrl?.setSize?.(DEFAULT_UI_PREFS.uiSize || 'lg', { silent: true, isAuto: false });
    motionCtrl?.setLevel?.(DEFAULT_UI_PREFS.motionLevel || 'spring', { silent: true });
    glassCtrl?.setMode?.(DEFAULT_UI_PREFS.hudGlassMode || 'glass', { silent: true });
    syncFromPrefs(prefs);
    onPrefsApplied?.(Object.keys(DEFAULT_UI_PREFS), prefs);
    renderPreview(activePreviewKey, { animateAccent: true });
    playUiSfx('confirm', { resume: true });
    notify?.(
      '系统与手柄设置已恢复默认',
      `全屏自适应 (540p) · 标准大号 (lg) · ${UI_MOTION_LABELS[DEFAULT_UI_PREFS.motionLevel]} · ${UI_GLASS_LABELS[DEFAULT_UI_PREFS.hudGlassMode]}`,
      'ground',
    );
  }

  if (typeof onBack === 'function') {
    byId(ids.backBtn)?.addEventListener('click', e => {
      e.preventDefault();
      onBack();
    }, { signal });
  }

  byId(ids.resetPrefs)?.addEventListener('click', () => resetDefaults(), { signal });

  byId(ids.catNav)?.addEventListener('click', e => {
    const btn = e.target.closest('.set-cat-btn[data-cat]');
    if (btn) switchCategory(btn.dataset.cat);
  }, { signal });

  containerEl.querySelectorAll('[data-preview]').forEach(el => {
    el.addEventListener('pointerenter', () => renderPreview(el.dataset.preview), { signal });
    el.addEventListener('focusin', () => renderPreview(el.dataset.preview), { signal });
  });

  byId(ids.aspectSelect)?.addEventListener('ui-select-change', e => {
    const nextAspect = ['16:9', '21:9', 'full'].includes(e.detail.value) ? e.detail.value : 'full';
    const aspectLbl = nextAspect === 'full' ? '全屏 540p' : nextAspect;
    applyUpdate(
      { aspect: nextAspect },
      ['aspect'],
      { title: `画幅模式已设为 ${aspectLbl}`, detail: '540p 复古微缩基线即时同步生效', tone: 'select' },
    );
  }, { signal });

  byId(ids.bloomToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { bloomEnabled: next },
      ['bloomEnabled'],
      {
        title: `HDR 辉光已${next ? '开启' : '关闭'}`,
        detail: next ? '爆炸、曳光弹与导弹尾焰启用辉光' : '已切换为直渲输出',
        tone: next ? 'ground' : 'warn',
      },
    );
  }, { signal });

  byId(ids.dofSeg)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-dof]');
    if (!btn) return;
    const modeVal = ['off', 'soft', 'standard'].includes(btn.dataset.dof) ? btn.dataset.dof : 'soft';
    const labels = { off: '关闭', soft: '柔和', standard: '标准' };
    applyUpdate(
      { dofMode: modeVal },
      ['dofMode'],
      {
        title: `远景自然景深已设为：${labels[modeVal]}`,
        detail: modeVal === 'off' ? '已旁路景深后处理，全视角纯锐利输出' : '近中景微缩景深生效，拉高至战略视角自动衰减至 0%',
        tone: modeVal === 'off' ? 'warn' : 'select',
      },
    );
  }, { signal });

  byId(ids.minimapThemeSeg)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-mm-theme]');
    if (!btn) return;
    const mmVal = ['auto', 'military_glow', 'phosphor_radar'].includes(btn.dataset.mmTheme) ? btn.dataset.mmTheme : 'auto';
    const labels = { auto: '双态联动', military_glow: '军图微光', phosphor_radar: '暗绿雷达' };
    const hints = {
      auto: '小窗军图微光 · 按 M 展开大地图自动切换暗 P31 磷光绿雷达',
      military_glow: '小窗与展开大地图均锁定军图微光',
      phosphor_radar: '小窗与展开大地图均锁定暗 P31 磷光绿军用雷达屏',
    };
    applyUpdate(
      { minimapThemeMode: mmVal },
      ['minimapThemeMode'],
      { title: `战术雷达风格已设为：${labels[mmVal]}`, detail: hints[mmVal], tone: 'select' },
    );
  }, { signal });

  byId(ids.sizeSeg)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-size]');
    if (!btn) return;
    const nextSz = ['compact', 'lg', 'xl'].includes(btn.dataset.size) ? btn.dataset.size : 'lg';
    const szLabels = { compact: '紧凑', lg: '标准', xl: '超大' };
    sizeCtrl?.setSize?.(nextSz, { silent: true, isAuto: false });
    applyUpdate(
      { uiSize: nextSz },
      ['uiSize'],
      { title: `界面尺码已设为 ${szLabels[nextSz]}`, detail: `原生 CSS [${nextSz}] 已同步至全站`, tone: 'select' },
    );
  }, { signal });

  byId(ids.motionSeg)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-motion]');
    if (!btn) return;
    const lvl = ['spring', 'esports', 'reduced'].includes(btn.dataset.motion) ? btn.dataset.motion : 'spring';
    motionCtrl?.setLevel?.(lvl, { silent: true });
    applyUpdate(
      { motionLevel: lvl },
      ['motionLevel'],
      {
        title: `界面动效档位已设为 ${UI_MOTION_LABELS[lvl] || lvl}`,
        detail: `Code SSOT V2.3 [data-ui-motion="${lvl}"] 已全站生效`,
        tone: 'select',
      },
    );
  }, { signal });

  byId(ids.hudGlassSeg)?.addEventListener('click', e => {
    const btn = e.target.closest('[data-glass]');
    if (!btn) return;
    const modeVal = ['glass', 'solid'].includes(btn.dataset.glass) ? btn.dataset.glass : 'glass';
    glassCtrl?.setMode?.(modeVal, { silent: true });
    applyUpdate(
      { hudGlassMode: modeVal },
      ['hudGlassMode'],
      {
        title: `HUD 材质已设为 ${UI_GLASS_LABELS[modeVal] || modeVal}`,
        detail: modeVal === 'glass'
          ? '顶栏、卫星钮与底部 HUD 已启用 L1 轻烟炭高斯毛玻璃'
          : '已切换极速实底渲染（零常驻模糊）',
        tone: 'select',
      },
    );
  }, { signal });

  byId(ids.testSfx)?.addEventListener('click', () => {
    const ok = playUiSfx('confirm', { resume: true });
    notify?.(ok ? '确认音效试听' : '音效当前已静音', `音量 ${Math.round((prefs.volume ?? 0.35) * 100)}%`, 'select');
  }, { signal });

  byId(ids.sfxToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { sfxEnabled: next },
      ['sfxEnabled'],
      null,
      { sfxKey: 'toggle', sfxOpts: { enabled: next, resume: true } },
    );
  }, { signal });

  byId(ids.volRange)?.addEventListener('input', e => {
    const v = Math.min(100, Math.max(0, Number(e.target.value || 0))) / 100;
    applyUpdate({ volume: v }, ['volume'], null, { sfxKey: null });
  }, { signal });

  byId(ids.vehAudioToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { vehicleAudioEnabled: next },
      ['vehicleAudioEnabled'],
      {
        title: `载具引擎环境音已${next ? '开启' : '静音'}`,
        detail: next ? '最多 8 声部空间混音 · 拉远自动淡出' : '已静音全场景载具引擎声部',
        tone: next ? 'ground' : 'warn',
      },
    );
  }, { signal });

  byId(ids.vehVolRange)?.addEventListener('input', e => {
    const v = Math.min(100, Math.max(0, Number(e.target.value || 0))) / 100;
    applyUpdate({ vehicleAudioVolume: v }, ['vehicleAudioVolume'], null, { sfxKey: null });
  }, { signal });

  byId(ids.inputPromptSelect)?.addEventListener('ui-select-change', e => {
    const val = ['auto', 'kbm', 'ps5', 'xbox'].includes(e.detail.value) ? e.detail.value : 'auto';
    applyUpdate(
      { inputPromptMode: val },
      ['inputPromptMode'],
      { title: `按键提示模式已设为：${e.detail.label || val}`, detail: '大厅、武器库与 9km 战场已即时同步', tone: 'select' },
    );
  }, { signal });

  byId(ids.psSwapToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { psConfirmSwap: next },
      ['psConfirmSwap'],
      {
        title: next ? '已开启 PS5 确认/取消互换（○ 确认 / × 取消）' : '已恢复默认键位（× 确认 / ○ 取消）',
        detail: 'R2 右下 2×2 物理固定四键保持不变',
        tone: 'select',
      },
    );
  }, { signal });

  byId(ids.dsTriggerRange)?.addEventListener('input', e => {
    const v = Math.min(100, Math.max(0, Number(e.target.value || 0))) / 100;
    applyUpdate({ dualsenseTriggerIntensity: v }, ['dualsenseTriggerIntensity'], null, { sfxKey: null });
  }, { signal });

  byId(ids.dsHapticRange)?.addEventListener('input', e => {
    const v = Math.min(100, Math.max(0, Number(e.target.value || 0))) / 100;
    applyUpdate({ dualsenseHapticIntensity: v }, ['dualsenseHapticIntensity'], null, { sfxKey: null });
  }, { signal });

  byId(ids.dsGyroToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { dualsenseGyroEnabled: next },
      ['dualsenseGyroEnabled'],
      {
        title: `陀螺仪微调辅助已${next ? '开启' : '关闭'}`,
        detail: next ? '仅作用于武器库微视差与空袭瞄准微调' : '已关闭所有陀螺仪微偏输入',
        tone: next ? 'ground' : 'warn',
      },
    );
  }, { signal });

  byId(ids.dsSpeakerToggle)?.addEventListener('click', e => {
    const next = e.currentTarget.getAttribute('aria-checked') !== 'true';
    applyUpdate(
      { dualsenseSpeakerEnabled: next },
      ['dualsenseSpeakerEnabled'],
      { title: '已更新远期扬声器偏好占位', detail: 'Tier 3 音频外放（SCAV-24）当前尚未启用', tone: 'select' },
    );
  }, { signal });

  byId(ids.dsAuth)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    try {
      await drv?.requestConnect?.();
      const st = drv?.getState?.();
      refreshDiagnostics();
      if (st?.connected) {
        playUiSfx('confirm', { resume: true });
        notify?.('DualSense WebHID 授权成功', `传输：${st.transport === 'bluetooth' ? '蓝牙 0x31' : 'USB 0x02'}`, 'ground');
      } else {
        notify?.('未完成 DualSense 授权', st?.lastError || '已取消授权弹窗或未选中设备', 'warn');
      }
    } catch (err) {
      refreshDiagnostics();
      notify?.('未完成 DualSense 授权', String(err?.message || err || ''), 'warn');
    }
  }, { signal });

  byId(ids.dsReconnect)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    const ok = await drv?.tryReconnect?.();
    refreshDiagnostics();
    if (ok) {
      playUiSfx('confirm', { resume: true });
      notify?.('已重连已授权 DualSense 手柄', '', 'ground');
    } else {
      notify?.('未找到已授权在线手柄', '请先插线/配对并点击「授权 DualSense (WebHID)」', 'warn');
    }
  }, { signal });

  byId(ids.dsZero)?.addEventListener('click', async () => {
    const drv = await ensureDualSenseModule();
    if (!drv?.isConnected?.()) {
      notify?.('清零未发送', '当前无 WebHID 连接', 'warn');
      return;
    }
    await drv.clearAllEffects({ immediate: true });
    refreshDiagnostics();
    notify?.('已发送清零复位指令', 'L2/R2 阻力、震动与灯条已归零', 'ground');
  }, { signal });

  window.addEventListener('gamepadconnected', () => {
    if (isActive()) refreshDiagnostics();
  }, { signal });
  window.addEventListener('gamepaddisconnected', () => {
    if (isActive()) refreshDiagnostics();
  }, { signal });
  window.addEventListener('resize', () => {
    if (isActive()) syncFlips();
  }, { signal });
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!isActive()) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
    if (e.key.toLowerCase() === 'r') {
      e.preventDefault();
      e.stopPropagation();
      resetDefaults();
    }
  }, { signal });

  const diagTimer = window.setInterval(() => {
    if (isActive()) refreshDiagnostics();
  }, 600);

  function open({ animate = true } = {}) {
    prefs = loadUiPrefs();
    const ws = byId(ids.workspace);
    if (ws) {
      if (!animate || isMotionReduced()) {
        ws.classList.add('is-settings-ready');
      } else {
        ws.classList.remove('is-settings-ready');
        void ws.offsetWidth;
        requestAnimationFrame(() => ws.classList.add('is-settings-ready'));
      }
    }
    ensureDualSenseModule();
    syncFromPrefs(prefs);
    switchCategory(activeCat, { silent: true });
    refreshDiagnostics();
    requestAnimationFrame(syncFlips);
  }

  function close() {
    byId(ids.workspace)?.classList.remove('is-settings-ready');
    containerEl.querySelectorAll('.ui-select.is-open').forEach(sel => {
      sel.classList.remove('is-open');
      const trig = sel.querySelector('.ui-select-trigger');
      const menu = sel.querySelector('.ui-select-menu');
      trig?.setAttribute('aria-expanded', 'false');
      if (menu) menu.hidden = true;
    });
  }

  syncFromPrefs(prefs);
  if (dualsenseDriver) {
    ensureDualSenseModule();
  }

  return Object.freeze({
    open,
    close,
    syncFromPrefs,
    switchCategory,
    getCategory: () => activeCat,
    refreshDiagnostics,
    getDiagnosticsSnapshot: () => ({ ...lastDiagSnapshot }),
    resetDefaults,
    syncFlips,
    dispose: () => {
      window.clearInterval(diagTimer);
      stopSpotlight?.();
      ac.abort();
      containerEl.innerHTML = '';
    },
  });
}
