import { isGunshipSlug } from '../固定翼炮艇档案.mjs';
import { weaponCommandTip, weaponInputLabel } from './固定翼战术支援指挥.mjs';
import { COMMAND_KEYS } from '../../交互系统/契约与仲裁.mjs';
import { isSpecialUnitSlug } from '/src/程序化地图/特殊战备契约.mjs';
// 底部战术指令格、战略小地图与 PiP 实况渲染（SCAV-119 拆解自 预览入口.html）
import {
  createHudIconSvg,
  createWeaponIconSvg,
  resolveWeaponIconKind,
  buildGamepadGlyphMarkup,
} from '/ui/图标与标绘.mjs';
import {
  syncCmdPagerIndicator,
  runCmdPageTransition,
} from '/ui/交互控件.mjs';
export function registerCmdRadarModule(rt) {
  const {
    airAudio,
    combatSystem,
    fixedWingBase,
    host,
    isAirLabMode,
    minimapDomRefs,
    minimapEngine,
    mmCanvas,
    pipCamCtrl,
    pipCanvas,
    recentlyArrivedUntilMs,
    renderer,
    scene,
    spatialAudio,
    state,
    support,
    syncHordeLabHudVisibility,
    transportAirdrop,
    vfxEngine,
  } = rt;
  const ensureAllFixedWingsAttached = (...args) => rt.fn.ensureAllFixedWingsAttached(...args);
  const getPrimaryActiveUnit = (...args) => rt.fn.getPrimaryActiveUnit(...args);
  const patchDeployCardsQuotaInPlace = (...args) => rt.fn.patchDeployCardsQuotaInPlace(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderCgStrip = (...args) => rt.fn.renderCgStrip(...args);
  const renderDeployRail = (...args) => rt.fn.renderDeployRail(...args);
  const renderInspector = (...args) => rt.fn.renderInspector(...args);
  const renderUnitDetailCard = (...args) => rt.fn.renderUnitDetailCard(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const setPaused = (...args) => rt.fn.setPaused(...args);
  const setUnitDetailOpen = (...args) => rt.fn.setUnitDetailOpen(...args);
  const syncAirLabHeaderBadges = (...args) => rt.fn.syncAirLabHeaderBadges(...args);
  const syncDeployQuotaBadge = (...args) => rt.fn.syncDeployQuotaBadge(...args);
  const syncGamepadHudChrome = (...args) => rt.fn.syncGamepadHudChrome(...args);
  const syncMinimapDockTheme = (...args) => rt.fn.syncMinimapDockTheme(...args);
  const triggerFixedWingEvacuate = (...args) => rt.fn.triggerFixedWingEvacuate(...args);

  function renderCmdPager() {
    const pager = document.getElementById('hud-cmd-pager');
    if (!pager) return;
    const pages = [
      { id: 'attack', label: rt.uav.pageLabel(getPrimaryActiveUnit()), tone: 'select' },
      { id: 'move', label: '机动', tone: 'select' },
    ];
    if (!pages.some(p => p.id === state.cmdPage)) {
      state.cmdPage = 'attack';
    }
    const keysSig = pages.map(p => `${p.id}:${p.tone}:${p.label}`).join('|');
    if (pager.dataset.pagerKeys !== keysSig) {
      pager.dataset.pagerKeys = keysSig;
      pager.replaceChildren();
      for (const p of pages) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        btn.className = 'ui-cmd-pager-tab';
        btn.dataset.cmdPage = p.id;
        btn.dataset.tone = p.tone;
        btn.textContent = p.label;
        btn.addEventListener('click', () => {
          if (state.cmdPage === p.id) return;
          const prevIdx = pages.findIndex(item => item.id === state.cmdPage);
          const nextIdx = pages.findIndex(item => item.id === p.id);
          const dir = nextIdx >= prevIdx ? 'down' : 'up';
          state.cmdPage = p.id;
          renderCmdPager();
          renderCmdGrid({ force: true, animateDir: dir });
          syncAirLabHeaderBadges();
        });
        pager.append(btn);
      }
    }
    const activeIdx = Math.max(0, pages.findIndex(p => p.id === state.cmdPage));
    const activeTone = pages[activeIdx]?.tone || 'select';
    pager.querySelectorAll('.ui-cmd-pager-tab').forEach(btn => {
      const hit = btn.dataset.cmdPage === state.cmdPage;
      btn.classList.toggle('active', hit);
      btn.setAttribute('aria-selected', hit ? 'true' : 'false');
    });
    syncCmdPagerIndicator(pager, {
      activeIndex: activeIdx,
      count: pages.length,
      activeTone,
    });
  }

  const R2_PHYSICAL_CARD_GLYPHS = Object.freeze(['face_north', 'face_east', 'face_west', 'face_south']);
  const R2_PHYSICAL_UTIL_GLYPHS = Object.freeze(['l1', 'r1']);

  function buildSchemeBDeckNodes(cards, utils) {
    const isGpMode = document.body.dataset.inputMode === 'gamepad';
    const r2LayerOn = Boolean(state.r2CmdLayer);
    const showGpGlyphs = isGpMode || r2LayerOn;
    const gpStyle = document.body.dataset.gamepadStyle === 'xbox' ? 'xbox' : 'ps5';
    const wepGrid = document.createElement('div');
    wepGrid.className = isGpMode ? 'ui-cmd-wep-grid is-diamond' : 'ui-cmd-wep-grid';
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      const tone = c.tone || 'neutral';
      const toneCls = tone === 'plane'
        ? 'is-plane-cmd'
        : (tone === 'ground'
          ? 'is-ground-cmd'
          : (tone === 'heli'
            ? 'is-heli-cmd'
            : (tone === 'danger' ? 'is-danger-cmd' : 'is-neutral-cmd')));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = [
        'ui-cmd-wep-card',
        toneCls,
        c.isWeapon ? 'is-weapon-card' : '',
        c.activeMode ? 'is-active-mode' : '',
        c.isLow ? 'is-low' : '',
        c.empty ? 'is-empty' : '',
        c.standbySlot ? 'is-standby-slot' : '',
      ].filter(Boolean).join(' ');
      btn.style.setProperty('--cmd-idx', String(i));
      if (c.standbySlot) btn.disabled = true;
      if (c.key) btn.dataset.cmdKey = c.key;
      btn.dataset.cmdSlotIndex = String(i);
      if (c.uavAction) btn.dataset.uavAction = c.uavAction;
      if (c.weaponId) btn.setAttribute('data-airlab-weapon-id', c.weaponId);
      if (c.isWeapon && c.iconName) btn.setAttribute('data-weapon-icon-kind', c.iconName);
      if (c.debugAction) btn.setAttribute('data-airlab-action', c.debugAction);
      btn.title = c.tip || c.txt || '';

      const well = document.createElement('div');
      well.className = 'ui-cmd-wep-well';
      if (showGpGlyphs && i < R2_PHYSICAL_CARD_GLYPHS.length) {
        const kbdEl = document.createElement('span');
        kbdEl.className = 'c-kbd';
        // 物理固定几何映射 △/○/□/×，严禁随 psConfirmSwap 翻转
        kbdEl.innerHTML = buildGamepadGlyphMarkup(R2_PHYSICAL_CARD_GLYPHS[i], {
          style: gpStyle,
          psConfirmSwap: false,
          size: 13,
        });
        well.append(kbdEl);
      } else if (c.key) {
        const kbdEl = document.createElement('span');
        kbdEl.className = 'c-kbd';
        kbdEl.textContent = c.key;
        well.append(kbdEl);
      }
      const icoEl = document.createElement('span');
      icoEl.className = 'c-ico';
      icoEl.setAttribute('aria-hidden', 'true');
      icoEl.append(c.iconType === 'weapon'
        ? createWeaponIconSvg(c.iconName, { size: 24 })
        : createHudIconSvg(c.iconName || 'focus', { size: 22 }));
      well.append(icoEl);

      const info = document.createElement('div');
      info.className = 'ui-cmd-wep-info';
      const row1 = document.createElement('div');
      row1.className = 'ui-cmd-wep-row1';
      const txtEl = document.createElement('span');
      txtEl.className = 'c-txt';
      txtEl.textContent = c.txt || '';
      row1.append(txtEl);
      if (c.charge !== undefined && c.charge !== null && c.charge !== '') {
        const chgEl = document.createElement('span');
        chgEl.className = [
          'c-charge',
          c.chargeTone === 'muted' ? 'is-muted' : '',
          c.chargeTone === 'on' ? 'is-on' : '',
          c.chargeTone === 'danger' ? 'is-danger' : '',
        ].filter(Boolean).join(' ');
        chgEl.textContent = c.charge;
        row1.append(chgEl);
      }

      const row2 = document.createElement('div');
      row2.className = 'ui-cmd-wep-row2';
      const subEl = document.createElement('span');
      subEl.className = 'c-subtxt';
      subEl.textContent = c.subTxt || '';
      row2.append(subEl);
      if (c.modeTag) {
        const modeEl = document.createElement('span');
        modeEl.className = 'ui-cmd-wep-mode';
        modeEl.textContent = c.modeTag;
        row2.append(modeEl);
      }

      info.append(row1, row2);
      btn.append(well, info);
      if (typeof c.act === 'function' && !c.standbySlot) {
        btn.addEventListener('click', c.act);
      }
      wepGrid.append(btn);
    }

    if (isGpMode) {
      const hub = document.createElement('div');
      hub.className = 'ui-cmd-diamond-hub';
      hub.setAttribute('aria-hidden', 'true');
      const tag = document.createElement('span');
      const trigger = gpStyle === 'xbox' ? 'RT' : 'R2';
      tag.textContent = r2LayerOn ? trigger + ' 激活' : '按住 ' + trigger;
      const pageB = document.createElement('b');
      pageB.textContent = state.cmdPage === 'move' ? '机动页' : rt.uav.pageLabel(getPrimaryActiveUnit()) + '页';
      hub.append(tag, pageB);
      wepGrid.append(hub);
    }

    const utilBar = document.createElement('div');
    utilBar.className = 'ui-cmd-util-bar';
    for (let ui = 0; ui < utils.length; ui += 1) {
      const b = utils[ui];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = [
        'ui-cmd-util-btn',
        b.planeCmd ? 'is-plane-cmd' : '',
        b.activeMode ? 'is-active-mode' : '',
      ].filter(Boolean).join(' ');
      if (b.key) btn.dataset.cmdKey = b.key;
      btn.dataset.utilSlotIndex = String(ui);
      if (b.debugAction) btn.setAttribute('data-airlab-action', b.debugAction);
      btn.title = b.tip || b.txt || '';

      const left = document.createElement('span');
      left.className = 'ui-cmd-util-left';
      const icoEl = document.createElement('span');
      icoEl.className = 'c-ico';
      icoEl.setAttribute('aria-hidden', 'true');
      icoEl.append(createHudIconSvg(b.icon || 'focus', { size: 18 }));
      const txtEl = document.createElement('span');
      txtEl.className = 'c-txt';
      txtEl.textContent = b.txt || '';
      left.append(icoEl, txtEl);

      const kbdEl = document.createElement('span');
      kbdEl.className = 'c-kbd';
      if (showGpGlyphs && ui < R2_PHYSICAL_UTIL_GLYPHS.length) {
        kbdEl.innerHTML = buildGamepadGlyphMarkup(R2_PHYSICAL_UTIL_GLYPHS[ui], {
          style: gpStyle,
          psConfirmSwap: false,
          size: 13,
        });
      } else {
        kbdEl.textContent = b.key || '';
      }

      btn.append(left, kbdEl);
      if (typeof b.act === 'function') {
        btn.addEventListener('click', b.act);
      }
      utilBar.append(btn);
    }
    return [wepGrid, utilBar];
  }

  function renderCmdGrid({ force = false, animateDir = null } = {}) {
    renderCmdPager();
    syncAirLabHeaderBadges();
    const grid = document.getElementById('hud-cmd-grid');
    if (!grid) return;
    const exitLayer = document.getElementById('hud-cmd-exit-layer');
    const selCount = combatSystem.selectedIds.size;
    const u = getPrimaryActiveUnit();
    const scopeLbl = document.getElementById('cmd-scope-lbl');
    if (scopeLbl) scopeLbl.textContent = !u ? 'COMMAND · 待命' : (selCount > 1 ? `COMMAND · ${selCount} 单位` : `COMMAND · ${u.shortName}`);

    const iState = rt.v.interaction?.getState?.();
    const followOn = Boolean(iState?.followModeActive || iState?.followUnitId);
    const targetingOn = iState?.mode === 'targeting';
    const activeAirSpec = rt.v.interaction?.getActiveAirStrikeSpec?.() || null;
    const wheelOn = Boolean(iState?.wheelOpen);
    const isFixedWing = Boolean(u && u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase);

    let cards = [];
    let utils = [];

    if (!u) {
      const trLock = rt.fn.isTransportLocked?.() ? rt.fn.getTransportLockState?.() : null;
      if (isAirLabMode) {
        cards = [
          {
            key: 'T',
            iconType: 'hud',
            iconName: 'airstrike',
            txt: '重新进场',
            charge: '待命',
            chargeTone: 'on',
            subTxt: '呼回战机入场盘旋',
            modeTag: '呼回',
            tone: 'plane',
            activeMode: true,
            tip: '呼回已撤离固定翼重新飞入战区盘旋',
            act: () => {
              const res = rt.v.airLabController?.executeAction?.('approach');
              if (res?.ok) pushHudToast('战机重新进场', '正飞往跑道战区切入盘旋', 'var(--ui-ch-plane)');
              syncCombatHud();
            },
          },
          {
            key: 'G',
            iconType: 'hud',
            iconName: 'reset',
            txt: '重置靶区',
            charge: '',
            subTxt: '满弹并刷新跑道标靶',
            modeTag: '复原',
            tone: 'neutral',
            tip: '复原战机满弹并刷新跑道标靶与弹坑',
            act: () => {
              rt.v.airLabController?.executeAction?.('reset');
              pushHudToast('战区已重置', '战机已重置并重新进场', 'var(--ui-ch-plane)');
              syncCombatHud();
            },
          },
          {
            key: '',
            iconType: 'hud',
            iconName: 'airstrike',
            txt: '无在场武器',
            subTxt: '请先呼回战机入场',
            modeTag: '空置',
            tone: 'neutral',
            standbySlot: true,
          },
          {
            key: '',
            iconType: 'hud',
            iconName: 'lock',
            txt: '战术待命',
            subTxt: '等待战机切入盘旋',
            modeTag: '待命',
            tone: 'neutral',
            standbySlot: true,
          },
        ];
      } else {
        cards = [
          {
            key: 'B',
            iconType: 'hud',
            iconName: 'layers',
            txt: '增援面板',
            charge: state.deployOpen ? '已展开' : '待命',
            chargeTone: state.deployOpen ? 'on' : 'muted',
            subTxt: '呼出 129 车部署抽屉',
            modeTag: '抽屉',
            tone: 'neutral',
            activeMode: Boolean(state.deployOpen),
            tip: 'B：打开左上 129 车增援面板呼叫新单位',
            act: () => setDeployDrawerOpen(!state.deployOpen),
          },
          {
            key: COMMAND_KEYS.replace,
            iconType: 'hud',
            iconName: 'reset',
            txt: '替换编队',
            charge: '',
            subTxt: '恢复默认编队',
            modeTag: '替换',
            tone: 'neutral',
            tip: '移除当前单位并恢复默认编队，取消在途增援',
            act: () => rt.fn.requestRosterReset(),
          },
          {
            key: trLock ? 'G' : '',
            iconType: 'hud',
            iconName: trLock ? 'focus' : 'shield',
            txt: trLock ? `${trLock.label || '运输机'}` : '无选中载具',
            subTxt: trLock ? (trLock.mode === 'delivery' ? '投送跟随 · 着陆自动移交' : '空中跟随 · 出界自动解除') : '点击卡片或框选单位',
            modeTag: trLock ? '跟随' : '空置',
            tone: trLock ? (trLock.aircraftClass === 'fixed_wing' ? 'plane' : 'heli') : 'neutral',
            activeMode: Boolean(trLock),
            standbySlot: !trLock,
            act: trLock ? () => rt.fn.unlockTransportFollow?.({ toastTitle: '已解除运输机镜头锁定' }) : undefined,
          },
          {
            key: '',
            iconType: 'hud',
            iconName: 'lock',
            txt: '编组快捷调用',
            subTxt: `${COMMAND_KEYS.recall}+1–${COMMAND_KEYS.groups} 选中编组`,
            modeTag: '待命',
            tone: 'neutral',
            standbySlot: true,
          },
        ];
      }
      utils = [
        ...(trLock
          ? [
              {
                key: 'G',
                icon: 'focus',
                txt: '解除跟随',
                activeMode: true,
                tip: 'G：退出当前运输机镜头锁定',
                act: () => rt.fn.unlockTransportFollow?.({ toastTitle: '已解除运输机镜头锁定' }),
              },
              {
                key: 'F',
                icon: 'focus',
                txt: '居中追踪',
                tip: 'F：重置跟随偏移，运输机回到屏中',
                act: () => rt.v.interaction?.cameraCtrl?.resetFollowOffset?.(),
              },
            ]
          : []),
        {
          key: 'R',
          icon: 'focus',
          txt: '视野复位',
          tip: isAirLabMode ? 'R：回到核心跑道战区视野' : 'R：复位主跑道视野基准',
          act: () => {
            rt.v.interaction?.cameraCtrl?.flyTo?.(isAirLabMode ? -10 : 0, isAirLabMode ? 36 : 85, isAirLabMode ? 280 : 135, 0);
            pushHudToast(isAirLabMode ? '视野已复位至跑道靶区' : '视野已复位至跑道核心战区');
          },
        },
        {
          key: 'ESC',
          icon: 'pause',
          txt: '暂停菜单',
          activeMode: Boolean(state.paused),
          tip: 'ESC：打开或关闭战局暂停与设置菜单',
          act: () => setPaused(!state.paused),
        },
      ];
    } else if (isFixedWing && state.cmdPage !== 'move') {
      const fwTel = fixedWingBase.getUnitTelemetry(u);
      const groundWeapons = fixedWingBase.getWeaponsTelemetry(u).filter(w => w.canTargetGround && w.maxAmmo > 0).slice(0, 4);
      cards = groundWeapons.map((w, idx) => {
        const wepIconKind = resolveWeaponIconKind(w.kind);
        const isArming = Boolean(targetingOn && activeAirSpec?.id === w.id);
        const modeTag = w.tactical && w.plannedCount ? `已排 ${w.plannedCount}` : weaponInputLabel(w);
        const hotkey = w.hotkey || String(idx + 1);
        const maxAmmo = Number(w.maxAmmo) || 1;
        const isLow = w.ammo > 0 && w.ammo <= Math.max(1, Math.ceil(maxAmmo * 0.25));
        return {
          key: w.inputMode?.startsWith('side_') && !isAirLabMode ? '' : hotkey,
          iconType: 'weapon',
          iconName: wepIconKind,
          isWeapon: true,
          txt: w.modelLabel || w.name,
          subTxt: w.categoryLabel || '',
          modeTag,
          charge: `${w.ammo}`,
          weaponId: w.id,
          tone: 'plane',
          activeMode: isArming,
          isLow,
          empty: w.ammo <= 0,
          tip: weaponCommandTip(w),
          plannedCount: w.plannedCount,
          act: () => {
            if (isArming) {
              rt.v.interaction?.exitToPlay?.();
              return;
            }
            if (w.ammo <= 0) {
              pushHudToast('武器已耗尽', '请选择其他武器或返航整备', 'var(--ui-state-warn)');
              return false;
            }
            if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
            airAudio?.preloadFixedWingAudio?.(u.slug);
            return Boolean(rt.v.interaction?.enterAirStrikeTargeting?.(w));
          },
        };
      });
      cards.push(...rt.uav.cards(u, fwTel, targetingOn ? activeAirSpec : null));
      if (isGunshipSlug(u.slug)) cards.push(
        { key:'O', iconType:'hud', iconName:'focus', txt:'光电火控', subTxt:'左舷瞄准', modeTag:'视角', tone:'plane',
          tip:'O 进入光电火控，滚轮变焦，N 切换热像，Esc 返回', act:() => rt.gunship.open() },
      );
      const isLowAlt = fwTel?.altitudeMode === 'low';
      utils = [
        {
          key: 'C',
          icon: 'flare',
          txt: '热诱弹',
          planeCmd: true,
          debugAction: 'flare',
          tip: 'C：立即连续抛洒 6 发红外热诱弹并拉起规避',
          act: () => {
            if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
            airAudio?.preloadFixedWingAudio?.(u.slug);
            fixedWingBase.triggerCommand(u, 'flare', null, {
              simNowSec: rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec,
              terrainSupport: support,
              audioBridge: airAudio,
              vfxEngine,
            });
            rt.v.interaction?.emitHapticEvent?.({ type: 'air_flare', unitId: u.id });
            pushHudToast(`${u.shortName} 抛洒红外热诱弹`, '6 发连抛干扰防空锁定', 'var(--ui-ch-plane)');
            syncCombatHud();
          },
        },
      ];
      if (isGunshipSlug(u.slug)) utils.push({
        key: '', icon: 'stop', txt: '停火', planeCmd: true,
        tip: '停火并清除未发射命令，保留转场航线', act: () => rt.gunship.stop(),
      });
      else utils.push({
        key: 'V',
        icon: 'altitude',
        txt: isLowAlt ? `低空 ${fwTel?.gameStats?.lowAltitudeM || 135}m` : `高空 ${fwTel?.gameStats?.highAltitudeM || 215}m`,
        planeCmd: true,
        activeMode: isLowAlt,
        tip: 'V：切换固定翼低空突防 / 高空巡航飞行高度档位',
        act: () => {
          rt.fn.toggleFixedWingAltitude(u);
        },
      });
      if (rt.uav.isUav(u)) {
        const mode = isLowAlt ? '低空精察' : '高空广域';
        utils[1].txt = mode;
        utils[1].tip = 'V 切换广域搜索与低空掩体识别';
        utils[0] = { key: 'T', icon: 'evacuate', txt: fwTel.bingoLockedRtb ? '低油返航' : fwTel.flightState === 'rtb' ? '取消返航' : '返航',
          planeCmd: true, tip: 'T 返航，低油强制返航时不可取消', act: () => triggerFixedWingEvacuate(u) };
      }
    } else if (isFixedWing && state.cmdPage === 'move') {
      const fwTel = fixedWingBase.getUnitTelemetry(u);
      const sprintSpec = {
        id: 'fw_direct_sprint',
        name: '最高速度直飞',
        shortLabel: '高速直飞',
        actionCmd: 'sprint',
        inputMode: 'point_target',
        minRangeM: 0,
        maxRangeM: 9000,
        splashInnerM: 0,
        splashOuterM: fwTel?.orbitRadius || 150,
        ammo: 1,
        maxAmmo: 1,
      };
      const sprintArming = Boolean(targetingOn && activeAirSpec?.id === 'fw_direct_sprint');
      const sprinting = fwTel?.flightState === 'sprint' && !fwTel.reconSweep;
      const isSprintActive = sprintArming || sprinting;
      const isRtb = fwTel?.flightState === 'rtb';
      const isEvac = fwTel?.flightState === 'evacuated';
      cards = [
        {
          key: 'M',
          iconType: 'hud',
          iconName: 'sprint',
          txt: sprinting ? '直飞中' : '高速直飞',
          charge: sprintArming ? '选点' : (sprinting ? '极速' : '待命'),
          chargeTone: isSprintActive ? 'on' : 'muted',
          subTxt: '极速突防切入',
          modeTag: '点选',
          tone: 'plane',
          activeMode: isSprintActive,
          tip: '点击后左键点选目的地：以最高速度直线飞抵切点，抵达后自动平滑降速进入盘旋',
          act: () => {
            if (sprintArming) {
              rt.v.interaction?.exitToPlay?.();
              return;
            }
            rt.v.interaction?.enterAirStrikeTargeting?.(sprintSpec);
            pushHudToast('高速直飞选点模式', '左键点选目的地：最高极速直飞，抵达后自动降速进入盘旋', 'var(--ui-ch-plane)');
          },
        },
        {
          key: 'X',
          iconType: 'hud',
          iconName: 'stop',
          txt: '停航待命',
          charge: '',
          subTxt: '清空航路与打击',
          modeTag: '中止',
          tone: 'neutral',
          tip: 'X：中止当前航路/攻击任务并清空队列',
          act: () => rt.v.interaction?.cancelSelectedUnits?.(),
        },
        {
          key: 'R',
          iconType: 'hud',
          iconName: 'reset',
          txt: '视野复位',
          charge: '',
          subTxt: isAirLabMode ? '回归跑道靶区' : '回归跑道核心视野',
          modeTag: '复位',
          tone: 'neutral',
          tip: 'R：复位主跑道视野基准并解除跟随',
          act: () => {
            rt.v.interaction?.cameraCtrl?.flyTo?.(isAirLabMode ? -10 : 0, isAirLabMode ? 36 : 85, isAirLabMode ? 280 : 135, 0);
            pushHudToast(isAirLabMode ? '视野已复位至跑道靶区' : '视野已复位至跑道核心战区');
          },
        },
        {
          key: 'T',
          iconType: 'hud',
          iconName: 'evacuate',
          txt: fwTel?.bingoLockedRtb ? '低油返航' : isRtb ? '取消撤离' : (isEvac ? '重新进场' : '撤离战区'),
          charge: isRtb ? '撤离中' : (isEvac ? '已离场' : '返航'),
          chargeTone: 'danger',
          subTxt: fwTel?.bingoLockedRtb ? '不可召回' : isRtb ? '召回至空域盘旋' : '抛焰爬升离场',
          modeTag: '返航',
          tone: 'danger',
          activeMode: isRtb || isEvac,
          tip: fwTel?.bingoLockedRtb ? '低油强制返航，不可取消' : isRtb
            ? 'T：取消撤离并召回至当前空域盘旋'
            : 'T：抛洒热诱弹并全速爬升直飞战场边界撤离（常规实战离场返还配额）',
          act: () => triggerFixedWingEvacuate(u),
        },
      ];
      utils = [
        {
          key: 'F',
          icon: 'focus',
          txt: '聚焦视野',
          tip: 'F：视角居中聚焦选中载具（跟随中归零偏移）',
          act: () => rt.v.interaction?.focusSelection?.(),
        },
        {
          key: 'G',
          icon: 'follow',
          txt: followOn ? '跟随中' : '持续跟随',
          activeMode: followOn,
          tip: 'G：开关持续跟随（平移旋转不退出）',
          act: () => rt.v.interaction?.toggleFollow?.(),
        },
      ];
    } else {
      const unitTone = u.role === 'heli' ? 'heli' : 'ground';
      const isGroundAtk = Boolean(targetingOn && !activeAirSpec);
      const isGuard = Boolean(u?.groundGuard);
      const attackCard = {
        key: 'K',
        iconType: 'hud',
        iconName: 'attack',
        txt: '强制攻地',
        charge: isGroundAtk ? '瞄准中' : '就绪',
        chargeTone: isGroundAtk ? 'on' : 'muted',
        subTxt: '指定落点火力压制',
        modeTag: '点选',
        tone: unitTone,
        activeMode: isGroundAtk,
        tip: 'K：进入强制攻地瞄准模式，左键指定落点',
        act: () => rt.v.interaction?.enterTargetingMode?.(),
      };
      const guardCard = {
        key: 'Z',
        iconType: 'hud',
        iconName: 'shield',
        txt: isGuard ? '警戒中' : '警戒守备',
        charge: isGuard ? '已开' : '关闭',
        chargeTone: isGuard ? 'on' : 'muted',
        subTxt: '展开主武器射程圈',
        modeTag: '开关',
        tone: unitTone,
        activeMode: isGuard,
        tip: 'Z：开关地面警戒态并显示主武器射程圈',
        act: () => {
          if (!u) return;
          u.groundGuard = !u.groundGuard;
          syncCombatHud();
        },
      };
      const stopCard = {
        key: 'X',
        iconType: 'hud',
        iconName: 'stop',
        txt: '停航待命',
        charge: '',
        subTxt: '清空航路队列',
        modeTag: '中止',
        tone: 'neutral',
        tip: 'X：中止当前航路并清空队列',
        act: () => rt.v.interaction?.cancelSelectedUnits?.(),
      };
      const wheelCard = {
        key: 'SPC',
        iconType: 'hud',
        iconName: 'wheel',
        txt: '指令轮盘',
        charge: wheelOn ? '已开' : '',
        chargeTone: wheelOn ? 'on' : '',
        subTxt: '8 槽快捷指令',
        modeTag: '展开',
        tone: 'neutral',
        activeMode: wheelOn,
        tip: 'Space：呼出 8 槽战术指令轮盘',
        act: () => rt.v.interaction?.openWheel?.(null, { mode: 'tap_click' }),
      };
      const resetViewCard = {
        key: 'R',
        iconType: 'hud',
        iconName: 'reset',
        txt: '视野复位',
        charge: '',
        subTxt: '回归跑道核心视野',
        modeTag: '复位',
        tone: 'neutral',
        tip: 'R：复位主跑道视野基准并解除跟随',
        act: () => {
          rt.v.interaction?.cameraCtrl?.flyTo?.(isAirLabMode ? -10 : 0, isAirLabMode ? 36 : 85, isAirLabMode ? 280 : 135, 0);
          pushHudToast('视野已复位至跑道核心战区');
        },
      };
      const isSpecialBot = isSpecialUnitSlug(u);
      if (isSpecialBot && state.cmdPage !== 'move') {
        const skills = rt.fn.getSpecialSkillTelemetry?.(u) || [];
        const skillCards = skills.slice(0, 3).map((sk, idx) => {
          const isArming = Boolean(targetingOn && activeAirSpec?.id === sk.id);
          const cdSec = Math.ceil(sk.cooldownRemainingSec || 0);
          return {
            key: sk.hotkey || String(idx + 1),
            iconType: 'hud',
            iconName: sk.actionCmd === 'zy04_burst' ? 'attack' : (sk.actionCmd === 'zy04_firewall' ? 'shield' : 'sprint'),
            txt: sk.shortLabel || sk.name,
            charge: isArming ? '瞄准中' : (sk.active ? '释放中' : (cdSec > 0 ? `${cdSec}s` : '就绪')),
            chargeTone: isArming || sk.active ? 'on' : (cdSec > 0 ? 'danger' : 'muted'),
            subTxt: sk.categoryLabel || '特种燃烧技能',
            modeTag: sk.inputMode === 'drag_line' ? '拖线' : '点选',
            tone: 'ground',
            activeMode: isArming || sk.active,
            disabled: cdSec > 0 && !isArming,
            tip: `${sk.hotkey || idx + 1}：${sk.name}（${sk.inputMode === 'drag_line' ? '左键拖拽划定火线' : '左键点选落点'}，射程 ${sk.minRangeM}–${sk.maxRangeM}m，冷却 ${sk.cooldownSec}s）`,
            act: () => {
              if (isArming) {
                rt.v.interaction?.exitToPlay?.();
                return;
              }
              if (cdSec > 0) {
                pushHudToast(`${sk.shortLabel} 冷却中`, `剩余 ${cdSec} 秒`, 'var(--ui-state-warn)');
                return;
              }
              if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
              rt.v.interaction?.enterAirStrikeTargeting?.(sk);
            },
          };
        });
        cards = [...skillCards, attackCard];
      } else {
        cards = state.cmdPage === 'move'
          ? [stopCard, guardCard, wheelCard, resetViewCard]
          : [attackCard, guardCard, stopCard, wheelCard];
      }
      utils = [
        {
          key: 'F',
          icon: 'focus',
          txt: '聚焦视野',
          tip: 'F：视角居中聚焦选中载具',
          act: () => rt.v.interaction?.focusSelection?.(),
        },
        {
          key: 'G',
          icon: 'follow',
          txt: followOn ? '跟随中' : '持续跟随',
          activeMode: followOn,
          tip: 'G：开关持续跟随',
          act: () => rt.v.interaction?.toggleFollow?.(),
        },
      ];
    }

    rt.v.lastRenderedCmdCards = cards;
    rt.v.lastRenderedCmdUtils = utils;
    const cmdPagedShell = document.getElementById('hud-cmd-paged');
    cmdPagedShell?.classList.toggle('is-r2-layer-active', Boolean(state.r2CmdLayer));

    const partSig = [
      'scheme1',
      state.cmdPage,
      state.r2CmdLayer ? 'r2' : 'std',
      document.body.dataset.inputMode || 'kbm',
      document.body.dataset.gamepadStyle || 'ps5',
      u ? u.id : (isAirLabMode ? 'empty-airlab' : 'empty-play'),
      cards.map(c => `${c.key || ''}:${c.iconName || ''}:${c.txt || ''}:${c.subTxt || ''}:${c.modeTag || ''}:${c.charge || ''}:${c.plannedCount || 0}:${c.chargeTone || ''}:${c.tone || ''}:${c.activeMode ? 1 : 0}:${c.isLow ? 1 : 0}:${c.empty ? 1 : 0}:${c.standbySlot ? 1 : 0}`).join('|'),
      utils.map(b => `${b.key || ''}:${b.icon || ''}:${b.txt || ''}:${b.activeMode ? 1 : 0}:${b.planeCmd ? 1 : 0}`).join('|'),
    ].join('||');
    if (!force && !animateDir && grid.dataset.cmdSig === partSig) return;
    grid.dataset.cmdSig = partSig;
    grid.classList.remove('is-debug-grid');
    grid.classList.add('is-partitioned');

    const applyDom = () => {
      grid.replaceChildren(...buildSchemeBDeckNodes(cards, utils));
    };
    if (animateDir) {
      runCmdPageTransition(grid, {
        direction: animateDir,
        exitLayerEl: exitLayer,
        renderContent: applyDom,
      });
    } else {
      applyDom();
    }
  }

  function drawMinimap(nowMs = performance.now()) {
    if (!mmCanvas || state.hudHidden || rt.gunship?.viewing) return;
    minimapEngine.renderFrame({
      canvas: mmCanvas,
      state,
      combatSystem,
      host,
      nowMs,
      domRefs: minimapDomRefs,
      extraAirEntities: transportAirdrop.getMinimapEntities(),
    });
  }

  const ICON_MM_EXPAND = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2.5 5.5V2.5h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/></svg>';
  const ICON_MM_COLLAPSE = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5.5 2.5v3h-3M13.5 5.5h-3v-3M10.5 13.5v-3h3M2.5 10.5h3v3"/></svg>';

  function syncRadarToolbarButtons() {
    const mmState = minimapEngine.getState();
    const zoomBtn = document.getElementById('btn-mm-zoom');
    const rM = Number(mmState.targetRangeM) || 9000;
    const isFull = mmState.zoomMode === '9km' || rM >= 8920;
    if (zoomBtn) {
      zoomBtn.textContent = isFull
        ? '9K'
        : mmState.zoomMode === '3km'
          ? '3K'
          : `${(rM / 1000).toFixed(1)}K`;
      zoomBtn.classList.toggle('is-on', !isFull);
    }
    const inBtn = document.getElementById('btn-mm-zoom-in');
    const outBtn = document.getElementById('btn-mm-zoom-out');
    if (inBtn) inBtn.disabled = rM <= 1050;
    if (outBtn) outBtn.disabled = isFull;
    const expBtn = document.getElementById('btn-mm-expand');
    if (expBtn) {
      expBtn.classList.toggle('is-on', Boolean(state.minimapExpanded));
      expBtn.setAttribute('aria-pressed', state.minimapExpanded ? 'true' : 'false');
      expBtn.innerHTML = state.minimapExpanded ? ICON_MM_COLLAPSE : ICON_MM_EXPAND;
    }
    document.getElementById('btn-mm-routes')?.classList.toggle('is-on', Boolean(mmState.layers.routes));
    document.getElementById('btn-mm-grid')?.classList.toggle('is-on', Boolean(mmState.layers.grid));
  }

  function setMinimapExpanded(flag) {
    const next = Boolean(flag);
    const wing = document.getElementById('hud-radar-wing');
    const dock = document.getElementById('hud-radar-dock');
    if (!wing || !dock) return;
    if (next === state.minimapExpanded) return;

    if (next) {
      if (state.unitDetailOpen) setUnitDetailOpen(false);
      if (state.deployOpen) setDeployDrawerOpen(false);
      const maxExp = Math.max(256, Math.min(468, (host.clientHeight || 720) - 244, (host.clientWidth || 1280) - 460));
      host.style.setProperty('--scv-mm-expanded-size', `${Math.round(maxExp)}px`);
      const rect = dock.getBoundingClientRect();
      if (rect.width > 80 && rect.height > 80) {
        wing.style.width = `${Math.round(rect.width)}px`;
        wing.style.height = `${Math.round(rect.height)}px`;
      }
      state.minimapExpanded = true;
      dock.classList.add('is-expanded-map');
    } else {
      state.minimapExpanded = false;
      dock.classList.remove('is-expanded-map');
      wing.style.width = '';
      wing.style.height = '';
    }
    minimapEngine.setExpanded(state.minimapExpanded);
    syncMinimapDockTheme();
    syncRadarToolbarButtons();
    requestAnimationFrame(() => drawMinimap());
  }

  const specialPipProxy = { id: '', role: 'ground', node: null, boundingRadius: 3.6, flightAttitude: null };

  function renderPipWindow(nowMs = performance.now(), { force = false, warmupUnit = null } = {}) {
    if (!pipCanvas || state.hudHidden || state.paused) return false;
    if (!warmupUnit && rt.gunship?.renderPip(nowMs, force)) return true;
    // SCAV-15：后台全精度升级期间暂停非强制 Live PiP 的 gl.readPixels 同步回读，保留首帧已绘画面避免阻塞 GPU 管线编译上传
    if (state.upgradeInProgress && !force) return false;
    // 方案 II：手柄模式进入精准瞄准 / 地图落点 / 部署抽屉时自动冻结实况窗 0 FPS，退出后立即恢复
    if (!force && document.body.dataset.inputMode === 'gamepad') {
      const curMode = rt.v.interaction?.getState?.()?.mode || 'play';
      if (curMode === 'targeting' || curMode === 'deploy' || state.deployOpen) return false;
    }
    const primary = warmupUnit ?? getPrimaryActiveUnit();
    if (!primary) {
      pipCamCtrl.invalidateRead();
      if (!rt.v.pipStandbyRendered || force) {
        const ctx2d = pipCanvas.getContext('2d');
        if (ctx2d) {
          ctx2d.fillStyle = '#101520';
          ctx2d.fillRect(0, 0, pipCanvas.width, pipCanvas.height);
          ctx2d.strokeStyle = 'rgba(148, 179, 214, 0.14)';
          ctx2d.lineWidth = 1;
          ctx2d.strokeRect(7.5, 7.5, pipCanvas.width - 15, pipCanvas.height - 15);
          ctx2d.fillStyle = 'rgba(208, 218, 232, 0.56)';
          ctx2d.font = '700 11px "Cascadia Mono","Consolas",monospace';
          ctx2d.textAlign = 'center';
          ctx2d.textBaseline = 'middle';
          ctx2d.fillText('NO ACTIVE UNIT', pipCanvas.width * 0.5, pipCanvas.height * 0.5 - 8);
          ctx2d.font = '500 10px sans-serif';
          ctx2d.fillStyle = 'rgba(148, 179, 214, 0.45)';
          ctx2d.fillText(isAirLabMode ? '战机已撤离战区' : '空域待命', pipCanvas.width * 0.5, pipCanvas.height * 0.5 + 10);
        }
        rt.v.pipStandbyRendered = true;
      }
      return false;
    }
    rt.v.pipStandbyRendered = false;
    // 渲染 Live PiP 前强制解除场景深度绑定，确保零跨相机深度污染
    vfxEngine?.setSceneDepth?.(null);
    // 特殊战备真实 3D 模型由 specialUnitPool 持有（通用 hero.node 故意隐藏），PiP 代理直连其 rootNode
    let pipUnit = primary;
    if (primary.specialPoolId) {
      const spVis = rt.specialUnitPool?.getVisual?.(primary.specialPoolId);
      if (spVis?.rootNode?.visible) {
        specialPipProxy.id = primary.id;
        specialPipProxy.role = primary.role || 'ground';
        specialPipProxy.node = spVis.rootNode;
        specialPipProxy.boundingRadius = 3.6;
        pipUnit = specialPipProxy;
      }
    }
    // 采用纯载具隔离模式：不加入地形/植被/建筑环境，直接复用主场景中该载具模型与实时姿态
    return pipCamCtrl.renderBeforeMainFrame({
      renderer,
      scene,
      pipCanvas,
      unit: pipUnit,
      state,
      nowMs,
      force,
    });
  }

  function syncCombatHud() {
    renderDeployRail();
    renderCardDeck();
    renderCgStrip();
    renderInspector();
    renderCmdGrid();
    if (state.unitDetailOpen) renderUnitDetailCard();
    syncAirLabHeaderBadges();
    syncRadarToolbarButtons();
    drawMinimap();
    syncDeployQuotaBadge();
    const followBtn = document.getElementById('btn-mm-follow');
    const followLbl = document.getElementById('mm-follow-lbl');
    const iState = rt.v.interaction?.getState?.();
    const followActive = Boolean(iState?.followModeActive || iState?.followUnitId);
    if (followBtn) {
      followBtn.classList.toggle('is-active', followActive);
      followBtn.classList.toggle('is-follow-active', followActive);
      followBtn.classList.toggle('is-on', followActive);
      followBtn.setAttribute('aria-pressed', followActive ? 'true' : 'false');
    }
    if (followLbl) {
      followLbl.textContent = followActive ? '跟随中' : '跟随';
    }
    syncGamepadHudChrome();
  }

  rt.fn.drawMinimap = drawMinimap;
  rt.fn.renderCmdGrid = renderCmdGrid;
  rt.fn.renderCmdPager = renderCmdPager;
  rt.fn.renderPipWindow = renderPipWindow;
  rt.fn.setMinimapExpanded = setMinimapExpanded;
  rt.fn.syncCombatHud = syncCombatHud;
  rt.fn.syncRadarToolbarButtons = syncRadarToolbarButtons;

  return {
    mount() {

      combatSystem.onRosterChanged = ({ action, unit, unitId, removedId, removedName, ids, wasSoleSelected } = {}) => { // [SCAV-4 combat mount]
        const aliveIds = new Set(combatSystem.heroUnits.map(u => u.id));
        const audioAliveIds = new Set(aliveIds);
        for (const air of (transportAirdrop.getAudioEntities?.() || [])) {
          if (air?.id) audioAliveIds.add(air.id);
        }
        if (removedId && fixedWingBase.units.has(removedId)) {
          fixedWingBase.detachUnit(removedId, { audioBridge: airAudio, vfxEngine });
        }
        for (const fwId of [...fixedWingBase.units.keys()]) {
          if (!aliveIds.has(fwId)) {
            fixedWingBase.detachUnit(fwId, { audioBridge: airAudio, vfxEngine });
          }
        }
        ensureAllFixedWingsAttached();
        if (rt.v.interaction) {
          const followId = rt.v.interaction.cameraCtrl?.getFollowUnitId?.(); // [SCAV-4 combat mount]
          if (followId && !aliveIds.has(followId) && !rt.fn.isExternalFollowTarget?.(followId)) {
            rt.v.interaction.cameraCtrl.stopFollowing({ notify: true }); // [SCAV-4 combat mount]
          }
          const iSt = rt.v.interaction.getState?.(); // [SCAV-4 combat mount]
          if (action === 'destroyed' && (iSt?.mode === 'targeting' || iSt?.wheelOpen) && (wasSoleSelected || !ids?.length)) rt.v.interaction.exitToPlay?.(); // [SCAV-4 combat mount]
          if (action === 'deploy' && unit) {
            const curFilter = rt.v.interaction.getState().channelFilter;
            if (curFilter !== 'all' && curFilter !== unit.channel && !(curFilter === 'air' && unit.role !== 'ground')) {
              rt.v.interaction.setChannelFilter('all');
            }
          }
          const fallbackIds = (action === 'deploy' && unit?.deployInbound?.locked) ? [] : (unitId ? [unitId] : []);
          rt.v.interaction.setSelection(ids && ids.length ? ids : fallbackIds, { silent: true });
        }
        if (action === 'deploy_arrived' && unit) {
          recentlyArrivedUntilMs.set(unit.id, performance.now() + 480);
          const handedOff = Boolean(rt.fn.onUnitArrived?.(unit));
          if (!handedOff) {
            pushHudToast(
              `${unit.shortName || unit.name} 已空投着陆`,
              '载具解锁参战 · 可框选或点选下达机动/攻击指令',
              `var(--ui-ch-${unit.channel || 'ground'})`,
            );
          }
        }
        if (action === 'destroyed') pushHudToast(`${removedName || '单位'} 已损毁`, '载具被尸群摧毁，残骸限时后自动清理', 'var(--ui-state-danger)'); // [SCAV-4 combat mount]
        if (spatialAudio) {
          for (const engId of [...spatialAudio.engines.keys()]) {
            if (!audioAliveIds.has(engId)) {
              spatialAudio._releaseEngine(engId);
            }
          }
          spatialAudio.nextScheduleMs = 0;
        }
        syncCombatHud();
        syncHordeLabHudVisibility();
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
        rt.v.interaction?.renderOverlay?.();
      };
    },
  };
}
