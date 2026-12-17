/**
 * Protect the Empire - UI Rendering, Setup Modal, Battle Animator & Season Modals (v3)
 * 순수 프레젠테이션 계층 (게임 상태 변경은 항상 PTE.Engine을 통해서만 수행)
 */
(function (global) {
  'use strict';

  const PTE = (global.PTE = global.PTE || {});

  const uiState = {
    activeTab: 'map',
    selectedCastleId: 'small_0',
    forgeSubTab: 'craft',
    forgeMineral: 'copper',
    forgeUnit: 'infantry',
    forgeSlot: 'weapon',
    refineTarget: { source: 'equipped', unitId: 'infantry', slotId: 'weapon', itemId: null },
    expeditionSupplyMineral: null,
    expeditionSupplyTier: 0,
    siegeCraftMineral: null,
    useCatapultNextAttack: false,
    researchCategory: 'resource',
    draftRatio: null,
    selectedTitleBuffId: null,
    defenseDrafts: {},
    defensePlan: null,
    focusedDefenseCastleId: null,
    pendingSalvageMode: null,
    mapZoom: null,
    authMode: 'login',
    selectedSetupCapitalId: 'auto',
    helpModalTab: 'slides',
    helpSlideIndex: 0,
    helpIsFirstJoin: false,
    lastCraftFlashAt: 0,
    lastCraftFlashId: null,
    lastAutoSalvageNotice: null,
    guideHighlightTimer: null,
    hostResetMode: null,
    hostResetStep: 1,
    hostResetAck: false,
    hostResetSwitchRegular: false,
    hostResetToSeasonOne: false,
    hostResetBusy: false
  };

  function isMobileViewport() {
    return typeof global.innerWidth === 'number' && global.innerWidth <= 768;
  }

  function getEffectiveMapZoom() {
    if (typeof uiState.mapZoom === 'number') return uiState.mapZoom;
    return 1.0; // 모바일/PC 모두 최초 진입 시 28개 성 전체가 화면 폭에 딱 맞게 표시(fit-to-width)
  }

  function adjustMapZoom(delta) {
    const cur = getEffectiveMapZoom();
    uiState.mapZoom = Math.max(1.0, Math.min(2.4, +(cur + delta).toFixed(2)));
  }

  function resetMapZoom() {
    uiState.mapZoom = 1.0;
  }

  function buildMobileArmySubtabsHtml(activeId) {
    return (
      '<div class="mobile-army-subtabs">' +
        '<button type="button" class="mobile-army-subtab-btn ' + (activeId === 'barracks' ? 'active' : '') + '" data-nav-jump="barracks">⚔️ 훈련소 · 편성</button>' +
        '<button type="button" class="mobile-army-subtab-btn ' + (activeId === 'defense' ? 'active' : '') + '" data-nav-jump="defense">🛡️ 점령지 수비 편성</button>' +
      '</div>'
    );
  }

  // 전투 애니메이션 재생기 내부 상태
  const animRuntime = {
    active: false,
    timerId: null,
    stateRef: null,
    report: null,
    onComplete: null,
    waves: [],
    waveIdx: 0,
    eventIdx: 0
  };

  function fmt(num) {
    return Math.floor(num || 0).toLocaleString('ko-KR');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function fmtMinSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function fmtSeasonCountdown(sec) {
    const s = Math.max(0, Math.floor(sec));
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    return 'D-' + days + ' ' + String(hours).padStart(2, '0') + ':' + String(mins).padStart(2, '0');
  }

  function mineralColor(mineralId) {
    return PTE.Config.MINERALS[mineralId] ? PTE.Config.MINERALS[mineralId].color : '#ccc';
  }

  function mineralBadgeClass(mineralId) {
    if (mineralId === 'gold') return 'badge-gold-ore';
    return 'badge-' + mineralId;
  }

  function showToast(msg, isError) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  function formatMainStats(itemOrStats) {
    const mainStats = (itemOrStats && itemOrStats.mineral && itemOrStats.slotId && PTE.Engine && PTE.Engine.getEffectiveItemMainStats)
      ? PTE.Engine.getEffectiveItemMainStats(itemOrStats)
      : (itemOrStats || {});
    const parts = [];
    if (mainStats.atk) parts.push('공격력 +' + fmt(mainStats.atk));
    if (mainStats.hp) parts.push('체력 +' + fmt(mainStats.hp));
    if (mainStats.def) parts.push('방어력 +' + fmt(mainStats.def));
    if (mainStats.blockRate) parts.push('블럭 확률 +' + mainStats.blockRate + '%');
    if (mainStats.atkSpeed) parts.push('공격속도 +' + mainStats.atkSpeed + '%');
    return parts.join(' / ');
  }

  function formatSubOption(opt) {
    const def = PTE.Config.SUB_OPTIONS[opt.key];
    return def.name + ' +' + opt.value + def.unit;
  }

  function buildAnimSwitchHtml(checked, labelText) {
    return (
      '<label class="anim-switch" title="OFF 시 애니메이션 없이 즉시 전투 결과만 확인">' +
        '<input type="checkbox" data-toggle-anim="true" ' + (checked ? 'checked' : '') + ' />' +
        '<span class="anim-switch-track"><span class="anim-switch-thumb"></span></span>' +
        '<span class="anim-switch-label">' + (labelText || ('🎬 전투 애니메이션 ' + (checked ? 'ON' : 'OFF'))) + '</span>' +
      '</label>'
    );
  }

  // ========================
  // 0. 로딩 · 로그인 · 건국(빈 본성 선택) · 방장 관리 모달 제어
  // ========================

  function showLoading(text) {
    const el = document.getElementById('loading-overlay');
    const txt = document.getElementById('loading-status-text');
    if (txt && text) txt.textContent = text;
    if (el) el.classList.remove('hidden');
  }

  function hideLoading() {
    const el = document.getElementById('loading-overlay');
    if (el) el.classList.add('hidden');
  }

  function setAuthMode(mode) {
    uiState.authMode = mode === 'signup' ? 'signup' : 'login';
    document.querySelectorAll('[data-auth-mode]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-auth-mode') === uiState.authMode);
    });
    const confirmGrp = document.getElementById('auth-password-confirm-group');
    const confirmInp = document.getElementById('auth-password-confirm');
    const submitBtn = document.getElementById('btn-auth-submit');
    const passInp = document.getElementById('auth-password');
    const errEl = document.getElementById('auth-error');
    if (errEl) errEl.classList.add('hidden');
    if (confirmGrp) confirmGrp.classList.toggle('hidden', uiState.authMode !== 'signup');
    if (confirmInp) confirmInp.required = uiState.authMode === 'signup';
    if (passInp) passInp.setAttribute('autocomplete', uiState.authMode === 'signup' ? 'new-password' : 'current-password');
    if (submitBtn) {
      submitBtn.textContent = uiState.authMode === 'signup'
        ? '⚔️ 계정 생성하고 대륙 입장'
        : '🔑 로그인하고 대륙 입장';
    }
  }

  function openAuthModal(mode) {
    setAuthMode(mode || 'login');
    const modal = document.getElementById('auth-modal');
    const uInp = document.getElementById('auth-username');
    if (modal) modal.classList.remove('hidden');
    if (uInp) {
      setTimeout(function () { uInp.focus(); }, 60);
    }
  }

  function closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (modal) modal.classList.add('hidden');
  }

  function showAuthError(msg) {
    const errEl = document.getElementById('auth-error');
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  function setAuthSubmitting(busy) {
    const btn = document.getElementById('btn-auth-submit');
    if (!btn) return;
    btn.disabled = !!busy;
    if (busy) {
      btn.textContent = uiState.authMode === 'signup' ? '⏳ 계정 생성 중...' : '⏳ 로그인 중...';
    } else {
      setAuthMode(uiState.authMode);
    }
  }

  function renderSetupCapitalGrid(state) {
    const grid = document.getElementById('setup-capital-grid');
    const fullNotice = document.getElementById('setup-full-notice');
    const formEl = document.getElementById('setup-form');
    const subEl = document.getElementById('setup-subtitle');
    if (!grid) return;

    const emptySlots = PTE.Engine.getEmptyCapitals(state);
    const occupiedCount = PTE.Engine.getOccupiedCapitalsCount(state);

    if (subEl) {
      subEl.textContent = '현재 참여 영주 ' + occupiedCount + ' / ' + PTE.Config.MAX_PLAYERS + '명 · 남은 빈 본성 ' + emptySlots.length + '곳';
    }

    if (emptySlots.length === 0) {
      if (fullNotice) fullNotice.classList.remove('hidden');
      if (formEl) formEl.classList.add('hidden');
      return;
    }

    if (fullNotice) fullNotice.classList.add('hidden');
    if (formEl) formEl.classList.remove('hidden');

    // 선택된 본성이 방금 점유되었다면 자동으로 복귀
    if (uiState.selectedSetupCapitalId !== 'auto') {
      const stillEmpty = emptySlots.some(function (s) { return s.capitalId === uiState.selectedSetupCapitalId; });
      if (!stillEmpty) uiState.selectedSetupCapitalId = 'auto';
    }

    let html =
      '<button type="button" class="capital-slot-btn ' + (uiState.selectedSetupCapitalId === 'auto' ? 'selected' : '') + '" data-pick-capital="auto">' +
        '<div class="capital-slot-head">✨ 자동 배정</div>' +
        '<div class="capital-slot-sub">빈 본성 자동 선택</div>' +
      '</button>';

    PTE.Config.CAPITAL_SLOTS.forEach(function (slot) {
      const rt = state.castles[slot.capitalId];
      const owner = rt && rt.ownerId ? state.lords[rt.ownerId] : null;
      const isOccupied = !!(rt && rt.ownerId);
      const isSelected = uiState.selectedSetupCapitalId === slot.capitalId;
      html +=
        '<button type="button" class="capital-slot-btn ' + (isSelected ? 'selected ' : '') + (isOccupied ? 'occupied' : '') + '" ' +
          'data-pick-capital="' + slot.capitalId + '" ' + (isOccupied ? 'disabled' : '') + '>' +
          '<div class="capital-slot-head"><span class="lord-dot" style="background:' + (isOccupied ? '#64748b' : slot.color) + '"></span>' + slot.regionLabel.replace(' 본성지', '') + '</div>' +
          '<div class="capital-slot-sub">' + (isOccupied ? '🔒 ' + escapeHtml(owner ? owner.kingdomName : '점유됨') : '입장 가능') + '</div>' +
        '</button>';
    });

    grid.innerHTML = html;
  }

  function selectSetupCapital(capId, state) {
    uiState.selectedSetupCapitalId = capId || 'auto';
    if (state) renderSetupCapitalGrid(state);
  }

  function openSetupModal(state) {
    const modal = document.getElementById('setup-modal');
    const errEl = document.getElementById('setup-error');
    const kInput = document.getElementById('input-kingdom-name');
    const pInput = document.getElementById('input-player-name');
    if (errEl) errEl.classList.add('hidden');
    if (kInput && !kInput.value) kInput.value = '';
    if (pInput && !pInput.value) pInput.value = '';
    uiState.selectedSetupCapitalId = 'auto';
    if (state) renderSetupCapitalGrid(state);
    if (modal) {
      modal.classList.remove('hidden');
      modal.scrollTop = 0;
    }
    if (kInput && !isMobileViewport() && PTE.Engine.getEmptyCapitals(state).length > 0) {
      setTimeout(function () { kInput.focus(); }, 60);
    }
  }

  function refreshSetupModal(state) {
    const modal = document.getElementById('setup-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderSetupCapitalGrid(state);
    }
  }

  function closeSetupModal() {
    const modal = document.getElementById('setup-modal');
    if (modal) modal.classList.add('hidden');
  }

  function showSetupError(msg) {
    const errEl = document.getElementById('setup-error');
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  function setSetupSubmitting(busy) {
    const btn = document.getElementById('btn-setup-submit');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? '⏳ 빈 본성 배정 중...' : '⚔️ 빈 본성 차지하고 게임 시작하기';
  }

  function renderHostAdminModalBody(state) {
    const bodyEl = document.getElementById('host-admin-body');
    if (!bodyEl) return;
    const isPre = !!(state.season && state.season.isPreseason);
    const cheatOn = !!(state.season && state.season.cheatPanelEnabled);
    const lords = Object.keys(state.lords || {}).map(function (uid) { return state.lords[uid]; });
    const kstNowStr = PTE.Engine.getCurrentKstLabel(state);

    let playersHtml = '';
    if (lords.length === 0) {
      playersHtml = '<div class="text-muted" style="font-size:12px;">아직 입장한 플레이어가 없습니다.</div>';
    } else {
      lords.forEach(function (l) {
        const slot = PTE.State.getCapitalSlotById(l.capitalId);
        const isHostRow = state.season.hostUid === l.id;
        playersHtml +=
          '<div class="host-player-row">' +
            '<div>' +
              '<span class="lord-dot" style="background:' + l.color + '"></span>' +
              '<b>' + escapeHtml(l.name) + '</b> <span class="text-gold">[' + escapeHtml(l.kingdomName) + ']</span>' +
              (isHostRow ? ' <span class="badge badge-gold">👑 방장</span>' : '') +
            '</div>' +
            '<span class="text-sub" style="font-size:11.5px;">' + (slot ? slot.regionLabel : l.capitalId) + ' · @' + escapeHtml(l.username || 'user') + '</span>' +
          '</div>';
      });
    }

    bodyEl.innerHTML =
      '<div class="host-section">' +
        '<div class="host-section-title">' +
          '<span>🗓️ 시즌 모드 전환 (프리시즌 / 정규 시즌)</span>' +
          '<span class="badge ' + (isPre ? 'badge-protected' : 'badge-gold') + '">' + (isPre ? '🧪 프리시즌 (테스트 중)' : '🏆 정규 시즌 진행') + '</span>' +
        '</div>' +
        '<p class="text-sub" style="margin:0 0 8px;font-size:12px;">현재 KST 시각: <b>' + kstNowStr + '</b><br/>' +
          '• <b>프리시즌</b>: 금요일 23:00 주말 정비기간 제한 없이 언제든 자유롭게 테스트 가능<br/>' +
          '• <b>정규 시즌</b>: 매주 월 08:00 ~ 금 23:00(KST) 111시간 시즌제 · 토/일 주말 자동 정비(정산·밸런스 미세조정·본성 재배치) 적용</p>' +
        '<div class="host-mode-row">' +
          '<button type="button" class="btn ' + (isPre ? 'btn-gold' : '') + '" data-host-action="set-preseason" ' + (isPre ? 'disabled' : '') + '>🧪 프리시즌 (테스트 모드) 켜기</button>' +
          '<button type="button" class="btn ' + (!isPre ? 'btn-emerald' : '') + '" data-host-action="set-regular" ' + (!isPre ? 'disabled' : '') + '>🏆 정규 시즌 모드 전환</button>' +
        '</div>' +
      '</div>' +

      '<div class="host-section">' +
        '<div class="host-section-title">' +
          '<span>🧪 테스트용 치트 도구 (방장 전용)</span>' +
          '<span class="badge ' + (cheatOn ? 'badge-emerald' : '') + '">' + (cheatOn ? 'ON' : 'OFF') + '</span>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">' +
          '<span class="text-sub" style="font-size:12px;">비방장 일반 유저에게는 절대 노출되지 않습니다. 켜면 모바일에서는 이 메뉴 안에서(PC에서는 우측 상단 패널에서도) 테스트 치트를 사용할 수 있습니다.</span>' +
          '<button type="button" class="btn ' + (cheatOn ? 'btn-crimson' : 'btn-gold') + ' btn-sm" data-host-action="toggle-cheat">' +
            (cheatOn ? '🔒 테스트 치트 끄기' : '🧪 테스트 치트 켜기') +
          '</button>' +
        '</div>' +
        (cheatOn
          ? '<div class="host-cheat-box">' +
              '<div class="test-btn-grid">' +
                '<button type="button" class="btn btn-test" data-cheat="gold_10k">💰 골드 +10,000</button>' +
                '<button type="button" class="btn btn-test" data-cheat="gold_100k">💰 골드 +100,000</button>' +
                '<button type="button" class="btn btn-test" data-cheat="ores_500">⛏️ 광석 8종 +500</button>' +
                '<button type="button" class="btn btn-test" data-cheat="ores_5000">⛏️ 광석 8종 +5,000</button>' +
                '<button type="button" class="btn btn-test" data-cheat="charges">🎺 충전권 최대 회복</button>' +
                '<button type="button" class="btn btn-test" data-cheat="clear_shields">🛡️ 모든 성 보호막 해제</button>' +
              '</div>' +
              '<div class="test-section-label">⏳ 멀티플레이 시즌 테스트</div>' +
              '<div class="test-btn-stack">' +
                '<button type="button" class="btn btn-test" data-cheat="test_score">🏆 내 점수 +5,000 (랭킹 테스트)</button>' +
                '<button type="button" class="btn btn-test btn-test-gold" data-cheat="force_settle">🌙 현재 시즌 즉시 정산 (테스트)</button>' +
                '<button type="button" class="btn btn-test btn-test-emerald" data-cheat="force_launch">🌅 다음 시즌 즉시 개막 (테스트)</button>' +
              '</div>' +
            '</div>'
          : '') +
      '</div>' +

      '<div class="host-danger-box">' +
        '<div class="host-section-title" style="color:#fca5a5;">' +
          '<span>🔄 시즌 수동 초기화 (방장 전용)</span>' +
          '<span class="badge badge-crimson">현재 제' + (state.season.number || 1) + '시즌 · 즉시 실행</span>' +
        '</div>' +
        '<p class="text-sub" style="margin:0;font-size:12px;">' +
          '방장이 원할 때 언제든 시즌 전체를 일괄 초기화할 수 있습니다. <b>모든 플레이어 계정·나라/영주명·본성 자리·3장 요약 확인 여부</b>는 안전하게 유지되며, <b>6단계 시즌 개막 퀘스트</b>도 함께 초기화되어 새 시즌 보상을 다시 수령할 수 있습니다.' +
        '</p>' +
        '<div class="host-reset-mode-grid">' +
          '<div class="host-reset-mode-card mode-advance">' +
            '<div>' +
              '<div class="host-reset-mode-title text-gold">🏆 현재 시즌 마감 → 다음 시즌(+1) 즉시 개막</div>' +
              '<p class="host-reset-mode-desc" style="margin-top:4px;">' +
                '현재 랭킹 1위를 <b>명예의 전당</b>과 직전 시즌 <b>[제국의 황제]</b>로 기록하고 5대 칭호를 부여한 뒤, <b>제' + ((state.season.number || 1) + 1) + '시즌</b>으로 즉시 개막합니다.' +
              '</p>' +
            '</div>' +
            '<button type="button" class="btn btn-gold btn-sm" data-host-action="open-reset-advance" style="width:100%;">🏆 제' + (state.season.number || 1) + '시즌 마감 → 제' + ((state.season.number || 1) + 1) + '시즌 개막</button>' +
          '</div>' +
          '<div class="host-reset-mode-card mode-clean">' +
            '<div>' +
              '<div class="host-reset-mode-title" style="color:#fca5a5;">🔄 기록 없이 현재 시즌 처음부터 깔끔 초기화</div>' +
              '<p class="host-reset-mode-desc" style="margin-top:4px;">' +
                '명예의 전당에 새 기록을 남기지 않고 <b>기존 명예의 전당은 유지</b>한 채, <b>제' + (state.season.number || 1) + '시즌</b> 게임 상태만 처음부터 깔끔하게 리셋합니다. (프리시즌 종료·재시작 용도)' +
              '</p>' +
            '</div>' +
            '<button type="button" class="btn btn-crimson btn-sm" data-host-action="open-reset-clean" style="width:100%;">🔄 기록 없이 깔끔 초기화 선택</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="host-section" style="margin-bottom:0;">' +
        '<div class="host-section-title">' +
          '<span>👥 현재 대륙 참여 영주 목록</span>' +
          '<span class="badge badge-gold">' + lords.length + ' / ' + PTE.Config.MAX_PLAYERS + '명</span>' +
        '</div>' +
        '<div class="host-player-list">' + playersHtml + '</div>' +
      '</div>';
  }

  function openHostAdminModal(state) {
    if (!state || !state.isHost) return;
    const modal = document.getElementById('host-admin-modal');
    if (!modal) return;
    renderHostAdminModalBody(state);
    modal.classList.remove('hidden');
  }

  function refreshHostAdminModal(state) {
    const modal = document.getElementById('host-admin-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderHostAdminModalBody(state);
    }
  }

  function closeHostAdminModal() {
    const modal = document.getElementById('host-admin-modal');
    if (modal) modal.classList.add('hidden');
  }

  function renderHostResetConfirmModal(state) {
    const titleEl = document.getElementById('host-reset-confirm-title');
    const bodyEl = document.getElementById('host-reset-confirm-body');
    const footerEl = document.getElementById('host-reset-confirm-footer');
    if (!bodyEl || !footerEl || !state || !uiState.hostResetMode) return;

    const mode = uiState.hostResetMode;
    const isAdvance = mode === 'advance';
    const curSeason = Math.max(1, (state.season && state.season.number) || 1);
    const isPre = !!(state.season && state.season.isPreseason);
    const targetSeason = isAdvance
      ? curSeason + 1
      : (uiState.hostResetToSeasonOne ? 1 : curSeason);
    const lordsCount = Object.keys(state.lords || {}).length;
    const hofCount = Array.isArray(state.hallOfFame) ? state.hallOfFame.length : 0;

    if (titleEl) {
      titleEl.textContent = uiState.hostResetStep === 2
        ? '🚨 최종 확인 — 시즌 초기화 실행'
        : (isAdvance
          ? '🏆 시즌 마감 → 다음 시즌(+1) 즉시 개막 확인'
          : '🔄 기록 없이 현재 시즌 깔끔 초기화 확인');
    }

    if (uiState.hostResetStep === 1) {
      let modePreviewHtml = '';
      if (isAdvance) {
        const rankings = PTE.Engine.getLordRankings(state);
        const top = rankings[0] || null;
        modePreviewHtml =
          '<div class="info-box" style="border-color:rgba(229,184,75,0.5);margin-bottom:10px;">' +
            '<div style="font-weight:700;color:var(--gold);margin-bottom:4px;">👑 제' + curSeason + '시즌 마감 예정 1위 (명예의 전당 기록)</div>' +
            (top
              ? '<div class="text-sub" style="font-size:12.5px;">' +
                  '<span class="lord-dot" style="background:' + top.lord.color + '"></span>' +
                  '<b>' + escapeHtml(top.lord.name) + '</b> [' + escapeHtml(top.lord.kingdomName) + '] · 통합 <b class="text-gold">' + fmt(top.totalScore) + '점</b>' +
                  ' (영토 ' + fmt(top.territoryScore) + ' + 광산 ' + fmt(top.mineScore) + ')' +
                '</div>'
              : '<div class="text-muted" style="font-size:12px;">현재 등록된 영주가 없습니다.</div>') +
            '<div class="text-muted" style="font-size:11.5px;margin-top:4px;">실행 즉시 제' + curSeason + '시즌 5대 칭호가 정산되고 <b>제' + targetSeason + '시즌</b>이 바로 개막합니다.</div>' +
          '</div>';
      } else {
        modePreviewHtml =
          '<div class="info-box" style="border-color:rgba(217,76,76,0.45);margin-bottom:10px;">' +
            '<div style="font-weight:700;color:#fca5a5;margin-bottom:4px;">🔄 제' + targetSeason + '시즌 기록 없는 깔끔 초기화</div>' +
            '<div class="text-sub" style="font-size:12px;">현재 진행 중인 랭킹은 명예의 전당에 기록되지 않으며, 기존 명예의 전당(' + hofCount + '개 시즌 기록)은 그대로 보존됩니다.</div>' +
          '</div>';
      }

      let cleanOptionsHtml = '';
      if (!isAdvance) {
        if (isPre) {
          cleanOptionsHtml +=
            '<label class="host-reset-option-row">' +
              '<input type="checkbox" data-host-reset-opt="switch-regular" ' + (uiState.hostResetSwitchRegular ? 'checked' : '') + ' />' +
              '<span><b>프리시즌 종료 → 정규 시즌(KST 주간 스케줄) 모드 전환 & 치트 OFF</b><br/><small class="text-muted">프리시즌 테스트를 마치고 정식 시즌을 개막할 때 체크하세요.</small></span>' +
            '</label>';
        }
        if (curSeason > 1) {
          cleanOptionsHtml +=
            '<label class="host-reset-option-row">' +
              '<input type="checkbox" data-host-reset-opt="reset-season-1" ' + (uiState.hostResetToSeasonOne ? 'checked' : '') + ' />' +
              '<span><b>시즌 번호를 제1시즌으로 되돌리기</b><br/><small class="text-muted">체크하지 않으면 현재 제' + curSeason + '시즌 번호가 그대로 유지됩니다.</small></span>' +
            '</label>';
        }
      }

      bodyEl.innerHTML =
        modePreviewHtml +
        '<div class="host-reset-summary-grid">' +
          '<div class="host-reset-box keep">' +
            '<div class="host-reset-box-title text-emerald">✅ 유지되는 데이터</div>' +
            '<ul>' +
              '<li>모든 플레이어 Firebase 계정</li>' +
              '<li>나라명 · 영주명 · 본성 자리(cap_0~7)</li>' +
              '<li>' + (isAdvance ? '기존 명예의 전당 + 이번 제' + curSeason + '시즌 1위 추가' : '기존 명예의 전당 기록 그대로 유지') + '</li>' +
              '<li>최초 3장 요약 카드 확인 여부 (재팝업 없음)</li>' +
              (isAdvance ? '<li>이번 시즌 획득 5대 칭호 · 직전 황제 꾸미기 계승</li>' : '') +
            '</ul>' +
          '</div>' +
          '<div class="host-reset-box wipe">' +
            '<div class="host-reset-box-title" style="color:#fca5a5;">🧹 초기화되는 데이터 (' + lordsCount + '명 일괄)</div>' +
            '<ul>' +
              '<li>자원 (초기 1,500 G · 구리 광석 180개)</li>' +
              '<li>대장간 티어 · 장착 장비 · 인벤토리</li>' +
              '<li>무한 광산(0층) · 연구 전체 Lv.0</li>' +
              '<li>훈련소 Lv.1 · 초기 충전권 · 영토/광산 0점</li>' +
              '<li><b>6단계 시즌 개막 퀘스트</b> (새 시즌 재수령 가능)</li>' +
              '<li>소형/대형 성 중립 복구(입문 소형 성 8곳 유지) · 보호막/수비/도전자 버프 · 대륙 속보</li>' +
            '</ul>' +
          '</div>' +
        '</div>' +
        cleanOptionsHtml +
        '<label class="host-reset-option-row host-reset-ack-row">' +
          '<input type="checkbox" data-host-reset-opt="ack" ' + (uiState.hostResetAck ? 'checked' : '') + ' />' +
          '<span>위 유지/초기화 범위를 모두 확인했으며, 동시 접속 중인 모든 영주의 시즌 상태를 일괄 초기화하는 것에 동의합니다.</span>' +
        '</label>';

      footerEl.innerHTML =
        '<button type="button" class="btn" data-host-action="close-reset-confirm">취소</button>' +
        '<button type="button" class="btn ' + (isAdvance ? 'btn-gold' : 'btn-crimson') + '" data-host-action="next-reset-step" ' + (!uiState.hostResetAck ? 'disabled' : '') + '>' +
          '1차 확인 완료 → 최종 확인 ▸' +
        '</button>';
    } else {
      const actionHeadline = isAdvance
        ? '🏆 제' + curSeason + '시즌 마감 → 제' + targetSeason + '시즌 즉시 개막'
        : '🔄 기록 없이 제' + targetSeason + '시즌 처음부터 깔끔 초기화';
      const subSummary = isAdvance
        ? '제' + curSeason + '시즌 랭킹 1위를 명예의 전당과 직전 시즌 [제국의 황제]로 기록하고, 참여 영주 ' + lordsCount + '명과 대륙 전체를 제' + targetSeason + '시즌 초기 상태로 일괄 전환합니다.'
        : '명예의 전당에 새 기록을 추가하지 않고, 참여 영주 ' + lordsCount + '명과 대륙 전체를 제' + targetSeason + '시즌 초기 상태로 일괄 리셋합니다.' +
          (uiState.hostResetSwitchRegular ? ' (정규 시즌 모드 전환 · 치트 OFF 포함)' : '');

      bodyEl.innerHTML =
        '<div class="host-reset-final-alert">' +
          '<div style="font-size:28px;margin-bottom:6px;">⚠️</div>' +
          '<div style="font-size:15px;font-weight:800;color:#fecaca;margin-bottom:6px;">' + actionHeadline + '</div>' +
          '<p class="text-sub" style="margin:0;font-size:12.5px;line-height:1.55;">' + subSummary + '</p>' +
        '</div>' +
        '<div class="info-box" style="font-size:12px;color:var(--text-sub);line-height:1.55;">' +
          '• 초기화 후에는 이전 시즌의 장비·광산·연구·점수를 되돌릴 수 없습니다.<br/>' +
          '• 현재 접속 중인 다른 친구들의 화면에도 <b>즉시 새 시즌 초기화가 자동 반영</b>되며 옛날 로컬 데이터가 서버를 덮어쓰지 않도록 보호됩니다.' +
        '</div>';

      footerEl.innerHTML =
        '<button type="button" class="btn" data-host-action="prev-reset-step" ' + (uiState.hostResetBusy ? 'disabled' : '') + '>← 이전으로</button>' +
        '<button type="button" class="btn btn-crimson" data-host-action="execute-season-reset" ' + (uiState.hostResetBusy ? 'disabled' : '') + '>' +
          (uiState.hostResetBusy ? '⏳ 서버 일괄 초기화 처리 중...' : '🔥 최종 실행: 지금 시즌 초기화 확정') +
        '</button>';
    }
  }

  function openHostResetConfirmModal(state, mode) {
    if (!state || !state.isHost) return;
    uiState.hostResetMode = mode === 'advance' ? 'advance' : 'clean';
    uiState.hostResetStep = 1;
    uiState.hostResetAck = false;
    uiState.hostResetSwitchRegular = !!(state.season && state.season.isPreseason);
    uiState.hostResetToSeasonOne = false;
    uiState.hostResetBusy = false;
    renderHostResetConfirmModal(state);
    const modal = document.getElementById('host-reset-confirm-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function refreshHostResetConfirmModal(state) {
    const modal = document.getElementById('host-reset-confirm-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderHostResetConfirmModal(state);
    }
  }

  function closeHostResetConfirmModal() {
    uiState.hostResetMode = null;
    uiState.hostResetStep = 1;
    uiState.hostResetAck = false;
    uiState.hostResetBusy = false;
    const modal = document.getElementById('host-reset-confirm-modal');
    if (modal) modal.classList.add('hidden');
  }

  function renderSpectatorTabPlaceholder(tabLabel) {
    return (
      '<div class="panel panel-gold" style="text-align:center;padding:38px 20px;">' +
        '<div style="font-size:36px;margin-bottom:8px;">👁️</div>' +
        '<h3 style="margin:0 0 8px;color:var(--gold);font-family:var(--font-display);">관전 모드 — ' + tabLabel + ' 이용 불가</h3>' +
        '<p class="text-sub" style="margin:0 0 16px;font-size:13px;">대륙 8인 정원이 모두 마감되어 현재 관전 모드로 접속 중입니다.<br/>대륙 지도, 실시간 통합 랭킹, 대륙 속보 및 명예의 전당을 실시간으로 관람할 수 있습니다.</p>' +
        '<button type="button" class="btn btn-gold" data-nav-jump="map">🗺️ 대륙 지도로 돌아가기</button>' +
      '</div>'
    );
  }

  // ========================
  // 1. 상단 HUD & 방장/관전 배너
  // ========================

  function renderHud(state) {
    const player = PTE.Engine.getMyLord(state);
    const isSpectator = !!state.isSpectator || !player;
    const isPreseason = !!(state.season && state.season.isPreseason);
    const isOffseason = !isPreseason && state.season.status === 'offseason';
    const isFinalDay = PTE.Engine.isFinalDayDoubleScore(state);
    const kstNowStr = PTE.Engine.getCurrentKstLabel(state);
    const remSec = PTE.Engine.getSeasonRemainingSeconds(state);
    const offRemSec = PTE.Engine.getOffseasonRemainingSeconds(state);
    const next08Sec = PTE.Engine.getSecondsUntilNextDaily08Kst(state);
    const occupiedCount = PTE.Engine.getOccupiedCapitalsCount(state);

    // 방장 관리 버튼 및 테스트 치트 패널 노출 제어 (일반 유저에게는 완전 숨김)
    const hostBtn = document.getElementById('btn-open-host-admin');
    if (hostBtn) {
      hostBtn.classList.toggle('hidden', !state.isHost);
    }
    const showCheatPanel = !!(state.isHost && state.season && state.season.cheatPanelEnabled);
    const testPanel = document.getElementById('balance-test-panel');
    if (testPanel) {
      testPanel.classList.toggle('hidden', !showCheatPanel);
    }
    const topHud = document.getElementById('top-hud');
    if (topHud) {
      topHud.classList.toggle('has-cheat-panel', showCheatPanel);
      topHud.classList.toggle('champion-hud-glow', !!(player && PTE.Engine.isPrevChampion(state, player.id)));
    }

    // 계정 칩 (로그인 시 표시)
    const accChip = document.getElementById('hud-account-chip');
    const accName = document.getElementById('hud-account-name');
    if (accChip && accName) {
      if (state.myUid) {
        accChip.classList.remove('hidden');
        accName.textContent = (state.isHost ? '👑 ' : '🪪 ') + (state.myUsername || '영주');
      } else {
        accChip.classList.add('hidden');
      }
    }

    // 관전 모드 배너
    const specBanner = document.getElementById('spectator-banner');
    if (specBanner) {
      if (state.isSpectator) {
        specBanner.innerHTML =
          '<div>' +
            '<b style="color:#7dd3fc;font-size:14px;">👁️ 관전 모드 접속 중 (대륙 정원 ' + occupiedCount + '/' + PTE.Config.MAX_PLAYERS + '명)</b>' +
            '<div class="text-sub" style="font-size:12px;">대륙 지도, 실시간 통합 랭킹, 대륙 속보 및 명예의 전당을 실시간으로 관람하고 있습니다.</div>' +
          '</div>';
        specBanner.classList.remove('hidden');
      } else {
        specBanner.classList.add('hidden');
      }
    }

    const playerIsChamp = !!(player && PTE.Engine.isPrevChampion(state, player.id));
    const crest = document.getElementById('hud-brand-crest');
    if (crest) {
      crest.textContent = playerIsChamp ? '👑' : '⚜';
    }

    const brandTitle = document.getElementById('hud-brand-title');
    if (brandTitle) {
      const kName = player && player.kingdomName ? player.kingdomName : 'PROTECT THE EMPIRE';
      brandTitle.textContent = (playerIsChamp ? '👑 ' : '') + kName;
    }

    const seasonTimer = document.getElementById('hud-season-timer');
    if (seasonTimer) {
      if (isPreseason) {
        seasonTimer.className = 'season-timer-pill preseason';
        seasonTimer.textContent = '🧪 프리시즌 (테스트 중) · ' + occupiedCount + '/8명';
      } else if (isOffseason) {
        seasonTimer.className = 'season-timer-pill offseason';
        const waitLabel = state.season.number === 1 && !state.season.pendingSettlement
          ? '제1시즌 개막(월 08:00)까지 '
          : '다음 시즌(월 08:00)까지 ';
        seasonTimer.textContent = '🔧 주말 정비기간 · ' + waitLabel + fmtTime(offRemSec);
      } else {
        seasonTimer.className = 'season-timer-pill' + (isFinalDay ? ' final-day' : '');
        seasonTimer.textContent =
          '제' + state.season.number + '시즌 · 종료까지 ' + fmtSeasonCountdown(remSec) +
          (isFinalDay ? ' 🔥 결전의 날 2배!' : '');
      }
    }

    const seasonInfo = document.getElementById('hud-season-info');
    if (seasonInfo) {
      const lordPrefix = player && player.name
        ? (playerIsChamp ? '👑 ' : '') + '영주 ' + player.name + ' · '
        : (state.isSpectator ? '👁️ 관전자 · ' : '');
      const patch = PTE.Engine.getSeasonBalancePatch(state);
      const ub = (patch && patch.unitStatBonus) || {};
      const hasPatch = !!(patch && (
        patch.miningPct || patch.taxPct || patch.weaponStatPct || patch.researchCostPct ||
        patch.craftSubOptShiftPct || patch.craftHighLvBias ||
        ub.infantry || ub.cavalry || ub.archer
      ));
      seasonInfo.textContent =
        lordPrefix + kstNowStr + ' · 참여 ' + occupiedCount + '/' + PTE.Config.MAX_PLAYERS + '명' +
        (isOffseason ? ' · 토/일 자동 정비' : ' · 다음 08:00 충전 ' + fmtTime(next08Sec)) +
        (hasPatch ? ' · 🔧 ' + PTE.Engine.formatSeasonBalancePatchSummary(patch) : '');
    }

    const titlePill = document.getElementById('hud-active-title');
    const activeBuff = player ? PTE.Engine.getLordActiveTitleBuff(player) : null;
    if (titlePill) {
      if (activeBuff) {
        titlePill.textContent = activeBuff.icon + ' ' + activeBuff.name + ' (' + activeBuff.effectLabel.replace(' (+황금 꾸미기)', '') + ')';
        titlePill.classList.remove('hidden');
      } else {
        titlePill.classList.add('hidden');
      }
    }

    renderOffseasonBanner(state);
    renderGuideMissionBanner(state);

    const helpBtn = document.getElementById('btn-open-help-modal');
    if (helpBtn) {
      let hasReadyGuide = false;
      if (player && !isSpectator) {
        const gStatus = PTE.Engine.getGuideMissionStatus(state, player.id);
        hasReadyGuide = !gStatus.completedAll && gStatus.guideHidden && !!(gStatus.currentMission && gStatus.currentMission.canClaim);
      }
      helpBtn.classList.toggle('has-claim-dot', hasReadyGuide);
    }

    const animOn = !!(state.settings && state.settings.showBattleAnim);
    const hudAnimCb = document.getElementById('hud-toggle-anim');
    const hudAnimLbl = document.getElementById('hud-anim-label');
    if (hudAnimCb) hudAnimCb.checked = animOn;
    if (hudAnimLbl) hudAnimLbl.textContent = '🎬 전투 연출 ' + (animOn ? 'ON' : 'OFF');

    const hudOreSaleBtn = document.getElementById('btn-open-ore-sale');
    const strip = document.getElementById('hud-resources');

    if (isSpectator) {
      if (hudOreSaleBtn) hudOreSaleBtn.classList.add('hidden');
      if (strip) {
        strip.innerHTML =
          '<div class="res-pill">' +
            '<div class="res-top"><span>👁️ 관전 모드</span><span class="res-rate">실시간</span></div>' +
            '<div class="res-val text-gold">' + occupiedCount + ' / ' + PTE.Config.MAX_PLAYERS + ' 영주</div>' +
          '</div>';
      }
      return;
    }

    if (hudOreSaleBtn) {
      hudOreSaleBtn.classList.remove('hidden');
      const oreSale = PTE.Engine.getOreSaleOverview(state, player.id);
      hudOreSaleBtn.textContent = oreSale.totalSellableGold > 0
        ? '💰 하위 광물 판매 (+' + fmt(oreSale.totalSellableGold) + 'G)'
        : '💰 하위 광물 판매';
    }

    const forgeNavBtn = document.querySelector('#main-nav .nav-tab[data-tab="forge"]');
    if (forgeNavBtn) {
      const hasReady = PTE.Engine.hasReadyWorkshopOrExpedition(player);
      forgeNavBtn.classList.toggle('has-ready-dot', !!hasReady);
    }

    const rates = PTE.Engine.getMiningRatesPerMin(player, state);
    const taxMin = PTE.Engine.getTaxIncomePerMin(state, player.id);
    const taxPct = Math.min(100, (state.taxTimer / PTE.Config.TAX_TICK_SECONDS) * 100);
    const curTroops = PTE.Engine.getTotalTroops(player.troops);
    const maxTroops = PTE.Engine.getLordMaxTroops(player);
    const dailyGrant = PTE.Engine.getLordDailyChargeGrant(player);
    const maxStoredCharges = PTE.Engine.getLordMaxStoredCharges(player);
    const armyPower = PTE.Engine.computeArmyPower(player, false, state);

    let orePillsHtml = '';
    PTE.Config.MINERAL_ORDER.forEach(function (mId, idx) {
      const mc = PTE.Config.MINERALS[mId];
      const amt = player.ores[mId] || 0;
      const rt = rates[mId] || 0;
      const unlocked = idx < 3 || amt > 0 || rt > 0 || (player.forgeStages[mId] || 0) > 0;
      if (!unlocked) return;
      orePillsHtml +=
        '<div class="res-pill res-pill-desktop-only clickable" data-action="open-ore-sale" title="클릭하여 8종 광석 현황 및 하위 광물 판매 창 열기" style="border-color:' + mc.color + '66">' +
          '<div class="res-top"><span>' + mc.icon + ' ' + mc.name + '</span><span class="res-rate">+' + rt + '/분</span></div>' +
          '<div class="res-val" style="color:' + mc.color + '">' + fmt(amt) + '</div>' +
        '</div>';
    });

    const hiTierIdx = PTE.Engine.getHighestUnlockedForgeTier(player);
    const hiMineralId = PTE.Config.MINERAL_ORDER[hiTierIdx] || 'copper';
    const hiMc = PTE.Config.MINERALS[hiMineralId];
    const hiAmt = player.ores[hiMineralId] || 0;
    const mobileOrePillHtml =
      '<div class="res-pill res-pill-mobile-only clickable" data-action="open-ore-sale" style="border-color:' + hiMc.color + '88">' +
        '<div class="res-top"><span>' + hiMc.icon + ' ' + hiMc.name + '</span><span class="res-rate">전체▾</span></div>' +
        '<div class="res-val" style="color:' + hiMc.color + '">' + fmt(hiAmt) + '</div>' +
      '</div>';

    if (strip) {
      strip.innerHTML =
        '<div class="res-pill gold-pill">' +
          '<div class="res-top"><span>💰 골드</span><span class="res-rate">+' + fmt(taxMin) + '/분</span></div>' +
          '<div class="res-val text-gold">' + fmt(player.gold) + '</div>' +
          '<div class="tax-progress-track"><div class="tax-progress-fill" style="width:' + taxPct.toFixed(1) + '%"></div></div>' +
        '</div>' +
        orePillsHtml +
        mobileOrePillHtml +
        '<div class="res-pill res-pill-desktop-only">' +
          '<div class="res-top"><span>⚔️ 병력</span><span class="text-sub">충전 ' + player.dailyCharges + '/' + maxStoredCharges + ' (일+' + dailyGrant + ')</span></div>' +
          '<div class="res-val ' + (curTroops === 0 ? 'text-crimson' : '') + '">' + curTroops + ' / ' + maxTroops + '</div>' +
        '</div>' +
        '<div class="res-pill res-pill-mobile-only clickable" data-nav-jump="barracks">' +
          '<div class="res-top"><span>🎺 충전권</span><span class="res-rate">병력 ' + curTroops + '</span></div>' +
          '<div class="res-val ' + (player.dailyCharges === 0 ? 'text-crimson' : 'text-emerald') + '">' + player.dailyCharges + ' / ' + maxStoredCharges + '</div>' +
        '</div>' +
        '<div class="res-pill res-pill-desktop-only">' +
          '<div class="res-top"><span>🔥 현재 전투력</span></div>' +
          '<div class="res-val text-gold">' + fmt(armyPower) + '</div>' +
        '</div>';
    }
  }

  function renderOffseasonBanner(state) {
    const banner = document.getElementById('offseason-banner');
    if (!banner) return;
    if (!state.season || state.season.isPreseason || state.season.status !== 'offseason') {
      banner.classList.add('hidden');
      return;
    }

    const offRem = PTE.Engine.getOffseasonRemainingSeconds(state);
    const isSeasonOnePreLaunch = state.season.number === 1 && !state.season.pendingSettlement;
    const me = PTE.Engine.getMyLord(state);
    const pendingChoices = me ? me.pendingTitleChoices : null;
    const preBuffId = me ? me.preselectedTitleBuffId : null;
    const hasChoices = !!(pendingChoices && pendingChoices.choices && pendingChoices.choices.length >= 2);
    const preBuff = preBuffId ? PTE.Config.TITLE_BUFF_OPTIONS[preBuffId] : null;

    let titleStatusText = '';
    if (isSeasonOnePreLaunch) {
      titleStatusText = '방장이 제1시즌 정식 개막을 준비했습니다.';
    } else if (hasChoices) {
      titleStatusText = preBuff
        ? '사전 선택 칭호: <b class="text-gold">' + preBuff.icon + ' ' + preBuff.name + '</b>'
        : '<b class="text-crimson">다관왕 칭호 미선택 (개막 전 미리 선택 가능)</b>';
    } else if (preBuff) {
      titleStatusText = '다음 시즌 적용 칭호: <b class="text-gold">' + preBuff.icon + ' ' + preBuff.name + '</b>';
    } else {
      titleStatusText = '다음 시즌 적용 칭호: 없음';
    }

    const headingText = isSeasonOnePreLaunch
      ? '🌅 제1시즌 정식 개막 대기 중 (주말 정비기간 · 월요일 08:00 KST 개막)'
      : '🔧 제' + state.season.number + '시즌 종료 · 주말 자동 정비기간 (금 23:00 ~ 월 08:00 KST)';
    const nextSeasonLabel = isSeasonOnePreLaunch ? '제1시즌' : '제' + (state.season.number + 1) + '시즌';
    const previewPatch = state.season.pendingSettlement && state.season.pendingSettlement.nextSeasonPatch
      ? state.season.pendingSettlement.nextSeasonPatch
      : null;
    const previewPatchLine = previewPatch
      ? '🔧 <b>' + nextSeasonLabel + ' 자동 밸런스 패치 예고</b>: ' + escapeHtml(PTE.Engine.formatSeasonBalancePatchSummary(previewPatch))
      : '⚙️ 자동 정비 항목: 전시즌 분석 밸런스 패치 · 1·2위 라이벌 매칭 & 하위 순위 단독 권역 재배치';

    banner.innerHTML =
      '<div>' +
        '<div style="font-family:var(--font-display);font-size:15px;font-weight:700;color:#cfe0ff;">' +
          headingText +
        '</div>' +
        '<div class="text-sub" style="font-size:12.5px;margin-top:2px;">' +
          nextSeasonLabel + ' 자동 개막까지 <b class="text-gold">' + fmtTime(offRem) + '</b> · ' + titleStatusText +
          '<br/><span style="font-size:11.5px;color:#9bb8d3;">' + previewPatchLine + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="offseason-actions">' +
        (hasChoices
          ? '<button type="button" class="btn btn-gold btn-sm" data-ui-action="open-preselect-title">🎖️ ' + (preBuff ? '사전 칭호 변경' : '다음 시즌 칭호 미리 선택') + '</button>'
          : '') +
        (state.season.pendingSettlement
          ? '<button type="button" class="btn btn-sm" data-ui-action="reopen-settlement">🏆 정산 · 다음 시즌 칭호 현황</button>'
          : '') +
        '<button type="button" class="btn btn-sm" data-nav-jump="hof">🏛️ 명예의 전당</button>' +
      '</div>';
    banner.classList.remove('hidden');
  }

  // ========================
  // 1-2. 6단계 초보자 가이드 미션 배너 & 3장 요약 카드 / 도움말 모달
  // ========================

  function renderGuideMissionBanner(state) {
    const banner = document.getElementById('guide-mission-banner');
    if (!banner) return;
    const player = PTE.Engine.getMyLord(state);
    if (!state || !state.worldLoaded || state.isSpectator || !player) {
      banner.classList.add('hidden');
      banner.classList.remove('is-claimable');
      return;
    }

    const status = PTE.Engine.getGuideMissionStatus(state, player.id);
    if (status.completedAll || status.guideHidden || !status.currentMission) {
      banner.classList.add('hidden');
      banner.classList.remove('is-claimable');
      return;
    }

    const cur = status.currentMission;
    const seasonNum = (state && state.season && state.season.number) || 1;
    banner.classList.toggle('is-claimable', !!cur.canClaim);
    banner.innerHTML =
      '<div class="guide-banner-main">' +
        '<span class="guide-step-pill">🎯 제' + seasonNum + '시즌 개막 퀘스트 ' + cur.step + '/' + status.totalSteps + '</span>' +
        '<span class="guide-mission-text">' + escapeHtml(cur.title) + '</span>' +
        '<span class="guide-reward-chip">🎁 ' + escapeHtml(cur.rewardText) + '</span>' +
      '</div>' +
      '<div class="guide-banner-actions">' +
        (cur.canClaim
          ? '<button type="button" class="btn btn-emerald btn-xs guide-claim-btn" data-action="claim-guide-mission" data-guide-step="' + cur.step + '">🎁 보상 받기</button>'
          : '<button type="button" class="btn btn-gold btn-xs" data-ui-action="guide-jump" data-guide-step="' + cur.step + '">바로가기 ↗</button>') +
        '<button type="button" class="btn btn-xs guide-hide-btn" data-action="hide-guide-banner" title="숨기기 (상단 [?]에서 다시 열 수 있습니다)">숨기기</button>' +
      '</div>';
    banner.classList.remove('hidden');
  }

  function clearGuideHighlight() {
    if (uiState.guideHighlightTimer) {
      global.clearTimeout(uiState.guideHighlightTimer);
      uiState.guideHighlightTimer = null;
    }
    document.querySelectorAll('.guide-target-highlight').forEach(function (el) {
      el.classList.remove('guide-target-highlight');
    });
  }

  function applyGuideHighlight(selector) {
    clearGuideHighlight();
    if (!selector) return;
    global.setTimeout(function () {
      const selectors = selector.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      let target = null;
      for (let i = 0; i < selectors.length; i++) {
        const list = document.querySelectorAll(selectors[i]);
        for (let j = 0; j < list.length; j++) {
          const cand = list[j];
          if (cand && cand.offsetParent !== null) {
            target = cand;
            break;
          }
        }
        if (target) break;
      }
      if (!target) return;
      target.classList.add('guide-target-highlight');
      if (typeof target.scrollIntoView === 'function') {
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (e) { /* ignore */ }
      }
      uiState.guideHighlightTimer = global.setTimeout(clearGuideHighlight, 4500);
    }, 80);
  }

  function jumpToGuideMission(state, stepNum) {
    const step = Number(stepNum);
    const mDef = (PTE.Config.GUIDE_MISSIONS || []).find(function (m) { return m.step === step; });
    if (!mDef) return;

    closeHelpModal();
    const player = PTE.Engine.getMyLord(state);

    if (step === 1 || step === 2) {
      uiState.forgeMineral = 'copper';
      switchTab('forge', state);
    } else if (step === 3) {
      switchTab('mine', state);
    } else if (step === 4) {
      uiState.researchCategory = mDef.researchCategory || 'resource';
      switchTab('research', state);
    } else if (step === 5) {
      const starter = PTE.Engine.getStarterSmallCastleForLord(state, player);
      if (starter) {
        uiState.selectedCastleId = starter.id;
      }
      switchTab('map', state);
      if (starter && isMobileViewport()) {
        openCastleInfoSheet(state, starter.id);
      }
    } else if (step === 6) {
      if (player) {
        const owned = PTE.Engine.getLordOwnedCaptureableCastles(state, player.id);
        if (owned.length > 0) {
          uiState.focusedDefenseCastleId = owned[0].id;
        }
      }
      switchTab('defense', state);
    } else {
      switchTab(mDef.targetTab || 'map', state);
    }

    applyGuideHighlight(mDef.highlightSelector);
  }

  function renderHelpModal(state) {
    const titleEl = document.getElementById('help-modal-title');
    const bodyEl = document.getElementById('help-modal-body');
    const footerEl = document.getElementById('help-modal-footer');
    if (!bodyEl || !footerEl) return;

    const player = PTE.Engine.getMyLord(state);
    const gStatus = player ? PTE.Engine.getGuideMissionStatus(state, player.id) : null;
    const activeTab = uiState.helpModalTab === 'missions' ? 'missions' : 'slides';
    const slides = PTE.Config.ONBOARDING_SLIDES || [];
    const slideIdx = Math.max(0, Math.min(slides.length - 1, uiState.helpSlideIndex || 0));
    uiState.helpSlideIndex = slideIdx;

    if (titleEl) {
      titleEl.textContent = uiState.helpIsFirstJoin && activeTab === 'slides'
        ? '⚜ 건국 축하! 10초 핵심 가이드'
        : '📖 대륙 정복 가이드 · 도움말';
    }

    const seasonNum = (state && state.season && state.season.number) || 1;
    const missionTabLabel = gStatus
      ? ('🎯 시즌 개막 퀘스트 (' + gStatus.claimedCount + '/' + gStatus.totalSteps + ')')
      : '🎯 시즌 개막 퀘스트';

    let html =
      '<div class="help-mode-tabs">' +
        '<button type="button" class="help-mode-tab ' + (activeTab === 'slides' ? 'active' : '') + '" data-ui-action="help-tab" data-help-tab="slides">📖 10초 요약 (3장)</button>' +
        '<button type="button" class="help-mode-tab ' + (activeTab === 'missions' ? 'active' : '') + '" data-ui-action="help-tab" data-help-tab="missions">' + missionTabLabel + '</button>' +
      '</div>';

    if (activeTab === 'slides') {
      const sl = slides[slideIdx] || slides[0];
      let dotsHtml = '';
      slides.forEach(function (s, idx) {
        dotsHtml +=
          '<button type="button" class="help-slide-dot ' + (idx === slideIdx ? 'active' : '') + '" data-ui-action="help-slide-goto" data-slide-idx="' + idx + '">' +
            s.badge +
          '</button>';
      });

      const bulletsHtml = (sl.bullets || []).map(function (b) {
        return '<li class="help-slide-bullet">' + b + '</li>';
      }).join('');

      html +=
        '<div class="help-slide-dots">' + dotsHtml + '</div>' +
        '<div class="help-slide-card">' +
          '<div class="help-slide-head">' +
            '<div class="help-slide-icon">' + sl.icon + '</div>' +
            '<div>' +
              '<span class="badge badge-gold">' + sl.badge + ' · ' + (slideIdx + 1) + ' / ' + slides.length + '</span>' +
              '<h3 class="help-slide-title">' + escapeHtml(sl.title) + '</h3>' +
            '</div>' +
          '</div>' +
          '<p class="help-slide-summary">' + escapeHtml(sl.summary) + '</p>' +
          '<ul class="help-slide-bullets">' + bulletsHtml + '</ul>' +
        '</div>';

      const isLast = slideIdx >= slides.length - 1;
      footerEl.innerHTML =
        '<div class="help-slide-footer">' +
          '<button type="button" class="btn btn-sm" data-ui-action="help-slide-prev" ' + (slideIdx <= 0 ? 'disabled' : '') + '>← 이전</button>' +
          '<span class="text-sub" style="font-size:12px;">' + (slideIdx + 1) + ' / ' + slides.length + '</span>' +
          (isLast
            ? '<button type="button" class="btn btn-gold" data-ui-action="help-finish-intro">⚔️ 대륙 정복 시작하기</button>'
            : '<button type="button" class="btn btn-gold btn-sm" data-ui-action="help-slide-next">다음 →</button>') +
        '</div>';
    } else {
      if (!player || !gStatus) {
        html += '<div class="info-box" style="text-align:center;">제국 건국 후 6단계 시즌 개막 퀘스트와 보상을 이용할 수 있습니다.</div>';
      } else {
        html +=
          '<div class="help-mission-head">' +
            '<div>' +
              '<b class="text-gold">🎯 제' + seasonNum + '시즌 개막 퀘스트 진행도: ' + gStatus.claimedCount + ' / ' + gStatus.totalSteps + '</b>' +
              '<div class="text-sub" style="font-size:11.5px;margin-top:2px;">' +
                (gStatus.completedAll
                  ? '🎉 이번 시즌 개막 퀘스트 6단계를 모두 완료했습니다! (다음 시즌 개막 시 다시 초기화됩니다)'
                  : '매 시즌 개막마다 자동 초기화되어 보상을 다시 수령할 수 있습니다. 이미 달성한 단계도 즉시 수령 가능합니다.') +
              '</div>' +
            '</div>' +
            (!gStatus.completedAll && gStatus.guideHidden
              ? '<button type="button" class="btn btn-gold btn-xs" data-action="show-guide-banner">📌 상단 배너 다시 켜기</button>'
              : '') +
          '</div>' +
          '<div class="help-mission-list">';

        gStatus.steps.forEach(function (st) {
          let actHtml = '';
          if (st.isClaimed) {
            actHtml = '<span class="badge badge-emerald">✓ 수령 완료</span>';
          } else if (st.canClaim) {
            actHtml = '<button type="button" class="btn btn-emerald btn-xs" data-action="claim-guide-mission" data-guide-step="' + st.step + '">🎁 보상 받기</button>';
          } else {
            actHtml = '<button type="button" class="btn btn-gold btn-xs" data-ui-action="guide-jump" data-guide-step="' + st.step + '">바로가기 ↗</button>';
          }

          html +=
            '<div class="help-mission-item ' + (st.isClaimed ? 'is-done' : (st.canClaim ? 'is-ready' : '')) + '">' +
              '<div class="help-mission-info">' +
                '<div class="help-mission-row-title">' +
                  '<span class="badge ' + (st.isClaimed ? 'badge-emerald' : 'badge-gold') + '">' + st.step + '단계</span> ' +
                  '<b>' + escapeHtml(st.title) + '</b>' +
                '</div>' +
                '<div class="text-sub" style="font-size:11.5px;margin-top:3px;">보상: <span class="text-gold">' + escapeHtml(st.rewardText) + '</span></div>' +
              '</div>' +
              '<div class="help-mission-act">' + actHtml + '</div>' +
            '</div>';
        });
        html += '</div>';
      }

      footerEl.innerHTML =
        '<button type="button" class="btn btn-gold" data-ui-action="help-finish-intro" style="width:100%;">확인 · 닫기</button>';
    }

    bodyEl.innerHTML = html;
  }

  function openHelpModal(state, opts) {
    const o = opts || {};
    uiState.helpModalTab = o.tab || 'slides';
    uiState.helpSlideIndex = typeof o.slideIndex === 'number' ? o.slideIndex : 0;
    uiState.helpIsFirstJoin = !!o.isFirstJoin;
    renderHelpModal(state);
    const modal = document.getElementById('help-onboarding-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function refreshHelpModal(state) {
    const modal = document.getElementById('help-onboarding-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderHelpModal(state);
    }
  }

  function closeHelpModal() {
    const modal = document.getElementById('help-onboarding-modal');
    if (modal) modal.classList.add('hidden');
    uiState.helpIsFirstJoin = false;
  }

  // ========================
  // 2. 탭 1: 대륙 지도 (황금 본성 + 도전자 불꽃 + 확장 랭킹판)
  // ========================

  function renderMapSvg(state) {
    const castles = PTE.Config.CASTLES_MAP;
    const byId = {};
    castles.forEach(function (c) { byId[c.id] = c; });

    const myUid = PTE.Engine.getMyLordId(state);
    const attackableSet = {};
    if (myUid && !state.isSpectator) {
      PTE.Engine.getAttackableCastleIds(state, myUid).forEach(function (id) { attackableSet[id] = true; });
    }

    const drawnEdges = {};
    let edgesSvg = '';
    castles.forEach(function (c) {
      c.neighbors.forEach(function (nId) {
        const key = c.id < nId ? c.id + '_' + nId : nId + '_' + c.id;
        if (drawnEdges[key]) return;
        drawnEdges[key] = true;
        const other = byId[nId];
        const isGrandToGrand = c.type === 'grand' && other.type === 'grand';
        const isGrandEdge = c.type === 'grand' || other.type === 'grand';
        edgesSvg +=
          '<line x1="' + c.x + '" y1="' + c.y + '" x2="' + other.x + '" y2="' + other.y + '" ' +
          'stroke="' + (isGrandToGrand ? 'rgba(232,190,89,0.55)' : isGrandEdge ? 'rgba(217,178,82,0.34)' : 'rgba(145,165,198,0.34)') + '" ' +
          'stroke-width="' + (isGrandToGrand ? '2.4' : isGrandEdge ? '1.9' : '1.6') + '" ' +
          'stroke-dasharray="' + (isGrandToGrand ? '' : '') + '" />';
      });
    });

    let nodesSvg = '';
    castles.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      const owner = rt.ownerId ? state.lords[rt.ownerId] : null;
      const isEmptyCap = cfg.type === 'capital' && !owner;
      const fillColor = isEmptyCap ? '#2a303d' : (owner ? owner.color : '#475166');
      const isSelected = uiState.selectedCastleId === cfg.id;
      const r = PTE.Config.CASTLE_TYPES[cfg.type].radius;
      const castleName = PTE.Engine.getCastleName(state, cfg.id);
      const isChampCapital = cfg.type === 'capital' && owner && PTE.Engine.isPrevChampion(state, owner.id);
      const chalRem = PTE.Engine.getChallengerBuffRemainingSec(state, cfg.id);
      const shieldRem = PTE.Engine.getCastleShieldRemainingSec(state, cfg.id);
      const isAttackable = !!attackableSet[cfg.id] && shieldRem <= 0;
      const ownerRaid = owner && cfg.type !== 'capital' ? PTE.Engine.getAntiEmpireRaidInfo(state, owner.id, cfg.id) : { active: false };

      let champAuraSvg = '';
      if (isChampCapital) {
        champAuraSvg =
          '<circle cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 16) + '" fill="url(#champGlow)" />' +
          '<circle class="champion-aura-ring" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 8) + '" />' +
          '<circle class="champion-orbit-ring" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 13) + '" />' +
          '<text class="champion-sparkle" x="' + (cfg.x - r - 8) + '" y="' + (cfg.y - r + 2) + '" font-size="11">✦</text>' +
          '<text class="champion-sparkle" x="' + (cfg.x + r + 2) + '" y="' + (cfg.y - r + 4) + '" font-size="10" style="animation-delay:0.5s">✦</text>' +
          '<text class="champion-sparkle" x="' + (cfg.x + r + 5) + '" y="' + (cfg.y + r - 2) + '" font-size="9" style="animation-delay:1s">✦</text>' +
          '<text x="' + cfg.x + '" y="' + (cfg.y - r - 6) + '" text-anchor="middle" font-size="14">👑</text>';
      }

      let shapeSvg = '';
      if (isEmptyCap) {
        shapeSvg =
          '<circle class="castle-body" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + r + '" fill="#262c38" stroke="#64748b" stroke-width="2" stroke-dasharray="4 3" />' +
          '<text x="' + cfg.x + '" y="' + (cfg.y + 5) + '" text-anchor="middle" font-size="13" opacity="0.85">🔒</text>';
      } else if (cfg.type === 'capital') {
        shapeSvg =
          '<circle class="castle-body" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + r + '" fill="' + (isChampCapital ? '#e8b93c' : fillColor) + '" stroke="' + (isChampCapital ? '#fff4b8' : '#fff4cc') + '" stroke-width="' + (isChampCapital ? '3.5' : '2.5') + '" />' +
          '<text x="' + cfg.x + '" y="' + (cfg.y + 5) + '" text-anchor="middle" font-size="14">' + (isChampCapital ? '🏛️' : '🏰') + '</text>';
      } else if (cfg.type === 'grand') {
        shapeSvg =
          '<circle cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 5) + '" fill="none" stroke="rgba(232,190,89,0.45)" stroke-width="1.5" />' +
          '<circle class="castle-body" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + r + '" fill="' + fillColor + '" stroke="#f5d276" stroke-width="2.2" />' +
          '<text x="' + cfg.x + '" y="' + (cfg.y + 5) + '" text-anchor="middle" font-size="13">👑</text>';
      } else {
        const isNeutralStarter = !owner && !!cfg.isStarterSmall;
        shapeSvg =
          '<circle class="castle-body" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + r + '" fill="' + fillColor + '" stroke="' + (isNeutralStarter ? '#6ee7b7' : '#cbd5e1') + '" stroke-width="' + (isNeutralStarter ? '2.2' : '1.4') + '" />' +
          '<text x="' + cfg.x + '" y="' + (cfg.y + 4) + '" text-anchor="middle" font-size="10">' + (isNeutralStarter ? '🌱' : '🏯') + '</text>';
      }

      const attackableRingSvg = isAttackable && !isSelected
        ? '<circle cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 5) + '" fill="none" stroke="' + (ownerRaid.active ? 'rgba(248,113,113,0.85)' : 'rgba(110,231,183,0.75)') + '" stroke-width="1.8" stroke-dasharray="3 3" />'
        : '';

      // '제국에 도전한 자' 불꽃/깃발 + 성벽 보호막 + 반제국 연합 레이드 표시
      let challengerSvg = '';
      if (chalRem > 0) {
        challengerSvg =
          '<g>' +
            '<rect x="' + (cfg.x - 32) + '" y="' + (cfg.y - r - 23) + '" width="64" height="17" rx="8" fill="rgba(180,46,16,0.92)" stroke="#ffb454" stroke-width="1.2" />' +
            '<text x="' + cfg.x + '" y="' + (cfg.y - r - 11) + '" text-anchor="middle" fill="#fff2cf" font-size="9.5" font-weight="700">🔥🚩 ' + fmtMinSec(chalRem) + '</text>' +
          '</g>';
      } else if (shieldRem > 0) {
        challengerSvg =
          '<g>' +
            '<circle cx="' + (cfg.x + r - 2) + '" cy="' + (cfg.y - r + 2) + '" r="8" fill="rgba(26,74,132,0.95)" stroke="#7cc8ff" stroke-width="1.2" />' +
            '<text x="' + (cfg.x + r - 2) + '" y="' + (cfg.y - r + 5) + '" text-anchor="middle" font-size="9">🛡️</text>' +
          '</g>';
      } else if (ownerRaid.active && owner.id !== myUid) {
        challengerSvg =
          '<g>' +
            '<circle cx="' + (cfg.x + r - 2) + '" cy="' + (cfg.y - r + 2) + '" r="8" fill="rgba(185,28,28,0.95)" stroke="#fca5a5" stroke-width="1.2" />' +
            '<text x="' + (cfg.x + r - 2) + '" y="' + (cfg.y - r + 5) + '" text-anchor="middle" font-size="9">🔥</text>' +
          '</g>';
      }

      const isReinforced = PTE.Engine.isCastleWallReinforced(state, cfg.id);
      const wallBadgeSvg = isReinforced
        ? '<g>' +
            '<circle cx="' + (cfg.x - r + 2) + '" cy="' + (cfg.y - r + 2) + '" r="8" fill="rgba(180,83,9,0.95)" stroke="#fcd34d" stroke-width="1.2" />' +
            '<text x="' + (cfg.x - r + 2) + '" y="' + (cfg.y - r + 5) + '" text-anchor="middle" font-size="9">🧱</text>' +
          '</g>'
        : '';

      const selRing = isSelected
        ? '<circle class="castle-selected-ring" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + (r + 8) + '" />'
        : '';

      const labelY = cfg.y + r + 13;
      const baseShort = isEmptyCap
        ? '빈 본성'
        : (cfg.type === 'capital' && owner && owner.id === state.myUid
          ? escapeHtml(castleName) + ' (나)'
          : escapeHtml(castleName));
      const shortName = (isChampCapital ? '👑 ' : '') + baseShort;

      nodesSvg +=
        '<g class="castle-node ' + (isEmptyCap ? 'is-empty-capital' : '') + '" data-castle-id="' + cfg.id + '">' +
          '<circle class="castle-hit-area" cx="' + cfg.x + '" cy="' + cfg.y + '" r="' + Math.max(26, r + 12) + '" />' +
          champAuraSvg +
          attackableRingSvg +
          selRing +
          shapeSvg +
          challengerSvg +
          wallBadgeSvg +
          '<text x="' + cfg.x + '" y="' + labelY + '" text-anchor="middle" fill="' +
            (isEmptyCap ? '#8a94a6' : (isChampCapital ? '#fff0a6' : (cfg.type === 'grand' ? '#ffe08a' : (owner && owner.id === state.myUid ? '#ffd770' : '#cfd6e3')))) +
            '" font-size="' + (cfg.type === 'small' ? '9.5' : '11') + '" font-weight="' + (cfg.type === 'small' || isEmptyCap ? '500' : '700') + '" ' +
            'paint-order="stroke" stroke="#0b0d12" stroke-width="3">' +
            shortName +
          '</text>' +
        '</g>';
    });

    const zoomPct = Math.round(getEffectiveMapZoom() * 100);
    return (
      '<svg class="continent-svg" style="width:' + zoomPct + '%;" viewBox="0 0 1000 640" xmlns="http://www.w3.org/2000/svg">' +
        '<defs>' +
          '<radialGradient id="landGrad" cx="50%" cy="50%" r="55%">' +
            '<stop offset="0%" stop-color="#2c2924" />' +
            '<stop offset="65%" stop-color="#1d212b" />' +
            '<stop offset="100%" stop-color="#131722" />' +
          '</radialGradient>' +
          '<radialGradient id="champGlow" cx="50%" cy="50%" r="50%">' +
            '<stop offset="0%" stop-color="rgba(255,220,100,0.65)" />' +
            '<stop offset="65%" stop-color="rgba(232,175,55,0.22)" />' +
            '<stop offset="100%" stop-color="rgba(232,175,55,0)" />' +
          '</radialGradient>' +
        '</defs>' +
        '<path d="M 110,120 Q 280,22 500,20 Q 730,22 890,115 Q 980,230 965,330 Q 960,460 870,545 Q 700,622 500,620 Q 290,620 130,540 Q 32,450 38,320 Q 42,205 110,120 Z" ' +
          'fill="url(#landGrad)" stroke="rgba(180,145,75,0.4)" stroke-width="2.5" />' +
        '<ellipse cx="500" cy="320" rx="175" ry="125" fill="rgba(217,178,82,0.05)" stroke="rgba(217,178,82,0.22)" stroke-width="1.5" stroke-dasharray="6 4" />' +
        '<text x="500" y="325" text-anchor="middle" fill="rgba(232,190,89,0.22)" font-family="Noto Serif KR, serif" font-size="16" font-weight="900" letter-spacing="4">중앙 황실령</text>' +
        edgesSvg +
        nodesSvg +
      '</svg>'
    );
  }

  function renderMapTab(state) {
    const container = document.getElementById('view-map');
    const prevViewport = container ? container.querySelector('.map-viewport') : null;
    const prevScrollLeft = prevViewport ? prevViewport.scrollLeft : 0;
    const prevScrollTop = prevViewport ? prevViewport.scrollTop : 0;
    const selectedCfg = PTE.Engine.getCastleConfig(uiState.selectedCastleId) || PTE.Config.CASTLES_MAP[8];
    const selectedName = PTE.Engine.getCastleName(state, selectedCfg.id);
    const rt = state.castles[selectedCfg.id];
    const owner = rt.ownerId ? state.lords[rt.ownerId] : null;
    const isEmptyCap = selectedCfg.type === 'capital' && !owner;
    const typeInfo = PTE.Config.CASTLE_TYPES[selectedCfg.type];
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const playerPower = player ? PTE.Engine.computeArmyPower(player, false, state) : 0;
    const playerTroopsTotal = player ? PTE.Engine.getTotalTroops(player.troops) : 0;
    const animOn = !!(state.settings && state.settings.showBattleAnim);
    const isFinalDay = PTE.Engine.isFinalDayDoubleScore(state);
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const chalRem = PTE.Engine.getChallengerBuffRemainingSec(state, selectedCfg.id);
    const shieldRem = PTE.Engine.getCastleShieldRemainingSec(state, selectedCfg.id);

    const ownerIsChamp = owner && PTE.Engine.isPrevChampion(state, owner.id);
    const ownerDisplay = isEmptyCap
      ? '<span class="text-muted">🔒 빈 본성 (미입주 · 불가침)</span>'
      : (owner
        ? '<span class="lord-dot" style="background:' + owner.color + '"></span>' +
          '<span class="' + (ownerIsChamp ? 'champion-name-badge' : '') + '">' +
          (ownerIsChamp ? '👑 ' : '') + escapeHtml(owner.name || '미설정') + '</span>' +
          (owner.kingdomName ? ' <small class="text-gold">(' + escapeHtml(owner.kingdomName) + ')</small>' : '')
        : '중립 수비대');

    const baseScoreHr = PTE.Config.SEASON_CONFIG.territoryScorePerHour[selectedCfg.type] || 0;
    const effScoreHr = baseScoreHr * (isFinalDay ? 2 : 1);

    let challengerNoteHtml = '';
    if (chalRem > 0) {
      challengerNoteHtml =
        '<div class="challenger-box">' +
          '🔥 <b>[제국에 도전한 자] 발동 중!</b><br/>' +
          '해당 영토 세금 <b>2배</b> 적용 중 · 남은 시간 <b>' + fmtMinSec(chalRem) + '</b>' +
        '</div>';
    } else if (typeInfo.captureable && ownerIsChamp && owner.id !== myUid) {
      challengerNoteHtml =
        '<div class="challenger-box">' +
          '👑 <b>직전 시즌 [제국의 황제] 소유 영토!</b><br/>' +
          '공성전으로 탈취 시 1시간 동안 세금 <b>2배</b> [제국에 도전한 자] 버프가 발동됩니다.' +
        '</div>';
    }

    let shieldNoteHtml = '';
    if (shieldRem > 0) {
      shieldNoteHtml =
        '<div class="shield-box">' +
          '🛡️ <b>점령 보호막 발동 중!</b> · 남은 시간 <b>' + fmtTime(shieldRem) + '</b> (보호막 종료 전 공격 불가)' +
        '</div>';
    }

    // 반제국 연합 레이드 상태 배너 (방어자가 중앙 황실 성채 2개 이상 보유 시)
    const ownerRaidInfo = typeInfo.captureable && owner
      ? PTE.Engine.getAntiEmpireRaidInfo(state, owner.id, selectedCfg.id)
      : { active: false };
    let raidNoteHtml = '';
    if (ownerRaidInfo.active) {
      if (owner.id !== myUid) {
        raidNoteHtml =
          '<div class="challenger-box" style="border-color:rgba(248,113,113,0.6);background:rgba(127,29,29,0.32);">' +
            '🔥⚔️ <b>[' + escapeHtml(ownerRaidInfo.name) + ' ' + ownerRaidInfo.stage + '단계]</b> 발동 중! <small>(상대 황실 성채 ' + ownerRaidInfo.grandCount + '개 보유)</small><br/>' +
            '· 공격 시 아군 전투력 <b class="text-emerald">+' + ownerRaidInfo.attackerStatBuffPct + '%</b> 버프 · 상대 신규 보호막 <b>-' + ownerRaidInfo.shieldReductionPct + '%</b><br/>' +
            '· 탈환 성공 시 추가 현상금 <b class="text-gold">+' + fmt(ownerRaidInfo.bountyGold) + ' G</b> 지급!' +
          '</div>';
      } else {
        raidNoteHtml =
          '<div class="shield-box" style="border-color:rgba(245,158,11,0.55);background:rgba(120,53,15,0.28);">' +
            '⚠️ <b>[' + escapeHtml(ownerRaidInfo.name) + ' ' + ownerRaidInfo.stage + '단계] 견제 대상</b> (황실 성채 ' + ownerRaidInfo.grandCount + '개 보유)<br/>' +
            '· 신규 점령 보호시간 <b>-' + ownerRaidInfo.shieldReductionPct + '%</b> 단축 · 적 공격 시 공격자 전투력 <b>+' + ownerRaidInfo.attackerStatBuffPct + '%</b> 버프 적용' +
          '</div>';
      }
    }

    let defenderHtml = '';
    let actionBtnHtml = '';

    if (isEmptyCap) {
      defenderHtml =
        '<div class="info-box" style="margin-top:8px;">' +
          '<div class="info-label">빈 본성 (불가침 구역)</div>' +
          '<div class="info-value text-sub" style="font-size:13px;">🔒 아직 영주가 입주하지 않은 빈 본성입니다.<br/><small class="text-muted">새로운 친구가 로그인하면 이 자리에 건국할 수 있으며, 다른 영주는 절대로 공격하거나 침범할 수 없습니다.</small></div>' +
        '</div>';
      actionBtnHtml = '<button class="btn" disabled style="width:100%;margin-top:10px;">🔒 빈 본성은 불가침 구역입니다</button>';
    } else if (!typeInfo.captureable) {
      defenderHtml =
        '<div class="info-box" style="margin-top:8px;">' +
          '<div class="info-label">보호 상태</div>' +
          '<div class="info-value text-gold">🛡️ 본성은 절대 점령 불가' + (ownerIsChamp ? ' · 👑 제국의 황제 황금 본성' : '') + '</div>' +
        '</div>';
      actionBtnHtml = '<button class="btn" disabled style="width:100%;margin-top:10px;">본성은 공격할 수 없습니다</button>';
    } else {
      const intel = PTE.Engine.getCastleScoutIntel(state, selectedCfg.id, myUid);
      const defSide = intel.defSide;
      const defPower = PTE.Engine.computeSidePower(defSide);
      let effectivePlayerPower = playerPower;
      if (player && ownerRaidInfo.active && owner && owner.id !== myUid) {
        const buffedStats = PTE.Engine.applyRaidBuffToAllUnitStats(PTE.Engine.computeAllUnitStats(player, state), ownerRaidInfo.attackerStatBuffPct);
        effectivePlayerPower = PTE.Engine.computeSidePower({ troops: player.troops, stats: buffedStats });
      }
      const isAdjacent = !!(myUid && PTE.Engine.isCastleAdjacentToLord(state, myUid, selectedCfg.id));
      const ratioTag = !player
        ? '<span class="badge">관전</span>'
        : (effectivePlayerPower >= defPower * 1.1
          ? '<span class="badge badge-emerald">우세 예상</span>'
          : effectivePlayerPower >= defPower * 0.85
            ? '<span class="badge badge-gold">접전 예상</span>'
            : '<span class="badge badge-crimson">열세 주의</span>');

      let troopIntelHtml = '';
      if (intel.mode === 'none') {
        const totalDef = PTE.Engine.getTotalTroops(defSide.troops);
        troopIntelHtml =
          '<div class="info-box" style="margin-top:8px;font-size:12px;color:var(--text-sub);text-align:center;">' +
            '🔭 <b>병종 구성 비공개</b> (추정 총 병력 약 ' + totalDef + '명)<br/>' +
            '<small class="text-muted">[연구소 → 전투 · 병종 → 정찰망 구축] 연구 시 적 병종 비율이 공개됩니다.</small>' +
          '</div>';
      } else if (intel.mode === 'primary') {
        const pCfg = PTE.Config.UNIT_TYPES[intel.primaryUnit];
        troopIntelHtml =
          '<div class="troop-mini-row">' +
            '<div class="troop-chip">🔭 정찰망 Lv.' + intel.scoutLv + ' · 주력 병종: <b class="text-gold">' + pCfg.icon + ' ' + pCfg.name + ' 중심</b> (세부 비율 미확인)</div>' +
          '</div>';
      } else if (intel.mode === 'approx') {
        troopIntelHtml =
          '<div class="troop-mini-row">' +
            '<div class="troop-chip">🛡️ 보병 <b>~' + intel.approxRatios.infantry + '%</b></div>' +
            '<div class="troop-chip">🐎 기병 <b>~' + intel.approxRatios.cavalry + '%</b></div>' +
            '<div class="troop-chip">🏹 궁병 <b>~' + intel.approxRatios.archer + '%</b></div>' +
          '</div>';
      } else {
        troopIntelHtml =
          '<div class="troop-mini-row">' +
            '<div class="troop-chip">🛡️ 보병 <b>' + defSide.troops.infantry + '명</b> <small class="text-sub">(' + intel.exactRatios.infantry + '%)</small></div>' +
            '<div class="troop-chip">🐎 기병 <b>' + defSide.troops.cavalry + '명</b> <small class="text-sub">(' + intel.exactRatios.cavalry + '%)</small></div>' +
            '<div class="troop-chip">🏹 궁병 <b>' + defSide.troops.archer + '명</b> <small class="text-sub">(' + intel.exactRatios.archer + '%)</small></div>' +
          '</div>';
      }

      const raidPowerNote = (player && ownerRaidInfo.active && owner && owner.id !== myUid)
        ? ' <span class="text-emerald" style="font-size:12px;">(레이드 적용 내 전투력 ' + fmt(effectivePlayerPower) + ')</span>'
        : (player ? ' <span class="text-sub" style="font-size:12px;">(내 전투력 ' + fmt(playerPower) + ')</span>' : '');

      const isWallReinforced = PTE.Engine.isCastleWallReinforced(state, selectedCfg.id);
      const wallStatusBanner = isWallReinforced
        ? '<div class="info-box" style="margin-top:8px;border-color:rgba(251,191,36,0.55);background:rgba(120,53,15,0.28);font-size:12px;">' +
            '🧱 <b class="text-gold">성벽 보강재 가동 중 (오늘 23:59까지)</b><br/>' +
            '<span class="text-sub">방어전 1회 발동: 수비군 체력 +55% · 방어력 +35% · 적 투석기 포격(12%) 완전 방어</span>' +
          '</div>'
        : '';

      defenderHtml =
        wallStatusBanner +
        '<div class="info-box" style="margin-top:8px;">' +
          '<div class="info-label" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<span>수비군: ' + escapeHtml(defSide.name) + '</span>' + ratioTag +
          '</div>' +
          (defSide.isNeutral && selectedCfg.isStarterSmall
            ? '<div style="font-size:11.5px;color:var(--emerald);margin:4px 0 2px;">🌱 초반 입문 관문 · 구리 초반 장비 3~4부위로 1회 공격 점령 가능!</div>'
            : '') +
          '<div class="info-value">예상 전투력: <span class="text-crimson">' + fmt(defPower) + '</span>' + raidPowerNote + '</div>' +
          troopIntelHtml +
        '</div>';

      if (state.isSpectator || !player) {
        actionBtnHtml = '<button class="btn" disabled style="width:100%;margin-top:10px;">👁️ 관전 모드 — 실시간 관람 중</button>';
      } else if (isOffseason) {
        actionBtnHtml = '<button class="btn" disabled style="width:100%;margin-top:10px;">🌙 오프시즌 중 — 월요일 08:00 개막 후 공성 가능</button>';
      } else if (rt.ownerId === myUid) {
        const curDefTotal = PTE.Engine.getTotalTroops(defSide.troops);
        const tgtDefTotal = defSide.targetTroops ? PTE.Engine.getTotalTroops(defSide.targetTroops) : curDefTotal;
        const myWs = PTE.Engine.syncSiegeWorkshopDaily(player);
        const wallStock = (myWs && myWs.stock && myWs.stock.wall_reinforce) || 0;
        const wallInstallBtn = isWallReinforced
          ? '<button type="button" class="btn btn-sm" disabled style="width:100%;margin-top:6px;">🧱 성벽 보강재 가동 중 (오늘 23:59까지 · 1회 방어)</button>'
          : (wallStock > 0
            ? '<button type="button" class="btn btn-emerald btn-sm" data-action="install-wall-reinforce" data-castle-id="' + selectedCfg.id + '" style="width:100%;margin-top:6px;">🧱 성벽 보강재 설치하기 (당일 보유 ' + wallStock + '개)</button>'
            : '<button type="button" class="btn btn-sm" data-action="open-forge-subtab" data-subtab="siege" style="width:100%;margin-top:6px;">🧱 성벽 보강재 제작하러 가기 (10분 · 공성 공방)</button>');
        actionBtnHtml =
          '<div class="info-box" style="margin-top:8px;font-size:12px;display:flex;justify-content:space-between;align-items:center;">' +
            '<span>✓ 아군 점령 영토 (세금·패권 점수 누적 중)</span>' +
            '<b class="text-emerald">주둔 ' + fmt(curDefTotal) + ' / 목표 ' + fmt(tgtDefTotal) + '명</b>' +
          '</div>' +
          '<button type="button" class="btn btn-gold" data-action="open-defense-castle" data-castle-id="' + selectedCfg.id + '" style="width:100%;margin-top:8px;">🛡️ 수비 편성하기</button>' +
          wallInstallBtn;
      } else if (!isAdjacent) {
        const linkedNames = selectedCfg.neighbors.map(function (nId) { return PTE.Engine.getCastleName(state, nId); }).join(', ');
        actionBtnHtml =
          '<div class="info-box" style="margin-top:8px;font-size:12px;color:var(--text-sub);">' +
            '🔒 <b>인접 영토 연결 필요</b> — 아군 영토와 선으로 직접 연결된 성만 공격할 수 있습니다.<br/>' +
            '<small class="text-muted">연결 거점: ' + escapeHtml(linkedNames) + '</small>' +
          '</div>' +
          '<button class="btn" disabled style="width:100%;margin-top:8px;">🔒 인접 영토와 연결되지 않음 (공격 불가)</button>';
      } else if (shieldRem > 0) {
        actionBtnHtml = '<button class="btn" disabled style="width:100%;margin-top:10px;">🛡️ 점령 보호막 발동 중 (' + fmtTime(shieldRem) + ' 남음)</button>';
      } else if (playerTroopsTotal <= 0) {
        actionBtnHtml =
          '<button class="btn btn-gold" data-nav-jump="barracks" style="width:100%;margin-top:10px;">병력 전멸 — 훈련소에서 충전하기</button>';
      } else {
        const myWs = PTE.Engine.syncSiegeWorkshopDaily(player);
        const catStock = (myWs && myWs.stock && myWs.stock.catapult) || 0;
        if (catStock <= 0) uiState.useCatapultNextAttack = false;
        const catapultBoxHtml =
          '<div class="catapult-toggle-box">' +
            '<label class="catapult-toggle-label">' +
              '<input type="checkbox" data-toggle-catapult="true" ' + (uiState.useCatapultNextAttack && catStock > 0 ? 'checked' : '') + ' ' + (catStock <= 0 ? 'disabled' : '') + ' />' +
              '<span>💣 <b>공성용 투석기 투입</b> (공격력 +18% · 선제 포격 -12%)</span>' +
            '</label>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:4px;font-size:11.5px;">' +
              '<span class="' + (catStock > 0 ? 'text-gold' : 'text-muted') + '">당일 보유: <b>' + catStock + '개</b> (오늘 23:59 만료)</span>' +
              '<button type="button" class="btn btn-xs" data-action="open-forge-subtab" data-subtab="siege">공성 공방 →</button>' +
            '</div>' +
          '</div>';
        actionBtnHtml =
          catapultBoxHtml +
          '<div class="launch-anim-row">' +
            '<span class="text-sub" style="font-size:12px;">공성전 전투 연출</span>' +
            buildAnimSwitchHtml(animOn, '애니메이션 ' + (animOn ? 'ON' : 'OFF')) +
          '</div>' +
          '<button class="btn btn-crimson" data-action="attack-castle" data-castle-id="' + selectedCfg.id + '" style="width:100%;margin-top:8px;">' +
            (ownerRaidInfo.active ? '🔥⚔️ [반제국 연합 레이드] ' : '⚔️ ') +
            (uiState.useCatapultNextAttack && catStock > 0 ? '💣 ' : '') +
            '[' + escapeHtml(selectedName) + '] 공성전 출정</button>';
      }
    }

    // 실시간 확장 랭킹판: 실제 참여 플레이어만 표시 (빈 본성 제외)
    const rankings = PTE.Engine.getLordRankings(state);
    let rankRows = '';
    if (rankings.length === 0) {
      rankRows = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px;">아직 건국한 영주가 없습니다.</td></tr>';
    } else {
      rankings.forEach(function (r, idx) {
        const isMe = r.lord.id === myUid;
        const champMark = r.isPrevChampion ? '👑 ' : '';
        const displayName =
          '<span class="' + (r.isPrevChampion ? 'champion-name-badge' : '') + '">' +
            champMark + escapeHtml(r.lord.name || '미설정') +
          '</span>' +
          (r.lord.kingdomName
            ? ' <small class="' + (isMe ? 'text-gold' : 'text-sub') + '">[' + escapeHtml(r.lord.kingdomName) + ']</small>'
            : '');
        const rowClasses = (isMe ? 'is-player ' : '') + (r.isPrevChampion ? 'is-champion' : '');
        rankRows +=
          '<tr class="' + rowClasses.trim() + '">' +
            '<td><b>' + (idx + 1) + '</b></td>' +
            '<td><span class="lord-dot" style="background:' + r.lord.color + '"></span>' + displayName + '</td>' +
            '<td class="text-gold"><b>' + fmt(r.totalScore) + '</b></td>' +
            '<td>' + fmt(r.territoryScore) + '</td>' +
            '<td>' + fmt(r.mineScore) + '</td>' +
            '<td>' + r.totalCastles + '</td>' +
          '</tr>';
      });
    }

    let chronHtml = '';
    if (!state.chronicle || state.chronicle.length === 0) {
      chronHtml = '<div class="chronicle-item">아직 기록된 대륙 속보가 없습니다.</div>';
    } else {
      state.chronicle.slice(0, 18).forEach(function (ev) {
        chronHtml += '<div class="chronicle-item ' + ev.type + '">' + escapeHtml(ev.text) + '</div>';
      });
    }

    const displayTax = isEmptyCap ? 0 : (typeInfo.taxPerTick * (chalRem > 0 ? PTE.Config.SEASON_CONFIG.challengerTaxMultiplier : 1));
    const taxUnitLabel = PTE.Config.TAX_TICK_SECONDS === 60 ? '/분' : '/' + PTE.Config.TAX_TICK_SECONDS + '초';

    const zoomPct = Math.round(getEffectiveMapZoom() * 100);
    const isZoomed = zoomPct > 100;
    container.innerHTML =
      '<div class="map-layout">' +
        '<div class="map-stage-wrap">' +
          '<div class="map-legend">' +
            '<span class="legend-item">🏰 본성 (점령 불가)</span>' +
            '<span class="legend-item">🌱 입문 관문</span>' +
            '<span class="legend-item">🏯 관문 (10점/시)</span>' +
            '<span class="legend-item">👑 황실 성채 (30점/시 · 4곳 상호연결)</span>' +
            '<span class="legend-item">🔗 인접 영토만 공격 가능</span>' +
            '<span class="legend-item">🔥 반제국 연합 레이드 (황실 2성+)</span>' +
            (isFinalDay ? '<span class="badge badge-crimson">🔥 결전의 날 (목 23:00~금 23:00) 영토 점수 2배!</span>' : '') +
          '</div>' +
          '<div class="map-zoom-toolbar">' +
            '<span class="text-sub" style="font-size:11.5px;">' +
              (isZoomed ? '👆 성 터치 상세 확인 · 드래그로 지도 이동' : '👆 성 터치 상세 확인 · ＋ 버튼으로 확대') +
            '</span>' +
            '<div class="map-zoom-btns">' +
              '<button type="button" class="btn btn-xs" data-action="map-zoom-out" aria-label="지도 축소" ' + (!isZoomed ? 'disabled' : '') + '>－</button>' +
              '<span class="map-zoom-label">' + zoomPct + '%</span>' +
              '<button type="button" class="btn btn-xs" data-action="map-zoom-in" aria-label="지도 확대">＋</button>' +
              '<button type="button" class="btn btn-xs" data-action="map-zoom-reset">리셋</button>' +
            '</div>' +
          '</div>' +
          '<div class="map-viewport ' + (isZoomed ? 'is-zoomed' : '') + '">' + renderMapSvg(state) + '</div>' +
        '</div>' +

        '<div class="map-sidebar">' +
          '<div class="panel panel-gold">' +
            '<h3 class="panel-title">' +
              '<span>' + escapeHtml(selectedName) + '</span>' +
              '<span style="display:flex;align-items:center;gap:5px;">' +
                (!owner && selectedCfg.isStarterSmall ? '<span class="badge badge-emerald">🌱 입문 추천</span>' : '') +
                '<span class="badge badge-gold">' + (isEmptyCap ? '빈 본성' : typeInfo.label) + '</span>' +
              '</span>' +
            '</h3>' +
            '<div class="castle-info-grid">' +
              '<div class="info-box">' +
                '<div class="info-label">현재 점령 영주</div>' +
                '<div class="info-value">' + ownerDisplay + '</div>' +
              '</div>' +
              '<div class="info-box">' +
                '<div class="info-label">세금 / 패권 점수</div>' +
                '<div class="info-value text-gold">' + (isEmptyCap ? '미입주' : ('+' + displayTax + 'G' + taxUnitLabel + ' · ' + effScoreHr + '점/시')) + '</div>' +
              '</div>' +
            '</div>' +
            challengerNoteHtml +
            raidNoteHtml +
            shieldNoteHtml +
            defenderHtml +
            actionBtnHtml +
          '</div>' +

          '<div class="panel">' +
            '<h3 class="panel-title"><span>👑 제' + state.season.number + '시즌 통합 랭킹 (' + rankings.length + '/8)</span><span class="badge">영토 주력 · 광산 보조</span></h3>' +
            '<div class="table-scroll-wrap">' +
              '<table class="ranking-table">' +
                '<thead><tr><th>#</th><th>영주</th><th>통합</th><th>영토</th><th>광산</th><th>성</th></tr></thead>' +
                '<tbody>' + rankRows + '</tbody>' +
              '</table>' +
            '</div>' +
            '<div class="score-guide-note">' +
              '📊 <b>통합 점수 안내</b>: 영토 패권(소형 10점/시 · 대형 30점/시 · 결전의 날 2배) + 광산 보조 점수(구리 5 ~ 오리하르콘 60점/층 · 160층 만점 <b>4,300점</b>)' +
            '</div>' +
          '</div>' +

          '<div class="panel">' +
            '<h3 class="panel-title"><span>📣 실시간 대륙 속보</span><span class="badge">최근 30건</span></h3>' +
            '<div class="chronicle-list">' + chronHtml + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    if (isZoomed && (prevScrollLeft || prevScrollTop)) {
      const nextViewport = container.querySelector('.map-viewport');
      if (nextViewport) {
        nextViewport.scrollLeft = prevScrollLeft;
        nextViewport.scrollTop = prevScrollTop;
      }
    }
  }

  // ========================
  // 3. 탭 2: 훈련소
  // ========================

  function renderBarracksTab(state) {
    const container = document.getElementById('view-barracks');
    const player = PTE.Engine.getMyLord(state);
    if (!player) {
      container.innerHTML = renderSpectatorTabPlaceholder('훈련소');
      return;
    }
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const maxTroops = PTE.Engine.getLordMaxTroops(player);
    const curTroops = PTE.Engine.getTotalTroops(player.troops);
    const dailyGrant = PTE.Engine.getLordDailyChargeGrant(player);
    const maxStoredCharges = PTE.Engine.getLordMaxStoredCharges(player);
    const next08Sec = PTE.Engine.getSecondsUntilNextDaily08Kst(state);
    const counterBonusPct = Math.round(PTE.Engine.getLordCounterBonus(player) * 100);
    const isMaxLv = player.barracksLevel >= PTE.Config.BARRACKS_CONFIG.maxLevel;
    const upgCost = PTE.Config.BARRACKS_CONFIG.upgradeCost(player.barracksLevel);

    const ratio = uiState.draftRatio || player.formationRatio;
    const previewDist = PTE.Engine.distributeTroops(maxTroops, ratio);
    const allStats = PTE.Engine.computeAllUnitStats(player, state);

    let slidersHtml = '';
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const cfg = PTE.Config.UNIT_TYPES[u];
      const pct = ratio[u];
      slidersHtml +=
        '<div class="unit-slider-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
            '<b>' + cfg.icon + ' ' + cfg.name + '</b>' +
            '<div style="display:flex;align-items:center;gap:4px;">' +
              '<input type="number" inputmode="numeric" pattern="[0-9]*" class="defense-num-input" style="width:66px;" min="0" max="100" value="' + pct + '" data-ratio-slider="' + u + '" />' +
              '<span class="badge badge-gold">%</span>' +
            '</div>' +
          '</div>' +
          '<input type="range" min="0" max="100" step="1" value="' + pct + '" data-ratio-slider="' + u + '" />' +
          '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-sub);">' +
            '<span>최대 편성: <b class="text-gold">' + previewDist[u] + '명</b></span>' +
            '<span>현재 생존: <b>' + player.troops[u] + '명</b></span>' +
          '</div>' +
        '</div>';
    });

    let unitCardsHtml = '';
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const cfg = PTE.Config.UNIT_TYPES[u];
      const st = allStats[u];
      const counterName = PTE.Config.UNIT_TYPES[cfg.counters].name;
      const defHighlight = u === 'cavalry' ? 'text-gold' : 'text-emerald';
      let specRow = '';
      if (u === 'infantry') {
        specRow = '<div class="stat-row"><span>방패 숙련 (반격)</span><b class="text-gold">' +
          (st.counterAttackPct > 0 ? '블럭 시 ' + st.counterAttackPct + '% 반격 (상한 ' + st.blockCap + '%)' : '미연구 (상한 50%)') + '</b></div>';
      } else if (u === 'cavalry') {
        specRow = '<div class="stat-row"><span>중갑 기마술 (돌격)</span><b class="text-gold">' +
          (st.firstChargeBonusPct > 0 ? '첫 타격 +' + st.firstChargeBonusPct + '% (감소 상한 ' + st.defReductionCap + '%)' : '미연구 (감소 상한 60%)') + '</b></div>';
      } else {
        specRow = '<div class="stat-row"><span>속사 숙련</span><b class="text-gold">공속 +' + ((player.research.archerRapid || 0) * 4) + '% · 더블 +' + (player.research.archerRapid || 0) + '%p</b></div>';
      }

      unitCardsHtml +=
        '<div class="panel">' +
          '<h3 class="panel-title">' +
            '<span>' + cfg.icon + ' ' + cfg.name + ' <small class="text-sub">(' + cfg.role + ')</small></span>' +
            '<span class="badge badge-gold">1인 전투력 ' + fmt(st.unitPower) + '</span>' +
          '</h3>' +
          '<div style="font-size:12px;color:var(--text-sub);margin-bottom:8px;">상성 유리: <b class="text-emerald">' + counterName + ' (+' + counterBonusPct + '%)</b> · 보조장비: <b>' + cfg.subSlotName + ' (' + cfg.subStatLabel + ')</b></div>' +
          '<div class="stat-row"><span>공격력</span><b>' + fmt(st.atk) + ' <small class="text-sub">(+' + st.atkPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>체력 (방어구 4종 반영)</span><b>' + fmt(st.hp) + ' <small class="text-sub">(+' + st.hpPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>방어력</span><b>' + fmt(st.def) + '</b></div>' +
          '<div class="stat-row" title="방어력 / (방어력 + 적 공격력 × 1.5)">' +
            '<span>예상 피해 감소율 <small class="text-muted">(동급 ATK 기준)</small></span>' +
            '<b class="' + defHighlight + '">-' + st.estDefReductionPct + '% <small class="text-muted">/ 최대 ' + st.defReductionCap + '%</small></b>' +
          '</div>' +
          '<div class="stat-row"><span>공격속도</span><b>' + st.atkSpeed + ' <small class="text-sub">(+' + st.atkSpeedPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>블럭 / 회피</span><b>' + st.blockRate + '% / ' + st.evasion + '%</b></div>' +
          '<div class="stat-row"><span>치명타 / 더블</span><b>' + st.critRate + '% / ' + st.doubleAttack + '%</b></div>' +
          '<div class="stat-row"><span>흡혈 / 턴회복</span><b>' + st.lifestealPct + '% / ' + st.regenPct + '%</b></div>' +
          specRow +
        '</div>';
    });

    container.innerHTML =
      buildMobileArmySubtabsHtml('barracks') +
      '<div class="barracks-top-grid">' +
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>🏛️ 훈련소 증축</span><span class="badge badge-gold">Lv.' + player.barracksLevel + ' / ' + PTE.Config.BARRACKS_CONFIG.maxLevel + '</span></h3>' +
          '<div class="info-box">' +
            '<div class="info-label">최대 보유 병력</div>' +
            '<div class="info-value text-gold">' + maxTroops + '명' + (isMaxLv ? ' (최대)' : ' → ' + PTE.Config.BARRACKS_CONFIG.maxTroopsAt(player.barracksLevel + 1) + '명') + '</div>' +
          '</div>' +
          '<button class="btn btn-gold" data-action="upgrade-barracks" style="width:100%;margin-top:10px;" ' + (isMaxLv || player.gold < upgCost || isOffseason ? 'disabled' : '') + '>' +
            (isMaxLv ? '최대 레벨 달성' : '훈련소 업그레이드 (' + fmt(upgCost) + ' 골드)') +
          '</button>' +
        '</div>' +

        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>🎺 병력 재충원 (매일 08:00 지급)</span><span class="badge badge-emerald">' + player.dailyCharges + ' / 최대 ' + maxStoredCharges + '회</span></h3>' +
          '<div class="info-box">' +
            '<div class="info-label">다음 08:00(KST) 일괄 지급(+ ' + dailyGrant + '회)까지 · 미사용 2배 누적</div>' +
            '<div class="info-value">' + curTroops + ' / ' + maxTroops + '명 <span class="text-gold" style="font-size:12.5px;">(⏰ ' + fmtTime(next08Sec) + ')</span></div>' +
          '</div>' +
          '<button class="btn btn-emerald" data-action="recharge-troops" style="width:100%;margin-top:10px;" ' + (curTroops >= maxTroops || player.dailyCharges <= 0 || isOffseason ? 'disabled' : '') + '>' +
            (curTroops >= maxTroops ? '이미 최대 병력입니다' : '충전권 1회 소모 → 최대 병력 재충원') +
          '</button>' +
        '</div>' +

        '<div class="panel">' +
          '<h3 class="panel-title"><span>⚖️ 상성 & 방어 공식</span></h3>' +
          '<div class="rps-diagram">' +
            '<span>🛡️ 보병</span><span class="text-gold">▶</span>' +
            '<span>🐎 기병</span><span class="text-gold">▶</span>' +
            '<span>🏹 궁병</span><span class="text-gold">▶</span>' +
            '<span>🛡️ 보병</span>' +
          '</div>' +
          '<p class="text-sub" style="font-size:11.5px;margin:8px 0 0;">• 상성 유리: <b class="text-gold">피해 +' + counterBonusPct + '%</b> (상성 전술 연구 반영)<br/>• 방어 피해감소: <b>방어/(방어+공격×1.5)</b> (기본 60%, 중갑 기마술 최대 63%)</p>' +
        '</div>' +
      '</div>' +

      '<div class="panel formation-panel">' +
        '<h3 class="panel-title">' +
          '<span>📐 병력 비율 자유 편성</span>' +
          '<span class="text-sub" style="font-size:12px;">비율 합계 자동 정규화 · 생존 병력 즉시 재배치</span>' +
        '</h3>' +
        '<div class="preset-row">' +
          '<button class="btn btn-sm" data-preset="34,33,33">균형 (34/33/33)</button>' +
          '<button class="btn btn-sm" data-preset="60,20,20">🛡️ 보병 집중 (60/20/20)</button>' +
          '<button class="btn btn-sm" data-preset="20,60,20">🐎 기병 집중 (20/60/20)</button>' +
          '<button class="btn btn-sm" data-preset="20,20,60">🏹 궁병 집중 (20/20/60)</button>' +
          '<button class="btn btn-sm" data-preset="50,50,0">보병+기병 (50/50/0)</button>' +
          '<button class="btn btn-sm" data-preset="50,0,50">보병+궁병 (50/0/50)</button>' +
          '<button class="btn btn-sm" data-preset="0,50,50">기병+궁병 (0/50/50)</button>' +
        '</div>' +
        '<div class="slider-grid">' + slidersHtml + '</div>' +
      '</div>' +

      '<div class="unit-cards-grid">' + unitCardsHtml + '</div>';
  }

  // ========================
  // 4. 탭 3: 무한 광산
  // ========================

  // ========================
  // 3-2. 탭 2-B: 수비 편성 (훈련소 최대 병력 150%+ 총량 · 전략 일괄 배치 · 점령지별 배치)
  // ========================

  const DEFENSE_PLAN_STORAGE_KEY = 'pte_defense_plan_v1';
  const MAIN_RATIO_PRESETS = [30, 40, 50, 60, 70, 80, 100];

  function getDefensePlan() {
    if (!uiState.defensePlan) {
      let loaded = null;
      try {
        const raw = global.localStorage.getItem(DEFENSE_PLAN_STORAGE_KEY);
        if (raw) loaded = JSON.parse(raw);
      } catch (e) { /* ignore */ }
      uiState.defensePlan = {
        mainCastleId: loaded && typeof loaded.mainCastleId === 'string' ? loaded.mainCastleId : null,
        mainRatioPct: loaded && typeof loaded.mainRatioPct === 'number' && !isNaN(loaded.mainRatioPct)
          ? Math.max(10, Math.min(100, Math.round(loaded.mainRatioPct)))
          : 60,
        zeroCastleIds: loaded && loaded.zeroCastleIds && typeof loaded.zeroCastleIds === 'object'
          ? Object.assign({}, loaded.zeroCastleIds)
          : {}
      };
    }
    return uiState.defensePlan;
  }

  function saveDefensePlan() {
    try {
      global.localStorage.setItem(DEFENSE_PLAN_STORAGE_KEY, JSON.stringify(getDefensePlan()));
    } catch (e) { /* ignore */ }
  }

  /**
   * 정확히 합계가 total이 되는 보/기/궁 정수 분배 (Hamilton 최대잔여법 — +1 초과 버그 원천 방지)
   */
  function distributeExactTriplet(total, ratio) {
    const t = Math.max(0, Math.round(Number(total) || 0));
    if (t <= 0) return { infantry: 0, cavalry: 0, archer: 0 };
    const r = ratio || { infantry: 34, cavalry: 33, archer: 33 };
    const weights = {
      infantry: Math.max(0, Number(r.infantry) || 0),
      cavalry: Math.max(0, Number(r.cavalry) || 0),
      archer: Math.max(0, Number(r.archer) || 0)
    };
    let wSum = weights.infantry + weights.cavalry + weights.archer;
    if (wSum <= 0) {
      weights.infantry = 1;
      weights.cavalry = 1;
      weights.archer = 1;
      wSum = 3;
    }

    const out = { infantry: 0, cavalry: 0, archer: 0 };
    const rems = [];
    let assigned = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const exact = (t * weights[u]) / wSum;
      const fl = Math.floor(exact);
      out[u] = fl;
      assigned += fl;
      if (weights[u] > 0) {
        rems.push({ u: u, rem: exact - fl });
      }
    });
    rems.sort(function (a, b) { return b.rem - a.rem; });
    let leftover = t - assigned;
    for (let i = 0; i < leftover && i < rems.length; i++) {
      out[rems[i].u] += 1;
    }
    return out;
  }

  function getDefenseDraft(state, castleId) {
    const rt = state.castles[castleId];
    const saved = rt && rt.garrison && rt.garrison.target
      ? rt.garrison.target
      : { infantry: 0, cavalry: 0, archer: 0 };
    if (!uiState.defenseDrafts[castleId]) {
      uiState.defenseDrafts[castleId] = {
        infantry: saved.infantry || 0,
        cavalry: saved.cavalry || 0,
        archer: saved.archer || 0
      };
    }
    return uiState.defenseDrafts[castleId];
  }

  function clearDefenseDraft(castleId) {
    if (castleId) delete uiState.defenseDrafts[castleId];
  }

  function clearAllDefenseDrafts(keepPlan) {
    uiState.defenseDrafts = {};
    uiState.focusedDefenseCastleId = null;
    if (!keepPlan) {
      uiState.defensePlan = { mainCastleId: null, mainRatioPct: 60, zeroCastleIds: {} };
      saveDefensePlan();
    }
  }

  function pruneDefenseDrafts(state) {
    const myUid = PTE.Engine.getMyLordId(state);
    const ownedMap = {};
    if (myUid) {
      PTE.Engine.getLordOwnedCaptureableCastles(state, myUid).forEach(function (cfg) {
        ownedMap[cfg.id] = true;
      });
    }
    Object.keys(uiState.defenseDrafts).forEach(function (cId) {
      if (!ownedMap[cId]) delete uiState.defenseDrafts[cId];
    });
    const plan = getDefensePlan();
    let planChanged = false;
    if (plan.mainCastleId && !ownedMap[plan.mainCastleId]) {
      plan.mainCastleId = null;
      planChanged = true;
    }
    Object.keys(plan.zeroCastleIds || {}).forEach(function (cId) {
      if (!ownedMap[cId]) {
        delete plan.zeroCastleIds[cId];
        planChanged = true;
      }
    });
    if (planChanged) saveDefensePlan();
  }

  function getDefenseDraftTotals(state) {
    pruneDefenseDrafts(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const summary = PTE.Engine.getLordGarrisonSummary(state, myUid);
    let draftTotalTarget = 0;
    let dirtyCount = 0;
    summary.ownedCastles.forEach(function (cfg) {
      const d = getDefenseDraft(state, cfg.id);
      draftTotalTarget += PTE.Engine.getTotalTroops(d);
      if (isCastleDraftDirty(state, cfg.id)) dirtyCount++;
    });
    return {
      summary: summary,
      draftTotalTarget: draftTotalTarget,
      draftRemainingPool: Math.max(0, summary.totalLimit - draftTotalTarget),
      dirtyCount: dirtyCount
    };
  }

  function collectAllDefenseDrafts(state) {
    pruneDefenseDrafts(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const owned = myUid ? PTE.Engine.getLordOwnedCaptureableCastles(state, myUid) : [];
    const map = {};
    owned.forEach(function (cfg) {
      const d = getDefenseDraft(state, cfg.id);
      map[cfg.id] = {
        infantry: Math.max(0, Math.round(Number(d.infantry) || 0)),
        cavalry: Math.max(0, Math.round(Number(d.cavalry) || 0)),
        archer: Math.max(0, Math.round(Number(d.archer) || 0))
      };
    });
    return map;
  }

  function isCastleDraftDirty(state, castleId) {
    const rt = state.castles[castleId];
    if (!rt || !rt.garrison || !rt.garrison.target) return false;
    const d = getDefenseDraft(state, castleId);
    const s = rt.garrison.target;
    return d.infantry !== s.infantry || d.cavalry !== s.cavalry || d.archer !== s.archer;
  }

  function toggleDefenseMainCastle(state, castleId) {
    const myUid = PTE.Engine.getMyLordId(state);
    if (!myUid || !state.castles[castleId] || state.castles[castleId].ownerId !== myUid) {
      return { ok: false, msg: '아군이 점령 중인 성만 주요 거점으로 지정할 수 있습니다.' };
    }
    const plan = getDefensePlan();
    const name = PTE.Engine.getCastleName(state, castleId);
    if (plan.mainCastleId === castleId) {
      plan.mainCastleId = null;
      saveDefensePlan();
      return { ok: true, msg: '[' + name + '] 주요 거점 지정을 해제했습니다.' };
    }
    plan.mainCastleId = castleId;
    if (plan.zeroCastleIds[castleId]) {
      delete plan.zeroCastleIds[castleId];
    }
    saveDefensePlan();
    return {
      ok: true,
      msg: '⭐ [' + name + ']을(를) 주요 거점으로 지정했습니다! 비율을 선택한 뒤 [자동 균등 분배]를 눌러주세요.'
    };
  }

  function toggleDefenseZeroCastle(state, castleId) {
    const myUid = PTE.Engine.getMyLordId(state);
    if (!myUid || !state.castles[castleId] || state.castles[castleId].ownerId !== myUid) {
      return { ok: false, msg: '아군이 점령 중인 성만 수비 0 지정할 수 있습니다.' };
    }
    const plan = getDefensePlan();
    const name = PTE.Engine.getCastleName(state, castleId);
    if (plan.zeroCastleIds[castleId]) {
      delete plan.zeroCastleIds[castleId];
      saveDefensePlan();
      return { ok: true, msg: '[' + name + '] 수비 0 지정을 해제했습니다.' };
    }
    plan.zeroCastleIds[castleId] = true;
    if (plan.mainCastleId === castleId) {
      plan.mainCastleId = null;
    }
    const d = getDefenseDraft(state, castleId);
    d.infantry = 0;
    d.cavalry = 0;
    d.archer = 0;
    saveDefensePlan();
    return {
      ok: true,
      msg: '🚫 [' + name + ']을(를) 수비 0 지정했습니다. [자동 균등 분배] 후 [전체 일괄 저장]을 눌러 적용하세요.'
    };
  }

  function setDefenseMainRatioPct(pct) {
    const plan = getDefensePlan();
    plan.mainRatioPct = Math.max(10, Math.min(100, Math.round(Number(pct) || 60)));
    saveDefensePlan();
    return plan.mainRatioPct;
  }

  /**
   * 전략 일괄 배치:
   * 1) [수비 0 지정] 거점 → 0명
   * 2) [주요 거점] → 전체 수비 한도 × 선택 비율 (단, 해당 성 상한선 초과 불가)
   * 3) 설정되지 않은 나머지 영토들 → 잔여 수비 총량을 각 성 상한 내에서 균등 분배
   */
  function applyDefenseStrategicDistribute(state) {
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    if (!player || !myUid) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };

    pruneDefenseDrafts(state);
    const plan = getDefensePlan();
    const summary = PTE.Engine.getLordGarrisonSummary(state, myUid);
    const owned = summary.ownedCastles;
    if (owned.length === 0) {
      return { ok: false, msg: '분배할 점령지가 없습니다.' };
    }

    const totalLimit = summary.totalLimit;
    const zeroList = [];
    let mainCfg = null;
    const restList = [];

    owned.forEach(function (cfg) {
      if (plan.zeroCastleIds[cfg.id]) {
        zeroList.push(cfg);
      } else if (plan.mainCastleId === cfg.id) {
        mainCfg = cfg;
      } else {
        restList.push(cfg);
      }
    });

    function pickPreferredRatio(castleId) {
      const d = getDefenseDraft(state, castleId);
      if (PTE.Engine.getTotalTroops(d) > 0) return d;
      const rt = state.castles[castleId];
      if (rt && rt.garrison && rt.garrison.target && PTE.Engine.getTotalTroops(rt.garrison.target) > 0) {
        return rt.garrison.target;
      }
      return player.formationRatio || { infantry: 34, cavalry: 33, archer: 33 };
    }

    // 1) 수비 0 지정 거점 초기화
    zeroList.forEach(function (cfg) {
      uiState.defenseDrafts[cfg.id] = { infantry: 0, cavalry: 0, archer: 0 };
    });

    // 2) 주요 거점 배정 (성별 주둔 상한선 준수)
    let assignedMain = 0;
    let mainWasCapped = false;
    if (mainCfg) {
      const mainCap = PTE.Engine.getCastleGarrisonCap(player, mainCfg);
      const desired = Math.round(totalLimit * (plan.mainRatioPct / 100));
      assignedMain = Math.min(mainCap, totalLimit, Math.max(0, desired));
      mainWasCapped = desired > mainCap;
      const ratio = pickPreferredRatio(mainCfg.id);
      uiState.defenseDrafts[mainCfg.id] = distributeExactTriplet(assignedMain, ratio);
    }

    // 3) 나머지 설정 안 된 영토 균등 분배 (Water-filling으로 각 성 주둔 상한 준수)
    let remainingPool = Math.max(0, totalLimit - assignedMain);
    const restAlloc = {};
    const restCap = {};
    restList.forEach(function (cfg) {
      restAlloc[cfg.id] = 0;
      restCap[cfg.id] = PTE.Engine.getCastleGarrisonCap(player, cfg);
    });

    let active = restList.slice();
    while (remainingPool > 0 && active.length > 0) {
      const share = Math.floor(remainingPool / active.length);
      if (share <= 0) {
        for (let i = 0; i < active.length && remainingPool > 0; i++) {
          const cId = active[i].id;
          if (restAlloc[cId] < restCap[cId]) {
            restAlloc[cId] += 1;
            remainingPool -= 1;
          }
        }
        break;
      }
      const nextActive = [];
      let progress = 0;
      for (let i = 0; i < active.length; i++) {
        const cId = active[i].id;
        const room = Math.max(0, restCap[cId] - restAlloc[cId]);
        const add = Math.min(room, share);
        if (add > 0) {
          restAlloc[cId] += add;
          remainingPool -= add;
          progress += add;
        }
        if (restAlloc[cId] < restCap[cId]) {
          nextActive.push(active[i]);
        }
      }
      if (progress <= 0) break;
      active = nextActive;
    }

    let restTotalAssigned = 0;
    restList.forEach(function (cfg) {
      const ratio = pickPreferredRatio(cfg.id);
      uiState.defenseDrafts[cfg.id] = distributeExactTriplet(restAlloc[cfg.id], ratio);
      restTotalAssigned += restAlloc[cfg.id];
    });

    const parts = [];
    if (mainCfg) {
      parts.push('⭐ 주요 [' + PTE.Engine.getCastleName(state, mainCfg.id) + '] ' + fmt(assignedMain) + '명' + (mainWasCapped ? '(상한 적용)' : ''));
    }
    if (zeroList.length > 0) {
      parts.push('🚫 수비 0 지정 ' + zeroList.length + '곳');
    }
    if (restList.length > 0) {
      parts.push('⚖️ 나머지 ' + restList.length + '곳 균등 ' + fmt(restTotalAssigned) + '명');
    }

    return {
      ok: true,
      msg: '자동 분배 완료! ' + parts.join(' · ') + ' — 상단 [💾 전체 일괄 저장]을 눌러 확정하세요.'
    };
  }

  function updateDefenseDraftUnit(state, castleId, unitId, rawValue) {
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const cfg = PTE.Engine.getCastleConfig(castleId);
    if (!player || !cfg || !state.castles[castleId] || state.castles[castleId].ownerId !== myUid) {
      return { clamped: 0, wasBlocked: false, blockReason: null };
    }
    const totals = getDefenseDraftTotals(state);
    const d = getDefenseDraft(state, castleId);
    const castleCap = PTE.Engine.getCastleGarrisonCap(player, cfg);

    let otherUnitsInCastle = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      if (u !== unitId) otherUnitsInCastle += (d[u] || 0);
    });
    const thisCastleSum = otherUnitsInCastle + (d[unitId] || 0);
    const otherCastlesSum = Math.max(0, totals.draftTotalTarget - thisCastleSum);

    const maxByCastleCap = Math.max(0, castleCap - otherUnitsInCastle);
    const maxByGlobalPool = Math.max(0, totals.summary.totalLimit - otherCastlesSum - otherUnitsInCastle);
    const maxAllowed = Math.min(maxByCastleCap, maxByGlobalPool);

    const parsed = Math.max(0, Math.round(Number(rawValue) || 0));
    const clamped = Math.min(parsed, maxAllowed);
    d[unitId] = clamped;

    // 수비 0 지정된 성에 병력을 직접 입력하면 0 지정 자동 해제
    if (clamped > 0) {
      const plan = getDefensePlan();
      if (plan.zeroCastleIds[castleId]) {
        delete plan.zeroCastleIds[castleId];
        saveDefensePlan();
      }
    }

    let blockReason = null;
    if (parsed > clamped) {
      if (maxByGlobalPool < maxByCastleCap) {
        blockReason = '전체 수비 총량 한도(' + fmt(totals.summary.totalLimit) + '명) 도달 — 다른 성을 줄이거나 [자동 균등 분배]를 사용해 주세요.';
      } else {
        blockReason = '이 성의 주둔 상한(' + fmt(castleCap) + '명) 도달 — 다른 병종을 줄여야 늘릴 수 있습니다.';
      }
    }

    return { clamped: clamped, maxAllowed: maxAllowed, wasBlocked: parsed > clamped, blockReason: blockReason };
  }

  function applyDefensePreset(state, castleId, mode) {
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const cfg = PTE.Engine.getCastleConfig(castleId);
    if (!player || !cfg || !state.castles[castleId] || state.castles[castleId].ownerId !== myUid) return null;

    const totals = getDefenseDraftTotals(state);
    const d = getDefenseDraft(state, castleId);
    const curSum = PTE.Engine.getTotalTroops(d);
    const castleCap = PTE.Engine.getCastleGarrisonCap(player, cfg);
    const otherCastlesSum = Math.max(0, totals.draftTotalTarget - curSum);
    const maxAllowedHere = Math.min(castleCap, Math.max(0, totals.summary.totalLimit - otherCastlesSum));

    if (mode === 'reset') {
      d.infantry = 0;
      d.cavalry = 0;
      d.archer = 0;
      return { ok: true };
    }

    if (mode === 'even') {
      const targetTotal = curSum > 0 ? Math.min(curSum, maxAllowedHere) : maxAllowedHere;
      if (targetTotal <= 0) {
        return { ok: false, warn: true, msg: '배치 가능한 남은 수비 한도가 0명입니다. 다른 성을 먼저 줄여주세요.' };
      }
      const resT = distributeExactTriplet(targetTotal, { infantry: 1, cavalry: 1, archer: 1 });
      d.infantry = resT.infantry;
      d.cavalry = resT.cavalry;
      d.archer = resT.archer;
      return { ok: true };
    }

    if (mode === 'fill') {
      if (maxAllowedHere <= 0) {
        return { ok: false, warn: true, msg: '남은 수비 병력 한도가 0명입니다! 다른 성의 병력을 먼저 줄이거나 [자동 균등 분배]를 사용해 주세요.' };
      }
      const plan = getDefensePlan();
      if (plan.zeroCastleIds[castleId]) {
        delete plan.zeroCastleIds[castleId];
        saveDefensePlan();
      }
      const ratio = curSum > 0 ? d : { infantry: 1, cavalry: 1, archer: 1 };
      const resT = distributeExactTriplet(maxAllowedHere, ratio);
      d.infantry = resT.infantry;
      d.cavalry = resT.cavalry;
      d.archer = resT.archer;
      return { ok: true };
    }
    return null;
  }

  function patchDefenseLiveMetrics(state, blockedCastleId, blockReason) {
    const container = document.getElementById('view-defense');
    const player = PTE.Engine.getMyLord(state);
    if (!container || !player) return;
    const totals = getDefenseDraftTotals(state);
    const summary = totals.summary;

    const elLimit = container.querySelector('[data-def-summary="limit"]');
    const elTarget = container.querySelector('[data-def-summary="target"]');
    const elRemain = container.querySelector('[data-def-summary="remain"]');
    const elCurrent = container.querySelector('[data-def-summary="current"]');
    if (elLimit) elLimit.textContent = fmt(summary.totalLimit) + '명';
    if (elTarget) elTarget.textContent = fmt(totals.draftTotalTarget) + '명';
    if (elRemain) {
      elRemain.textContent = fmt(totals.draftRemainingPool) + '명';
      elRemain.className = 'defense-summary-val ' + (totals.draftRemainingPool > 0 ? 'text-emerald' : 'text-gold');
    }
    if (elCurrent) elCurrent.textContent = '현재 주둔 총원: ' + fmt(summary.totalCurrent) + '명';

    const saveAllBtn = container.querySelector('[data-action="save-all-defense"]');
    if (saveAllBtn) {
      saveAllBtn.textContent = totals.dirtyCount > 0
        ? '💾 전체 수비 편성 일괄 저장 (' + totals.dirtyCount + '곳 변경)'
        : '💾 전체 수비 편성 일괄 저장';
    }

    summary.ownedCastles.forEach(function (cfg) {
      const card = container.querySelector('[data-defense-card="' + cfg.id + '"]');
      if (!card) return;
      const rt = state.castles[cfg.id];
      const g = rt.garrison;
      const d = getDefenseDraft(state, cfg.id);
      const draftSum = PTE.Engine.getTotalTroops(d);
      const curSum = PTE.Engine.getTotalTroops(g.current);
      const savedSum = PTE.Engine.getTotalTroops(g.target);
      const cap = PTE.Engine.getCastleGarrisonCap(player, cfg);
      const dirty = isCastleDraftDirty(state, cfg.id);
      card.classList.toggle('dirty', dirty);

      const shieldRem = PTE.Engine.getCastleShieldRemainingSec(state, cfg.id);
      const shieldEl = card.querySelector('[data-def-shield]');
      if (shieldEl) {
        shieldEl.textContent = shieldRem > 0 ? '🛡️ 보호막 ' + fmtTime(shieldRem) : '보호막 없음';
      }

      const statusEl = card.querySelector('[data-def-status]');
      if (statusEl) {
        statusEl.innerHTML = '현재 주둔 <b class="text-emerald">' + fmt(curSum) + '명</b> / 목표 <b class="text-gold">' + fmt(draftSum) + '명</b>' +
          (dirty ? ' <span class="badge badge-protected">미저장 (저장됨 ' + fmt(savedSum) + ')</span>' : '');
      }

      const warnEl = card.querySelector('[data-def-warn]');
      if (warnEl) {
        if (blockedCastleId === cfg.id && blockReason) {
          warnEl.textContent = '⚠️ ' + blockReason;
          warnEl.classList.remove('hidden');
        } else if (blockedCastleId === null) {
          warnEl.textContent = '';
          warnEl.classList.add('hidden');
        }
      }

      const fillEl = card.querySelector('[data-def-progress]');
      if (fillEl) {
        const pct = savedSum > 0 ? Math.min(100, (curSum / savedSum) * 100) : 0;
        fillEl.style.width = pct + '%';
      }

      const otherCastlesSum = Math.max(0, totals.draftTotalTarget - draftSum);
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        let otherUnits = 0;
        PTE.Config.UNIT_ORDER.forEach(function (ou) {
          if (ou !== u) otherUnits += (d[ou] || 0);
        });
        const maxU = Math.min(
          Math.max(0, cap - otherUnits),
          Math.max(0, summary.totalLimit - otherCastlesSum - otherUnits)
        );
        const curU = card.querySelector('[data-def-cur="' + u + '"]');
        if (curU) curU.textContent = '현재 ' + fmt(g.current[u]) + '명';
        const maxULabel = card.querySelector('[data-def-max="' + u + '"]');
        if (maxULabel) maxULabel.textContent = '최대 ' + fmt(maxU) + '명';

        const slider = card.querySelector('input[data-defense-slider="' + u + '"]');
        const numInp = card.querySelector('input[data-defense-number="' + u + '"]');
        if (slider) {
          slider.max = String(cap);
          if (document.activeElement !== slider) slider.value = String(d[u]);
          slider.setAttribute('data-max-allowed', String(maxU));
        }
        if (numInp) {
          numInp.max = String(maxU);
          if (document.activeElement !== numInp) numInp.value = String(d[u]);
        }
      });
    });
  }

  function renderDefenseTab(state, forceRebuild) {
    const container = document.getElementById('view-defense');
    if (!container) return;

    // 입력 중(슬라이더 드래그·숫자 입력)이면 DOM 전체 재작성 대신 실시간 수치만 패치
    if (!forceRebuild && document.activeElement && container.contains(document.activeElement)) {
      const tag = document.activeElement.tagName;
      if (tag === 'INPUT') {
        patchDefenseLiveMetrics(state);
        return;
      }
    }

    const player = PTE.Engine.getMyLord(state);
    if (!player) {
      container.innerHTML = renderSpectatorTabPlaceholder('수비 편성');
      return;
    }
    const totals = getDefenseDraftTotals(state);
    const summary = totals.summary;
    const plan = getDefensePlan();
    const maxTroops = PTE.Engine.getLordMaxTroops(player);
    const capResLv = (player.research && player.research.garrisonCapacity) || 0;
    const recResLv = (player.research && player.research.garrisonRecovery) || 0;
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';

    const summaryHtml =
      '<div class="defense-summary-bar">' +
        '<div class="defense-summary-card highlight">' +
          '<div class="info-label">🛡️ 전체 수비 병력 한도 (공격 병력과 별도)</div>' +
          '<div class="defense-summary-val text-gold" data-def-summary="limit">' + fmt(summary.totalLimit) + '명</div>' +
          '<div class="text-sub" style="font-size:11.5px;margin-top:3px;">훈련소 최대 ' + fmt(maxTroops) + '명 × <b>' + summary.totalRatioPct + '%</b> (기본 150%' + (capResLv > 0 ? ' + 연구 +' + (capResLv * 10) + '%p' : '') + ')</div>' +
        '</div>' +
        '<div class="defense-summary-card">' +
          '<div class="info-label">📌 총 목표 배치 병력</div>' +
          '<div class="defense-summary-val" data-def-summary="target">' + fmt(totals.draftTotalTarget) + '명</div>' +
          '<div class="text-sub" style="font-size:11.5px;margin-top:3px;" data-def-summary="current">현재 주둔 총원: ' + fmt(summary.totalCurrent) + '명</div>' +
        '</div>' +
        '<div class="defense-summary-card">' +
          '<div class="info-label">✨ 남은 배치 가능 병력</div>' +
          '<div class="defense-summary-val ' + (totals.draftRemainingPool > 0 ? 'text-emerald' : 'text-gold') + '" data-def-summary="remain">' + fmt(totals.draftRemainingPool) + '명</div>' +
          '<div class="text-sub" style="font-size:11.5px;margin-top:3px;">소형 성 상한 80%(' + fmt(Math.floor(maxTroops * 0.8)) + '명) · 대형 성 100%(' + fmt(maxTroops) + '명)</div>' +
        '</div>' +
      '</div>';

    if (summary.ownedCastles.length === 0) {
      container.innerHTML =
        buildMobileArmySubtabsHtml('defense') +
        summaryHtml +
        '<div class="panel panel-gold defense-empty-panel">' +
          '<div style="font-size:38px;margin-bottom:8px;">🏰</div>' +
          '<h3 style="margin:0 0 8px;color:var(--gold);font-family:var(--font-display);">아직 수비 편성할 점령지가 없습니다</h3>' +
          '<p class="text-sub" style="margin:0 0 16px;font-size:13px;">본성은 절대 점령되지 않으므로 별도 수비 편성이 필요 없습니다.<br/>대륙 지도에서 중립 소형 성 또는 중앙 대형 성을 점령한 뒤 수비 병력을 배치하세요!</p>' +
          '<button type="button" class="btn btn-gold" data-nav-jump="map">🗺️ 대륙 지도로 이동해 영토 점령하기</button>' +
        '</div>';
      return;
    }

    // 전략 일괄 배치 패널 계산
    const mainCfg = plan.mainCastleId
      ? summary.ownedCastles.find(function (c) { return c.id === plan.mainCastleId; }) || null
      : null;
    let zeroCount = 0;
    let restCount = 0;
    summary.ownedCastles.forEach(function (c) {
      if (plan.zeroCastleIds[c.id]) zeroCount++;
      else if (!mainCfg || c.id !== mainCfg.id) restCount++;
    });

    let mainPreviewHtml = '';
    if (mainCfg) {
      const mainCap = PTE.Engine.getCastleGarrisonCap(player, mainCfg);
      const rawDesired = Math.round(summary.totalLimit * (plan.mainRatioPct / 100));
      const actualMain = Math.min(mainCap, summary.totalLimit, rawDesired);
      const cappedNote = rawDesired > mainCap
        ? ' <span class="text-gold">(성 상한 ' + fmt(mainCap) + '명 적용)</span>'
        : '';
      mainPreviewHtml =
        '<div class="defense-ratio-row">' +
          '<span class="defense-ratio-label">⭐ 주요 거점 배정 비율:</span>' +
          '<div class="defense-ratio-pills">' +
            MAIN_RATIO_PRESETS.map(function (pct) {
              const active = plan.mainRatioPct === pct;
              return '<button type="button" class="btn btn-xs ' + (active ? 'btn-gold' : '') + '" data-action="defense-set-main-ratio" data-ratio-pct="' + pct + '" ' + (isOffseason ? 'disabled' : '') + '>' + pct + '%</button>';
            }).join('') +
          '</div>' +
          '<span class="defense-ratio-preview">예상 <b class="text-gold">' + fmt(actualMain) + '명</b>' + cappedNote + ' · 잔여 <b class="text-emerald">' + fmt(Math.max(0, summary.totalLimit - actualMain)) + '명</b></span>' +
        '</div>';
    } else {
      mainPreviewHtml =
        '<div class="text-sub" style="font-size:12px;margin-top:6px;">💡 아래 거점 카드에서 <b>[⭐ 주요 거점 지정]</b>을 누르면 비율(30~100%)을 선택해 병력을 집중할 수 있으며, 주요 거점 없이 <b>[🚫 수비 0 지정]</b>만 설정해 나머지 거점에 균등 분배할 수도 있습니다.</div>';
    }

    const strategyPanelHtml =
      '<div class="panel panel-gold defense-strategy-panel">' +
        '<div class="defense-strategy-head">' +
          '<div>' +
            '<h3 class="panel-title" style="margin:0 0 6px;"><span>🎯 전략 일괄 배치</span>' +
              (totals.dirtyCount > 0 ? '<span class="badge badge-protected">미저장 ' + totals.dirtyCount + '곳</span>' : '<span class="badge badge-emerald">저장 동기화됨</span>') +
            '</h3>' +
            '<div class="defense-strategy-chips">' +
              '<span class="badge ' + (mainCfg ? 'badge-gold' : '') + '">⭐ 주요 거점: ' + (mainCfg ? escapeHtml(PTE.Engine.getCastleName(state, mainCfg.id)) : '미지정') + '</span>' +
              '<span class="badge ' + (zeroCount > 0 ? 'badge-protected' : '') + '">🚫 수비 0 지정: ' + zeroCount + '곳</span>' +
              '<span class="badge badge-emerald">⚖️ 자동 균등 대상: ' + restCount + '곳</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        mainPreviewHtml +
        '<div class="defense-strategy-actions">' +
          '<button type="button" class="btn btn-emerald" data-action="defense-auto-distribute" ' + (isOffseason ? 'disabled' : '') + '>⚖️ 나머지 영토 자동 균등 분배</button>' +
          '<button type="button" class="btn btn-gold" data-action="save-all-defense" ' + (isOffseason ? 'disabled' : '') + '>' +
            (totals.dirtyCount > 0 ? '💾 전체 수비 편성 일괄 저장 (' + totals.dirtyCount + '곳 변경)' : '💾 전체 수비 편성 일괄 저장') +
          '</button>' +
        '</div>' +
      '</div>';

    let cardsHtml = '';
    summary.ownedCastles.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      const g = rt.garrison;
      const d = getDefenseDraft(state, cfg.id);
      const castleName = PTE.Engine.getCastleName(state, cfg.id);
      const typeInfo = PTE.Config.CASTLE_TYPES[cfg.type];
      const cap = PTE.Engine.getCastleGarrisonCap(player, cfg);
      const capPct = Math.round((PTE.Config.GARRISON_CONFIG.castleCapRatio[cfg.type] || 0.8) * 100);
      const rateHr = PTE.Engine.getCastleRecoveryRatePerHour(player, cfg);
      const shieldRem = PTE.Engine.getCastleShieldRemainingSec(state, cfg.id);
      const curSum = PTE.Engine.getTotalTroops(g.current);
      const savedSum = PTE.Engine.getTotalTroops(g.target);
      const draftSum = PTE.Engine.getTotalTroops(d);
      const dirty = isCastleDraftDirty(state, cfg.id);
      const isFocused = uiState.focusedDefenseCastleId === cfg.id;
      const isMain = plan.mainCastleId === cfg.id;
      const isZero = !!plan.zeroCastleIds[cfg.id];
      const pct = savedSum > 0 ? Math.min(100, (curSum / savedSum) * 100) : 0;
      const otherCastlesSum = Math.max(0, totals.draftTotalTarget - draftSum);

      let unitRowsHtml = '';
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        const uCfg = PTE.Config.UNIT_TYPES[u];
        let otherUnits = 0;
        PTE.Config.UNIT_ORDER.forEach(function (ou) {
          if (ou !== u) otherUnits += (d[ou] || 0);
        });
        const maxU = Math.min(
          Math.max(0, cap - otherUnits),
          Math.max(0, summary.totalLimit - otherCastlesSum - otherUnits)
        );
        unitRowsHtml +=
          '<div class="defense-unit-row">' +
            '<div class="defense-unit-head">' +
              '<span><b>' + uCfg.icon + ' ' + uCfg.name + '</b></span>' +
              '<span class="text-sub"><span data-def-cur="' + u + '">현재 ' + fmt(g.current[u]) + '명</span> · <small data-def-max="' + u + '">최대 ' + fmt(maxU) + '명</small></span>' +
            '</div>' +
            '<div class="defense-unit-controls">' +
              '<input type="range" min="0" max="' + cap + '" value="' + d[u] + '" data-castle-id="' + cfg.id + '" data-defense-slider="' + u + '" data-max-allowed="' + maxU + '" ' + (isOffseason ? 'disabled' : '') + ' />' +
              '<input type="number" inputmode="numeric" pattern="[0-9]*" class="defense-num-input" min="0" max="' + maxU + '" value="' + d[u] + '" data-castle-id="' + cfg.id + '" data-defense-number="' + u + '" ' + (isOffseason ? 'disabled' : '') + ' />' +
            '</div>' +
          '</div>';
      });

      const roleClasses = (isMain ? 'is-main-castle ' : '') + (isZero ? 'is-zero-castle ' : '');
      const castleWallActive = PTE.Engine.isCastleWallReinforced(state, cfg.id);
      const myWsDef = PTE.Engine.syncSiegeWorkshopDaily(player);
      const wallStockDef = (myWsDef && myWsDef.stock && myWsDef.stock.wall_reinforce) || 0;

      cardsHtml +=
        '<div class="panel panel-gold defense-castle-card ' + roleClasses + (isFocused ? 'focused ' : '') + (dirty ? 'dirty' : '') + '" data-defense-card="' + cfg.id + '" id="defense-card-' + cfg.id + '">' +
          '<h3 class="panel-title">' +
            '<span>' + (isMain ? '⭐ ' : (cfg.type === 'grand' ? '👑 ' : '🏯 ')) + escapeHtml(castleName) + '</span>' +
            '<span class="badge ' + (cfg.type === 'grand' ? 'badge-gold' : '') + '">' + typeInfo.label + ' · 상한 ' + capPct + '% (' + fmt(cap) + '명)</span>' +
          '</h3>' +
          '<div class="defense-role-bar">' +
            '<button type="button" class="btn btn-xs ' + (isMain ? 'btn-gold' : '') + '" data-action="defense-toggle-main" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>' +
              (isMain ? '⭐ 주요 거점 지정됨 (해제)' : '☆ 주요 거점 지정') +
            '</button>' +
            '<button type="button" class="btn btn-xs ' + (isZero ? 'btn-crimson' : '') + '" data-action="defense-toggle-zero" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>' +
              (isZero ? '🚫 수비 0 지정됨 (해제)' : '🚫 수비 0 지정') +
            '</button>' +
            (castleWallActive
              ? '<span class="badge badge-gold">🧱 보강 가동 (오늘 23:59)</span>'
              : (wallStockDef > 0
                ? '<button type="button" class="btn btn-emerald btn-xs" data-action="install-wall-reinforce" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>🧱 보강재 설치 (' + wallStockDef + '개)</button>'
                : '<button type="button" class="btn btn-xs" data-action="open-forge-subtab" data-subtab="siege">🧱 보강재 제작</button>')) +
          '</div>' +
          '<div class="defense-meta-row">' +
            '<span class="badge ' + (shieldRem > 0 ? 'badge-protected' : '') + '" data-def-shield>' + (shieldRem > 0 ? '🛡️ 보호막 ' + fmtTime(shieldRem) : '보호막 없음') + '</span>' +
            '<span class="badge badge-emerald">📯 충원 +' + rateHr + '명/시간' + (recResLv > 0 ? ' (연구 Lv.' + recResLv + ')' : '') + '</span>' +
            (isMain ? '<span class="badge badge-gold">⭐ 주요 거점</span>' : '') +
            (isZero ? '<span class="badge badge-crimson">🚫 수비 0</span>' : '') +
          '</div>' +
          '<div class="defense-status-box">' +
            '<div class="defense-status-top">' +
              '<span data-def-status>현재 주둔 <b class="text-emerald">' + fmt(curSum) + '명</b> / 목표 <b class="text-gold">' + fmt(draftSum) + '명</b>' +
                (dirty ? ' <span class="badge badge-protected">미저장 (저장됨 ' + fmt(savedSum) + ')</span>' : '') +
              '</span>' +
              '<span class="text-sub">성 상한 ' + fmt(cap) + '명</span>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill" data-def-progress style="width:' + pct + '%"></div></div>' +
            '<div class="defense-limit-warn hidden" data-def-warn></div>' +
          '</div>' +
          '<div class="defense-unit-rows">' + unitRowsHtml + '</div>' +
          '<div class="defense-btn-row">' +
            '<button type="button" class="btn btn-sm" data-action="defense-preset" data-preset-mode="even" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>⚖️ 균등 분배 (1:1:1)</button>' +
            '<button type="button" class="btn btn-sm" data-action="defense-preset" data-preset-mode="fill" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>⬆️ 남은 한도 최대 채우기</button>' +
            '<button type="button" class="btn btn-sm" data-action="defense-preset" data-preset-mode="reset" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>🧹 배치 초기화</button>' +
            '<button type="button" class="btn btn-gold btn-sm" data-action="save-defense" data-castle-id="' + cfg.id + '" ' + (isOffseason ? 'disabled' : '') + '>💾 이 성만 저장</button>' +
          '</div>' +
        '</div>';
    });

    container.innerHTML =
      buildMobileArmySubtabsHtml('defense') +
      summaryHtml +
      strategyPanelHtml +
      '<div class="info-box" style="margin-bottom:14px;font-size:12px;color:var(--text-sub);">' +
        '💡 <b>수비 충원 규칙</b>: 여러 성의 병력을 동시에 조정한 뒤 <b>[💾 전체 수비 편성 일괄 저장]</b>을 누르면 한 번에 안전하게 반영됩니다. 목표를 줄이면 즉시 감소하며, 늘린 분량은 시간당 충원 속도에 맞춰 서서히 채워집니다.' +
      '</div>' +
      '<div class="defense-cards-grid">' + cardsHtml + '</div>';
  }

  function renderMineTab(state) {
    const container = document.getElementById('view-mine');
    const player = PTE.Engine.getMyLord(state);
    if (!player) {
      container.innerHTML = renderSpectatorTabPlaceholder('무한 광산');
      return;
    }
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const rates = PTE.Engine.getMiningRatesPerMin(player, state);
    const maxGlobal = PTE.Config.MINE_STAGES.length;
    const nextGlobal = PTE.Engine.getNextMineGlobalStage(player);
    const curTroops = PTE.Engine.getTotalTroops(player.troops);
    const maxTroops = PTE.Engine.getLordMaxTroops(player);
    const playerPower = PTE.Engine.computeArmyPower(player, false);
    const animOn = !!(state.settings && state.settings.showBattleAnim);
    const mineScore = PTE.Engine.getLordMineScore(player);
    const supplyPct = (player.research.marchSupply || 0) * 3;

    let nextCardHtml = '';
    if (nextGlobal <= maxGlobal) {
      const nextCfg = PTE.Config.MINE_STAGES[nextGlobal - 1];
      const enemyTroops = PTE.Engine.distributeTroops(nextCfg.troops, nextCfg.ratio);
      const ptsPerStage = PTE.Config.SEASON_CONFIG.mineScorePerStage[nextCfg.mineral];
      nextCardHtml =
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>🎯 다음 돌파 목표 (' + nextGlobal + ' / ' + maxGlobal + '층)</span><span class="badge ' + mineralBadgeClass(nextCfg.mineral) + '">' + nextCfg.name + '</span></h3>' +
          '<div class="info-box">' +
            '<div class="info-label">적 수비대 편성 · ' + nextCfg.formationLabel + ' (총 ' + nextCfg.troops + '명)</div>' +
            '<div class="troop-mini-row">' +
              '<div class="troop-chip">🗿 보병 <b>' + enemyTroops.infantry + '</b></div>' +
              '<div class="troop-chip">🐺 기병 <b>' + enemyTroops.cavalry + '</b></div>' +
              '<div class="troop-chip">🏹 궁병 <b>' + enemyTroops.archer + '</b></div>' +
            '</div>' +
            '<div class="text-sub" style="font-size:12px;">최초 토벌 보상: <b class="text-gold">+' + fmt(nextCfg.firstClearGold) + ' 골드</b> · 시즌 광산 점수 <b class="text-emerald">+' + ptsPerStage + '점</b></div>' +
          '</div>' +
        '</div>';
    } else {
      nextCardHtml =
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>🏆 8티어 160층 완전 정복!</span></h3>' +
          '<p class="text-emerald">구리~오리하르콘 160단계를 모두 정복해 최대 광산 점수와 채굴 효율을 달성했습니다.</p>' +
        '</div>';
    }

    let actionArea = '';
    if (isOffseason) {
      actionArea = '<button class="btn" disabled style="width:100%;margin-top:12px;">🌙 오프시즌 중 — 월요일 08:00 새 시즌 개막 후 도전 가능</button>';
    } else if (nextGlobal > maxGlobal) {
      actionArea = '<button class="btn btn-gold" disabled style="width:100%;margin-top:12px;">모든 광산 섹터(160층) 토벌 완료</button>';
    } else if (curTroops <= 0) {
      actionArea =
        '<div style="display:flex;gap:8px;margin-top:12px;">' +
          '<button class="btn btn-emerald" data-action="recharge-troops" style="flex:1;" ' + (player.dailyCharges <= 0 ? 'disabled' : '') + '>🎺 병력 즉시 충전 (' + player.dailyCharges + '회 남음)</button>' +
          '<button class="btn" data-nav-jump="barracks">훈련소 이동</button>' +
        '</div>';
    } else {
      actionArea =
        '<div class="launch-anim-row">' +
          '<span class="text-sub" style="font-size:12px;">연속 돌파 전투 연출' + (supplyPct > 0 ? ' · <b class="text-emerald">🩹 행군 보급 +' + supplyPct + '%</b>' : '') + '</span>' +
          buildAnimSwitchHtml(animOn, '전투 애니메이션 ' + (animOn ? 'ON' : 'OFF')) +
        '</div>' +
        '<button class="btn btn-gold" data-action="challenge-mine" style="width:100%;margin-top:8px;padding:12px;font-size:15px;">⛏️ 무한 광산 연속 도전 (현재 병력 ' + curTroops + '/' + maxTroops + '명 · 전투력 ' + fmt(playerPower) + ')</button>';
    }

    let ratesBoxesHtml = '';
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      const mc = PTE.Config.MINERALS[mId];
      ratesBoxesHtml +=
        '<div class="mine-rate-box">' +
          '<div class="info-label">' + mc.icon + ' ' + mc.name + '</div>' +
          '<div class="info-value" style="font-size:13px;color:' + mc.color + '">+' + (rates[mId] || 0) + '/분</div>' +
        '</div>';
    });

    let sectorsHtml = '';
    PTE.Config.MINERAL_ORDER.forEach(function (mId, mIdx) {
      const mCfg = PTE.Config.MINERALS[mId];
      const cleared = player.mineCleared[mId] || 0;
      const unlocked = mIdx === 0 || (player.mineCleared[PTE.Config.MINERAL_ORDER[mIdx - 1]] || 0) >= 20;
      const ptsPerStage = PTE.Config.SEASON_CONFIG.mineScorePerStage[mId];

      let cells = '';
      for (let s = 1; s <= 20; s++) {
        const gNum = mIdx * 20 + s;
        const isCleared = s <= cleared;
        const isCurrent = gNum === nextGlobal;
        const isBoss = s % 5 === 0;
        cells +=
          '<div class="stage-cell ' +
            (isCleared ? 'cleared' : '') +
            (isCurrent ? ' current' : '') +
            (isBoss ? ' boss' : '') +
          '" title="' + mCfg.name + ' ' + s + '단계 (' + gNum + '층)">' +
            (isBoss ? '👑' : '') + s + (isCleared ? '✓' : '') +
          '</div>';
      }

      sectorsHtml +=
        '<div class="panel">' +
          '<h3 class="panel-title">' +
            '<span style="color:' + mCfg.color + '">' + mCfg.icon + ' ' + mCfg.name + ' <small class="text-sub">(' + ptsPerStage + '점/층)</small></span>' +
            '<span class="badge ' + mineralBadgeClass(mId) + '">' + (unlocked ? cleared + '/20' : '잠김') + '</span>' +
          '</h3>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + (cleared * 5) + '%"></div></div>' +
          '<div class="text-sub" style="font-size:11.5px;margin-top:5px;">채굴 <b style="color:' + mCfg.color + '">+' + (rates[mId] || 0) + '/분</b> · 점수 <b class="text-gold">' + fmt(cleared * ptsPerStage) + '</b></div>' +
          '<div class="stage-cells">' + cells + '</div>' +
        '</div>';
    });

    container.innerHTML =
      '<div class="mine-hero">' +
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>⛏️ 무한 광산 원정 본부 (8티어 160층)</span><span class="badge badge-gold">광산 점수: ' + fmt(mineScore) + '점</span></h3>' +
          '<p class="text-sub" style="margin:0;font-size:12.5px;">구리→청동→철→은→금→다이아몬드→미스릴→오리하르콘 총 160층 연속 도전! 각 광석 20층 돌파 시 다음 광석 광산과 대장간 승급 조건이 해금됩니다.</p>' +
          '<div class="mine-rates-grid">' + ratesBoxesHtml + '</div>' +
          actionArea +
        '</div>' +
        nextCardHtml +
      '</div>' +
      '<div class="sector-grid">' + sectorsHtml + '</div>';
  }

  // ========================
  // 5. 탭 4: 대장간 (병종 일괄 장비 + Lv.101 명품 표시)
  // ========================

  function buildForgeSubtabsHtml(player) {
    const nowMs = Date.now();
    const activeSub = uiState.forgeSubTab || 'craft';
    const expReady = !!(player && player.expedition && player.expedition.active && nowMs >= player.expedition.active.endsAtMs);
    const ws = player ? PTE.Engine.syncSiegeWorkshopDaily(player, nowMs) : null;
    const siegeReady = !!(ws && ws.crafting && (
      (ws.crafting.catapult && nowMs >= ws.crafting.catapult.endsAtMs) ||
      (ws.crafting.wall_reinforce && nowMs >= ws.crafting.wall_reinforce.endsAtMs)
    ));
    const tabs = [
      { id: 'craft', label: '⚒️ 장비 제작', ready: false },
      { id: 'refine', label: '✨ 부옵 재련', ready: false },
      { id: 'relic', label: '🏛️ 유물 · 탐험', ready: expReady },
      { id: 'siege', label: '💣 공성 공방', ready: siegeReady }
    ];
    return (
      '<div class="forge-subtabs">' +
        tabs.map(function (t) {
          return (
            '<button type="button" class="forge-subtab-btn ' + (activeSub === t.id ? 'active' : '') + (t.ready ? ' has-ready' : '') + '" data-forge-subtab="' + t.id + '">' +
              t.label + (t.ready ? ' <span class="ready-pill">완료!</span>' : '') +
            '</button>'
          );
        }).join('') +
      '</div>'
    );
  }

  function renderForgeRefineSubTab(state, player, isOffseason) {
    const candidates = [];
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const uCfg = PTE.Config.UNIT_TYPES[u];
      PTE.Config.EQUIP_SLOTS.forEach(function (sl) {
        const it = player.equipment && player.equipment[u] ? player.equipment[u][sl.id] : null;
        if (it && Array.isArray(it.subOptions) && it.subOptions.length > 0 && PTE.Config.MINERALS[it.mineral] && PTE.Config.MINERALS[it.mineral].tier >= 1) {
          candidates.push({
            source: 'equipped',
            unitId: u,
            slotId: sl.id,
            itemId: it.id,
            badge: uCfg.icon + ' 장착',
            item: it
          });
        }
      });
    });
    (player.inventory || []).forEach(function (it) {
      if (it && Array.isArray(it.subOptions) && it.subOptions.length > 0 && PTE.Config.MINERALS[it.mineral] && PTE.Config.MINERALS[it.mineral].tier >= 1) {
        const uCfg = PTE.Config.UNIT_TYPES[it.unitId] || { icon: '🎒' };
        candidates.push({
          source: 'inventory',
          unitId: it.unitId,
          slotId: it.slotId,
          itemId: it.id,
          badge: uCfg.icon + ' 보관',
          item: it
        });
      }
    });

    // 현재 선택 대상 유효성 보정
    let selected = null;
    if (uiState.refineTarget) {
      selected = candidates.find(function (c) {
        if (uiState.refineTarget.source === 'equipped') {
          return c.source === 'equipped' && c.unitId === uiState.refineTarget.unitId && c.slotId === uiState.refineTarget.slotId;
        }
        return c.source === 'inventory' && c.itemId === uiState.refineTarget.itemId;
      }) || null;
    }
    if (!selected && candidates.length > 0) {
      selected = candidates[0];
      uiState.refineTarget = {
        source: selected.source,
        unitId: selected.unitId,
        slotId: selected.slotId,
        itemId: selected.itemId
      };
    }

    let listHtml = '';
    if (candidates.length === 0) {
      listHtml =
        '<div class="info-box" style="text-align:center;padding:24px;color:var(--text-sub);">' +
          '✨ 부가옵션이 붙은 <b>청동 이상 장비</b>가 없습니다.<br/>' +
          '<small class="text-muted">청동~오리하르콘 장비에 부가옵션이 붙으면 하위 광물을 모두 소모해 옵션 수치를 최대치까지 연마할 수 있습니다.</small>' +
        '</div>';
    } else {
      listHtml = '<div class="refine-item-list">';
      candidates.forEach(function (c) {
        const it = c.item;
        const mc = PTE.Config.MINERALS[it.mineral];
        const isSel = selected && c.source === selected.source && c.itemId === selected.itemId;
        const subsTxt = it.subOptions.map(function (o) { return formatSubOption(o); }).join(' · ');
        listHtml +=
          '<button type="button" class="refine-item-btn ' + (isSel ? 'active' : '') + '" ' +
            'data-refine-pick="true" data-source="' + c.source + '" data-unit="' + c.unitId + '" data-slot="' + c.slotId + '" data-item-id="' + it.id + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
              '<b style="color:' + mc.color + ';">' + mc.icon + ' ' + escapeHtml(it.name) + ' <small>Lv.' + it.level + '</small></b>' +
              '<span class="badge ' + (c.source === 'equipped' ? 'badge-gold' : '') + '">' + c.badge + '</span>' +
            '</div>' +
            '<div class="text-sub" style="font-size:11.5px;margin-top:3px;text-align:left;">' + escapeHtml(subsTxt) + '</div>' +
          '</button>';
      });
      listHtml += '</div>';
    }

    let detailHtml = '';
    if (selected) {
      const it = selected.item;
      const mc = PTE.Config.MINERALS[it.mineral];
      let optsHtml = '';
      it.subOptions.forEach(function (opt, idx) {
        const prev = PTE.Engine.getSubOptionRefinePreview(player, it, idx);
        if (!prev.ok) return;
        const pct = Math.min(100, Math.round((prev.currentValue / prev.maxValue) * 100));
        const oreChips = prev.lowerMinerals.map(function (lmId) {
          const lmCfg = PTE.Config.MINERALS[lmId];
          const have = Math.floor(player.ores[lmId] || 0);
          const need = prev.costs[lmId];
          const ok = have >= need;
          return '<span class="ore-cost-chip ' + (ok ? 'ok' : 'lack') + '">' + lmCfg.icon + ' ' + lmCfg.name + ' <b>' + fmt(have) + '/' + fmt(need) + '</b></span>';
        }).join('');

        optsHtml +=
          '<div class="refine-opt-card">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
              '<b style="font-size:14px;">' + escapeHtml(prev.name) + '</b>' +
              '<div class="' + (prev.isMaxed ? 'text-gold' : 'text-emerald') + '" style="font-weight:700;font-size:14px;">' +
                prev.currentValue + prev.unit + ' / ' + prev.maxValue + prev.unit +
                (prev.isMaxed ? ' <span class="badge badge-gold">MAX</span>' : ' <small class="text-sub">(→ ' + prev.nextValue + prev.unit + ')</small>') +
              '</div>' +
            '</div>' +
            '<div class="progress-track" style="margin-bottom:8px;"><div class="progress-fill" style="width:' + pct + '%;background:' + (prev.isMaxed ? 'var(--gold)' : 'var(--emerald)') + ';"></div></div>' +
            (prev.isMaxed
              ? '<div class="text-gold" style="font-size:12px;font-weight:600;">✓ 최대 수치 도달 완료 (상한 초과 불가)</div>'
              : '<div class="text-sub" style="font-size:11.5px;margin-bottom:5px;">필요 하위 광물 (' + prev.lowerMinerals.length + '종 모두 소모):</div>' +
                '<div class="ore-cost-grid">' + oreChips + '</div>' +
                '<button type="button" class="btn btn-gold btn-sm" style="width:100%;margin-top:8px;" ' +
                  'data-action="refine-subopt" data-source="' + selected.source + '" data-unit="' + selected.unitId + '" data-slot="' + selected.slotId + '" data-item-id="' + it.id + '" data-sub-idx="' + idx + '" ' +
                  (!prev.canAfford || isOffseason ? 'disabled' : '') + '>' +
                  '✨ ' + escapeHtml(prev.name) + ' 재련 (+' + prev.actualGain + prev.unit + ' → ' + prev.nextValue + prev.unit + ')' +
                '</button>') +
          '</div>';
      });

      detailHtml =
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title">' +
            '<span style="color:' + mc.color + ';">' + mc.icon + ' ' + escapeHtml(it.name) + ' (Lv.' + it.level + ')</span>' +
            '<span class="badge badge-gold">' + formatMainStats(it) + '</span>' +
          '</h3>' +
          '<div class="info-box" style="margin-bottom:10px;font-size:12px;color:var(--text-sub);">' +
            '💡 <b>부가옵션 재련 규칙</b>: 선택한 장비 티어보다 낮은 <b>모든 하위 광물</b>을 함께 소모해 원하는 옵션 수치를 올립니다. 옵션별 소모 광석량은 상이하며 <b>최대 수치는 넘길 수 없습니다.</b>' +
          '</div>' +
          optsHtml +
        '</div>';
    } else {
      detailHtml =
        '<div class="panel"><div class="text-sub" style="text-align:center;padding:30px 10px;">왼쪽 목록에서 재련할 장비를 선택하세요.</div></div>';
    }

    return (
      '<div class="refine-layout">' +
        '<div class="panel">' +
          '<h3 class="panel-title"><span>✨ 재련 가능 장비 (' + candidates.length + ')</span><span class="badge">청동 이상 · 부옵 보유</span></h3>' +
          listHtml +
        '</div>' +
        detailHtml +
      '</div>'
    );
  }

  function renderForgeRelicSubTab(state, player, isOffseason) {
    const nowMs = Date.now();
    const relicBonuses = PTE.Engine.getLordRelicBonuses(player);
    const lowerMinerals = PTE.Engine.getLowerTierMineralIds(player);
    const relics = player.relics || { blueprints: [], owned: [], equipped: [] };
    const exp = player.expedition || { active: null, progressPct: 0, completedCount: 0 };
    const rareMats = player.rareMaterials || {};
    const pity = player.refinePity || {};

    if (!uiState.expeditionSupplyMineral || lowerMinerals.indexOf(uiState.expeditionSupplyMineral) === -1) {
      uiState.expeditionSupplyMineral = lowerMinerals.length > 0 ? lowerMinerals[0] : null;
    }

    // 1) 장착 유물 요약
    const equippedCards = relics.equipped.map(function (rId) {
      const cfg = PTE.Config.RELICS_CONFIG.items[rId];
      if (!cfg) return '';
      return '<span class="badge badge-gold" style="font-size:12px;padding:5px 10px;">' + cfg.icon + ' ' + escapeHtml(cfg.name) + '</span>';
    }).join(' ') || '<span class="text-muted">장착 중인 유물이 없습니다 (최대 2개 장착 가능)</span>';

    // 2) 시간제 탐험 원정 섹션
    let expBodyHtml = '';
    if (exp.active) {
      const zone = PTE.Config.EXPEDITION_CONFIG.zones[exp.active.zoneId] || { name: '고대 유적', icon: '🧭' };
      const remSec = Math.max(0, Math.ceil((exp.active.endsAtMs - nowMs) / 1000));
      const totalSec = Math.max(1, exp.active.durationSec || 7200);
      const pct = Math.min(100, Math.max(0, Math.round(((totalSec - remSec) / totalSec) * 100)));
      const done = remSec <= 0;
      const supText = exp.active.supplyMineral && exp.active.supplyQty > 0
        ? PTE.Config.MINERALS[exp.active.supplyMineral].name + ' ' + fmt(exp.active.supplyQty) + '개 보급 지참'
        : '보급품 없음';

      expBodyHtml =
        '<div class="expedition-active-box ' + (done ? 'is-done' : '') + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<b>' + zone.icon + ' [' + escapeHtml(zone.name) + '] 원정 ' + (done ? '귀환 완료!' : '진행 중') + '</b>' +
            '<span class="badge ' + (done ? 'badge-emerald' : 'badge-gold') + '">' + (done ? '🎁 수령 가능' : '⏱ ' + fmtTime(remSec) + ' 남음') + '</span>' +
          '</div>' +
          '<div class="text-sub" style="font-size:12px;margin:6px 0;">설계도 발견 확률 <b class="text-gold">' + exp.active.totalProbPct + '%</b> · ' + escapeHtml(supText) + '</div>' +
          '<div class="progress-track" style="margin-bottom:10px;"><div class="progress-fill" style="width:' + pct + '%;background:' + (done ? 'var(--emerald)' : 'var(--gold)') + ';"></div></div>' +
          '<button type="button" class="btn ' + (done ? 'btn-emerald' : '') + '" data-action="claim-expedition" style="width:100%;" ' + (!done || isOffseason ? 'disabled' : '') + '>' +
            (done ? '🎁 원정 보상 및 설계도 확인하기' : '⏳ 원정대 귀환 대기 중 (' + fmtTime(remSec) + ')') +
          '</button>' +
        '</div>';
    } else {
      const supplyTier = Number(uiState.expeditionSupplyTier) || 0;
      const supplySpec = PTE.Config.EXPEDITION_CONFIG.oreSupplyTiers[supplyTier] || PTE.Config.EXPEDITION_CONFIG.oreSupplyTiers[0];
      const timeRedPct = relicBonuses.expeditionTimeReductionPct || 0;

      let supplyCtrlHtml = '';
      if (lowerMinerals.length === 0) {
        supplyCtrlHtml = '<div class="text-muted" style="font-size:12px;margin-bottom:8px;">💡 청동 대장간 해금 후 하위 광물을 보급품으로 챙겨가면 설계도 발견 확률이 최대 +18%p 상승합니다.</div>';
      } else {
        const minOpts = lowerMinerals.map(function (lmId) {
          const lm = PTE.Config.MINERALS[lmId];
          return '<option value="' + lmId + '" ' + (uiState.expeditionSupplyMineral === lmId ? 'selected' : '') + '>' + lm.icon + ' ' + lm.name + ' (보유 ' + fmt(player.ores[lmId] || 0) + ')</option>';
        }).join('');
        const tierOpts = PTE.Config.EXPEDITION_CONFIG.oreSupplyTiers.map(function (t) {
          return '<option value="' + t.level + '" ' + (supplyTier === t.level ? 'selected' : '') + '>' + t.label + '</option>';
        }).join('');
        supplyCtrlHtml =
          '<div class="supply-select-row">' +
            '<label class="supply-field"><span>보급 하위 광물</span><select class="pte-select" data-exp-supply-mineral="true">' + minOpts + '</select></label>' +
            '<label class="supply-field"><span>보급량 (확률 보너스)</span><select class="pte-select" data-exp-supply-tier="true">' + tierOpts + '</select></label>' +
          '</div>';
      }

      const zoneCards = PTE.Config.EXPEDITION_CONFIG.zoneOrder.map(function (zId) {
        const z = PTE.Config.EXPEDITION_CONFIG.zones[zId];
        const effSec = Math.round(z.durationSec * (1 - timeRedPct / 100));
        const effMin = Math.round(effSec / 60);
        const durStr = Math.floor(effMin / 60) + '시간' + (effMin % 60 > 0 ? ' ' + (effMin % 60) + '분' : '');
        const totalProb = Math.min(PTE.Config.EXPEDITION_CONFIG.maxBlueprintProbPct, z.baseBlueprintProbPct + (lowerMinerals.length > 0 ? supplySpec.bonusPct : 0));
        const canAffordSupply = supplySpec.oreCost === 0 || (uiState.expeditionSupplyMineral && (player.ores[uiState.expeditionSupplyMineral] || 0) >= supplySpec.oreCost);

        return (
          '<div class="expedition-zone-card">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
              '<b>' + z.icon + ' ' + escapeHtml(z.name) + '</b>' +
              '<span class="badge badge-gold">⏱ ' + durStr + (timeRedPct > 0 ? ' (-' + timeRedPct + '%)' : '') + '</span>' +
            '</div>' +
            '<div class="text-sub" style="font-size:11.5px;margin:4px 0 8px;">' + escapeHtml(z.desc) + '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
              '<span style="font-size:12px;">설계도 확률 <b class="text-emerald">' + totalProb + '%</b> · 보상 <b class="text-gold">+' + fmt(z.rewardGold) + 'G</b></span>' +
              '<button type="button" class="btn btn-gold btn-sm" data-action="start-expedition" data-zone-id="' + z.id + '" ' + (!canAffordSupply || isOffseason ? 'disabled' : '') + '>🧭 원정 파견</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      expBodyHtml = supplyCtrlHtml + '<div class="expedition-zones-grid">' + zoneCards + '</div>';
    }

    // 3) 하위 광물 고대 정련 (그룹 내 모든 하위 광물 동시 소모 + 천장 게이지 + 1회/10회/100회)
    const refineCardsHtml = PTE.Config.RARE_MATERIAL_ORDER.map(function (rmId) {
      const rm = PTE.Config.RARE_MATERIALS[rmId];
      const ownedMat = rareMats[rmId] || 0;
      const curPity = pity[rmId] || 0;
      const effRatePct = Math.round((rm.baseSuccessRate + (relicBonuses.refineSuccessBonusPct || 0) / 100) * 100);

      const allLower = rm.sourceMinerals.every(function (mId) {
        return lowerMinerals.indexOf(mId) !== -1;
      });
      const needTierIdx = Math.max.apply(null, rm.sourceMinerals.map(function (mId) { return PTE.Config.MINERALS[mId].tier; })) + 1;
      const unlockTierName = PTE.Config.MINERALS[PTE.Config.MINERAL_ORDER[needTierIdx]]
        ? PTE.Config.MINERALS[PTE.Config.MINERAL_ORDER[needTierIdx]].name
        : '상위';

      let maxAffordable = Infinity;
      const reqChips = rm.sourceMinerals.map(function (mId) {
        const mc = PTE.Config.MINERALS[mId];
        const have = Math.floor(player.ores[mId] || 0);
        const can = Math.floor(have / rm.orePerTry);
        if (can < maxAffordable) maxAffordable = can;
        const ok = allLower && have >= rm.orePerTry;
        return '<span class="ore-cost-chip ' + (ok ? 'ok' : 'lack') + '">' + mc.icon + ' ' + mc.name + ' <b>' + fmt(have) + '/' + fmt(rm.orePerTry) + '</b></span>';
      }).join('');
      if (!isFinite(maxAffordable)) maxAffordable = 0;

      const can1 = allLower && maxAffordable >= 1 && !isOffseason;
      const can10 = allLower && maxAffordable >= 2 && !isOffseason;
      const can100 = allLower && maxAffordable >= 11 && !isOffseason;
      const run10 = Math.min(10, maxAffordable);
      const run100 = Math.min(100, maxAffordable);

      return (
        '<div class="rare-mat-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<b style="color:' + rm.color + ';font-size:14px;">' + rm.icon + ' ' + escapeHtml(rm.name) + '</b>' +
            '<div style="display:flex;align-items:center;gap:6px;">' +
              (!allLower ? '<span class="badge">' + unlockTierName + ' 대장간 해금 필요</span>' : '') +
              '<span class="badge badge-gold">보유 ' + fmt(ownedMat) + '개</span>' +
            '</div>' +
          '</div>' +
          '<div class="text-sub" style="font-size:11.5px;margin:4px 0 6px;">성공률 <b class="text-emerald">' + effRatePct + '%</b> · 실패 시 천장 +' + rm.pityPerFail + '% (100% 시 다음 정련 확정)</div>' +
          '<div class="pity-bar-wrap">' +
            '<div class="pity-bar-head"><span>천장 게이지</span><b class="' + (curPity >= 100 ? 'text-gold' : 'text-sub') + '">' + curPity + '% / 100%' + (curPity >= 100 ? ' ✨다음 확정!' : '') + '</b></div>' +
            '<div class="progress-track"><div class="progress-fill" style="width:' + curPity + '%;background:' + (curPity >= 100 ? 'var(--gold)' : rm.color) + ';"></div></div>' +
          '</div>' +
          '<div class="text-sub" style="font-size:11px;margin-bottom:5px;">1회 정련 필요 광석 (모두 동시 소모 · 현재 최대 ' + fmt(maxAffordable) + '회 가능):</div>' +
          '<div class="ore-cost-grid" style="margin-bottom:8px;">' + reqChips + '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
            '<button type="button" class="btn btn-gold btn-xs" data-action="refine-ore" data-material="' + rm.id + '" data-count="1" ' + (!can1 ? 'disabled' : '') + '>1회 정련</button>' +
            '<button type="button" class="btn btn-emerald btn-xs" data-action="refine-ore" data-material="' + rm.id + '" data-count="10" ' + (!can10 ? 'disabled' : '') + '>' + (can10 && run10 < 10 ? run10 + '회 정련' : '10회 정련') + '</button>' +
            '<button type="button" class="btn btn-crimson btn-xs" data-action="refine-ore" data-material="' + rm.id + '" data-count="100" ' + (!can100 ? 'disabled' : '') + '>' + (can100 && run100 < 100 ? run100 + '회 정련' : '100회 정련') + '</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    // 4) 제국 유물 6종 공방
    const relicCardsHtml = PTE.Config.RELICS_CONFIG.order.map(function (rId) {
      const cfg = PTE.Config.RELICS_CONFIG.items[rId];
      const hasBp = relics.blueprints.indexOf(rId) !== -1;
      const isOwned = relics.owned.indexOf(rId) !== -1;
      const isEquipped = relics.equipped.indexOf(rId) !== -1;

      let canCraft = hasBp && !isOwned && !isOffseason;
      const costChips = Object.keys(cfg.cost || {}).map(function (rmId) {
        const rm = PTE.Config.RARE_MATERIALS[rmId];
        const need = cfg.cost[rmId];
        const have = rareMats[rmId] || 0;
        if (have < need) canCraft = false;
        return '<span class="ore-cost-chip ' + (have >= need ? 'ok' : 'lack') + '">' + rm.icon + ' ' + rm.name + ' <b>' + have + '/' + need + '</b></span>';
      }).join('');

      let btnHtml = '';
      if (isOwned) {
        btnHtml =
          '<button type="button" class="btn ' + (isEquipped ? 'btn-crimson' : 'btn-gold') + ' btn-sm" style="width:100%;" data-action="toggle-equip-relic" data-relic-id="' + rId + '" ' + (isOffseason ? 'disabled' : '') + '>' +
            (isEquipped ? '✕ 장착 해제' : '✨ 유물 장착 (' + relics.equipped.length + '/' + PTE.Config.RELICS_CONFIG.maxEquipped + ')') +
          '</button>';
      } else if (hasBp) {
        btnHtml =
          '<button type="button" class="btn btn-emerald btn-sm" style="width:100%;" data-action="craft-relic" data-relic-id="' + rId + '" ' + (!canCraft ? 'disabled' : '') + '>' +
            '🏛️ 유물 제작하기' +
          '</button>';
      } else {
        btnHtml = '<button type="button" class="btn btn-sm" style="width:100%;" disabled>🔒 탐험으로 설계도 발굴 필요</button>';
      }

      return (
        '<div class="relic-card ' + (isEquipped ? 'is-equipped' : (isOwned ? 'is-owned' : (hasBp ? 'has-bp' : 'is-locked'))) + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">' +
            '<b style="font-size:14.5px;color:' + (isEquipped ? 'var(--gold)' : 'var(--text-main)') + ';">' + cfg.icon + ' ' + escapeHtml(cfg.name) + '</b>' +
            (isEquipped ? '<span class="badge badge-gold">✨ 장착 중</span>' : (isOwned ? '<span class="badge badge-emerald">보유 중</span>' : (hasBp ? '<span class="badge badge-protected">📜 설계도 보유</span>' : '<span class="badge">미발견</span>'))) +
          '</div>' +
          '<div class="relic-flavor">"' + escapeHtml(cfg.flavor) + '"</div>' +
          '<div class="relic-effect-box">⚡ ' + escapeHtml(cfg.effectSummary) + '</div>' +
          (!isOwned ? '<div class="ore-cost-grid" style="margin:6px 0 8px;">' + costChips + '</div>' : '<div style="height:6px;"></div>') +
          btnHtml +
        '</div>'
      );
    }).join('');

    return (
      '<div class="panel panel-gold" style="margin-bottom:14px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<div>' +
            '<b>🏛️ 장착 중인 제국 유물 (' + relics.equipped.length + ' / ' + PTE.Config.RELICS_CONFIG.maxEquipped + ')</b> ' +
            '<small class="text-sub">(설계도·유물·레어 재료는 매 시즌 완전 초기화)</small>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + equippedCards + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="relic-top-grid">' +
        '<div class="panel">' +
          '<h3 class="panel-title">' +
            '<span>🧭 시간제 유적 탐험 (설계도 발굴)</span>' +
            '<span class="badge badge-emerald">설계도 ' + relics.blueprints.length + '/' + PTE.Config.RELICS_CONFIG.order.length + ' · 천장 ' + (exp.progressPct || 0) + '%</span>' +
          '</h3>' +
          '<div class="info-box" style="margin-bottom:10px;font-size:12px;color:var(--text-sub);">' +
            '병력 충전권과 무관하게 원정대를 파견해 유물 설계도를 찾습니다. 실패해도 <b>탐사 진척도</b>가 쌓여 100% 도달 시 미보유 설계도를 확정 획득합니다.' +
            (relicBonuses.expeditionTimeReductionPct > 0 ? ' <b class="text-gold">🗿 철인의 동상 효과로 원정 시간 -' + relicBonuses.expeditionTimeReductionPct + '% 적용 중!</b>' : '') +
          '</div>' +
          expBodyHtml +
        '</div>' +

        '<div class="panel">' +
          '<h3 class="panel-title"><span>⚗️ 하위 광물 고대 정련</span><span class="badge">실패 시 천장 게이지 누적</span></h3>' +
          '<div class="rare-mats-stack">' + refineCardsHtml + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="panel" style="margin-top:14px;">' +
        '<h3 class="panel-title"><span>🏛️ 제국 유물 공방 (6종 · 최대 2개 장착)</span><span class="badge badge-gold">시즌 한정</span></h3>' +
        '<div class="relic-cards-grid">' + relicCardsHtml + '</div>' +
      '</div>'
    );
  }

  function renderForgeSiegeSubTab(state, player, isOffseason) {
    const nowMs = Date.now();
    const ws = PTE.Engine.syncSiegeWorkshopDaily(player, nowMs);
    const remMidnightSec = PTE.Config.getSecondsUntilKstMidnight(nowMs);
    const lowerMinerals = PTE.Engine.getLowerTierMineralIds(player);

    if (!uiState.siegeCraftMineral || lowerMinerals.indexOf(uiState.siegeCraftMineral) === -1) {
      let bestM = lowerMinerals.length > 0 ? lowerMinerals[0] : null;
      lowerMinerals.forEach(function (lmId) {
        if (!bestM || (player.ores[lmId] || 0) > (player.ores[bestM] || 0)) bestM = lmId;
      });
      uiState.siegeCraftMineral = bestM;
    }

    let mineralSelectorHtml = '';
    if (lowerMinerals.length === 0) {
      mineralSelectorHtml =
        '<div class="info-box" style="margin-bottom:14px;border-color:var(--crimson);font-size:12.5px;">' +
          '🔒 <b>청동 대장간 해금 후 이용 가능</b> — 공성용 투석기와 성벽 보강재는 상위 대장간 해금 후 남는 <b>하위 광물</b>로 제작할 수 있습니다.' +
        '</div>';
    } else {
      const opts = lowerMinerals.map(function (lmId) {
        const lm = PTE.Config.MINERALS[lmId];
        return '<option value="' + lmId + '" ' + (uiState.siegeCraftMineral === lmId ? 'selected' : '') + '>' + lm.icon + ' ' + lm.name + ' 광석 (보유 ' + fmt(player.ores[lmId] || 0) + '개)</option>';
      }).join('');
      mineralSelectorHtml =
        '<div class="panel" style="margin-bottom:14px;padding:12px 14px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
            '<div><b>⛏️ 제작 투입 하위 광물 선택</b><br/><small class="text-sub">공성 병기 제작에 소모할 하위 티어 광석을 선택하세요.</small></div>' +
            '<select class="pte-select" style="min-width:210px;" data-siege-craft-mineral="true">' + opts + '</select>' +
          '</div>' +
        '</div>';
    }

    function renderWorkshopCard(itemType) {
      const cfg = PTE.Config.SIEGE_WORKSHOP_CONFIG[itemType];
      const stock = (ws.stock && ws.stock[itemType]) || 0;
      const job = ws.crafting ? ws.crafting[itemType] : null;
      const mins = Math.round(cfg.craftDurationSec / 60);
      const chosenM = uiState.siegeCraftMineral;
      const haveOre = chosenM ? Math.floor(player.ores[chosenM] || 0) : 0;
      const canStart = !job && !isOffseason && lowerMinerals.length > 0 && stock < cfg.maxDailyStock && haveOre >= cfg.oreCost;

      let jobHtml = '';
      const jobBtnLabel = cfg.icon + ' ' + cfg.name + ' 제작 시작 (' + mins + '분 · 하위 광물 ' + fmt(cfg.oreCost) + '개)';
      if (job) {
        const remSec = Math.max(0, Math.ceil((job.endsAtMs - nowMs) / 1000));
        const pct = Math.min(100, Math.max(0, Math.round(((cfg.craftDurationSec - remSec) / cfg.craftDurationSec) * 100)));
        const done = remSec <= 0;
        jobHtml =
          '<div class="siege-job-box ' + (done ? 'is-done' : '') + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;margin-bottom:5px;">' +
              '<b>' + (done ? '✓ 제작 완료!' : '⚒️ 제작 진행 중...') + '</b>' +
              '<span class="' + (done ? 'text-emerald' : 'text-gold') + '"><b>' + (done ? '수령 가능' : fmtMinSec(remSec) + ' 남음') + '</b></span>' +
            '</div>' +
            '<div class="progress-track" style="margin-bottom:8px;"><div class="progress-fill" style="width:' + pct + '%;background:' + (done ? 'var(--emerald)' : 'var(--gold)') + ';"></div></div>' +
            '<button type="button" class="btn ' + (done ? 'btn-emerald' : '') + ' btn-sm" style="width:100%;" data-action="claim-siege-craft" data-siege-type="' + itemType + '" ' + (!done || isOffseason ? 'disabled' : '') + '>' +
              (done ? '🎁 ' + cfg.name + ' 1개 수령하기' : '⏳ 제작 완료 대기 중') +
            '</button>' +
          '</div>';
      } else {
        jobHtml =
          '<button type="button" class="btn ' + (itemType === 'catapult' ? 'btn-crimson' : 'btn-emerald') + '" style="width:100%;margin-top:8px;" ' +
            'data-action="start-siege-craft" data-siege-type="' + itemType + '" ' + (!canStart ? 'disabled' : '') + '>' +
            jobBtnLabel +
          '</button>';
      }

      return (
        '<div class="panel panel-gold siege-workshop-card">' +
          '<h3 class="panel-title">' +
            '<span>' + cfg.icon + ' ' + escapeHtml(cfg.name) + '</span>' +
            '<span class="badge badge-gold">당일 보유 ' + stock + ' / ' + cfg.maxDailyStock + '</span>' +
          '</h3>' +
          '<div class="info-box" style="font-size:12px;color:var(--text-sub);margin-bottom:10px;">' + escapeHtml(cfg.desc) + '</div>' +
          '<div class="stat-row"><span>제작 소요 시간</span><b class="text-gold">' + mins + '분 / 개</b></div>' +
          '<div class="stat-row"><span>필요 하위 광물</span><b>' + fmt(cfg.oreCost) + '개</b></div>' +
          '<div class="stat-row"><span>사용 기한</span><b class="text-crimson">오늘 23:59까지 (당일 제작분 한정)</b></div>' +
          jobHtml +
        '</div>'
      );
    }

    const ownedCastles = PTE.Engine.getLordOwnedCaptureableCastles(state, player.id);
    const wallStock = (ws.stock && ws.stock.wall_reinforce) || 0;
    let ownedWallsHtml = '';
    if (ownedCastles.length === 0) {
      ownedWallsHtml = '<div class="text-muted" style="font-size:12px;text-align:center;padding:12px;">아직 점령 중인 관문·황실 성채가 없습니다.</div>';
    } else {
      ownedWallsHtml = '<div class="wall-install-grid">';
      ownedCastles.forEach(function (cfg) {
        const cName = PTE.Engine.getCastleName(state, cfg.id);
        const active = PTE.Engine.isCastleWallReinforced(state, cfg.id, nowMs);
        ownedWallsHtml +=
          '<div class="wall-install-row">' +
            '<div><b>' + (cfg.type === 'grand' ? '👑 ' : '🏯 ') + escapeHtml(cName) + '</b><br/><small class="' + (active ? 'text-gold' : 'text-sub') + '">' + (active ? '🧱 성벽 보강재 가동 중 (오늘 23:59까지)' : '보강재 미설치') + '</small></div>' +
            (active
              ? '<span class="badge badge-gold">✓ 가동 중</span>'
              : '<button type="button" class="btn btn-emerald btn-xs" data-action="install-wall-reinforce" data-castle-id="' + cfg.id + '" ' + (wallStock <= 0 || isOffseason ? 'disabled' : '') + '>🧱 설치 (' + wallStock + '개)</button>') +
          '</div>';
      });
      ownedWallsHtml += '</div>';
    }

    return (
      '<div class="info-box" style="margin-bottom:14px;border-color:rgba(245,197,66,0.45);font-size:12.5px;">' +
        '⏰ <b>당일 제작·당일 사용 규칙</b>: 공성용 투석기(30분)와 성벽 보강재(10분)는 <b>오늘(' + ws.dateKey + ') 제작한 물품만 사용 가능</b>하며, KST 자정(00:00)이 지나면 미사용 재고·설치 효과·미수령 제작분이 자동 만료됩니다. ' +
        '<span class="badge badge-crimson" style="margin-left:4px;">자정까지 ' + fmtTime(remMidnightSec) + '</span>' +
      '</div>' +
      mineralSelectorHtml +
      '<div class="siege-workshop-grid">' +
        renderWorkshopCard('catapult') +
        renderWorkshopCard('wall_reinforce') +
      '</div>' +
      '<div class="panel" style="margin-top:14px;">' +
        '<h3 class="panel-title"><span>🧱 내 점령지 성벽 보강재 빠른 설치</span><span class="badge badge-emerald">당일 보유 ' + wallStock + '개</span></h3>' +
        ownedWallsHtml +
      '</div>'
    );
  }

  function renderForgeTab(state) {
    const container = document.getElementById('view-forge');
    const player = PTE.Engine.getMyLord(state);
    if (!player) {
      container.innerHTML = renderSpectatorTabPlaceholder('대장간');
      return;
    }
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const subTabsHtml = buildForgeSubtabsHtml(player);
    const activeSub = uiState.forgeSubTab || 'craft';

    if (activeSub === 'refine') {
      container.innerHTML = subTabsHtml + renderForgeRefineSubTab(state, player, isOffseason);
      return;
    }
    if (activeSub === 'relic') {
      container.innerHTML = subTabsHtml + renderForgeRelicSubTab(state, player, isOffseason);
      return;
    }
    if (activeSub === 'siege') {
      container.innerHTML = subTabsHtml + renderForgeSiegeSubTab(state, player, isOffseason);
      return;
    }
    const mId = uiState.forgeMineral;
    const mCfg = PTE.Config.MINERALS[mId];
    const stageNum = player.forgeStages[mId] || 0;
    const unitId = uiState.forgeUnit;
    const unitCfg = PTE.Config.UNIT_TYPES[unitId];
    const slotId = uiState.forgeSlot;
    const slotCfg = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === slotId; });
    const craftLvBonus = PTE.Engine.getCraftLevelBonus(player);
    const masteryLv = (player.research && player.research.forgeMastery) || 0;
    const salvagePct = Math.round(PTE.Engine.getSalvageRefundRate(player) * 100);

    let mineralTabsHtml = '';
    PTE.Config.MINERAL_ORDER.forEach(function (id) {
      const mc = PTE.Config.MINERALS[id];
      const st = player.forgeStages[id] || 0;
      mineralTabsHtml +=
        '<button type="button" class="mineral-tab-btn ' + (id === mId ? 'active' : '') + (st === 0 ? ' locked' : '') + '" data-forge-mineral="' + id + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">' +
            '<b style="color:' + mc.color + ';font-size:12.5px;">' + mc.icon + ' ' + mc.name + '</b>' +
            '<span class="badge ' + mineralBadgeClass(id) + '">' + (st > 0 ? st + '단' : '잠김') + '</span>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-sub);margin-top:3px;">광석: ' + fmt(player.ores[id] || 0) + '</div>' +
        '</button>';
    });

    let forgeCtrlHtml = '';
    if (stageNum === 0) {
      const prevIdx = PTE.Config.MINERAL_ORDER.indexOf(mId) - 1;
      const prevCfg = prevIdx >= 0 ? PTE.Config.MINERALS[PTE.Config.MINERAL_ORDER[prevIdx]] : null;
      const prevMineCleared = prevCfg ? (player.mineCleared[prevCfg.id] || 0) : 0;
      forgeCtrlHtml =
        '<div class="info-box" style="margin-bottom:14px;">' +
          '<div class="text-sub">' +
            (prevCfg ? '<b>' + prevCfg.name + ' 대장간 5단계</b> + <b>' + prevCfg.name + ' 광산 20층 돌파</b> (현재 ' + prevMineCleared + '/20) 후 승급하면 ' + mCfg.name + ' 대장간 1단계가 해금됩니다.' : '') +
          '</div>' +
        '</div>';
    } else {
      const stCfg = PTE.Config.FORGE_STAGES[stageNum];
      const effMin = Math.min(stCfg.maxLv, stCfg.minLv + masteryLv * 2) + craftLvBonus;
      const effMax = stCfg.maxLv + craftLvBonus;
      let upgBtn = '';
      if (stageNum < 5) {
        const upgCost = mCfg.forgeUpgradeCosts[stageNum];
        upgBtn =
          '<button class="btn btn-gold btn-sm" data-action="upgrade-forge" data-mineral="' + mId + '" ' + (player.gold < upgCost || isOffseason ? 'disabled' : '') + '>' +
            (stageNum + 1) + '단계 업그레이드 (' + fmt(upgCost) + 'G)' +
          '</button>';
      } else if (mCfg.nextMineral && (player.forgeStages[mCfg.nextMineral] || 0) === 0) {
        const nextName = PTE.Config.MINERALS[mCfg.nextMineral].name;
        const pCost = mCfg.promoteToNextCost;
        const mineClearedCur = player.mineCleared[mId] || 0;
        const canPromote = mineClearedCur >= 20 && player.gold >= pCost && !isOffseason;
        upgBtn =
          '<button class="btn btn-emerald btn-sm" data-action="promote-forge" data-mineral="' + mId + '" ' + (!canPromote ? 'disabled' : '') + '>' +
            '✨ ' + nextName + ' 1단계 승급 (' + fmt(pCost) + 'G · ' + mCfg.name + '광산 ' + mineClearedCur + '/20)' +
          '</button>';
      } else {
        upgBtn = '<span class="badge badge-emerald">최고 단계 달성</span>';
      }

      forgeCtrlHtml =
        '<div class="info-box" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">' +
          '<div>' +
            '<div><b style="color:' + mCfg.color + '">' + mCfg.icon + ' ' + mCfg.name + ' 대장간 ' + stageNum + '단계</b> ' +
              '<span class="badge ' + (effMax > 100 ? 'badge-masterwork' : '') + '">Lv ' + effMin + '~' + effMax + (effMax > 100 ? ' ✨명품 가능' : '') + '</span>' +
              (craftLvBonus > 0 ? ' <span class="badge badge-gold">🔨 단골 +' + craftLvBonus + 'Lv</span>' : '') +
              (masteryLv > 0 ? ' <span class="badge badge-emerald">✨ 장인술 Lv.' + masteryLv + '</span>' : '') +
            '</div>' +
            '<div class="text-sub" style="font-size:12px;margin-top:2px;">' + stCfg.desc + '</div>' +
          '</div>' +
          upgBtn +
        '</div>';
    }

    let unitTabsHtml = '';
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const uc = PTE.Config.UNIT_TYPES[u];
      unitTabsHtml +=
        '<button type="button" class="unit-subtab ' + (u === unitId ? 'active' : '') + '" data-forge-unit="' + u + '">' +
          uc.icon + ' ' + uc.name + ' 일괄장비' +
        '</button>';
    });

    let slotsHtml = '';
    PTE.Config.EQUIP_SLOTS.forEach(function (sl) {
      const equipped = player.equipment[unitId][sl.id];
      const slotLabel = sl.id === 'sub' ? unitCfg.subSlotName : sl.name;
      const catTag =
        sl.category === 'attack' ? '공격력' :
        sl.category === 'defense' ? '체력' :
        unitCfg.subStatLabel.replace(' 증가', '');

      const tooltipText =
        sl.category === 'attack' ? slotLabel + ': 병종 공격력 증가' :
        sl.category === 'defense' ? slotLabel + ': 병종 체력(HP) 증가' :
        unitId === 'cavalry' ? '마갑: 기병 방어력 증가 (방어/(방어+적공격×1.5)로 최대 60% 피해 감소)' :
        unitId === 'infantry' ? '방패: 보병 블럭 확률(최대 50%) 및 보조 체력 증가' :
        '화살통: 궁병 공격속도 및 보조 공격력 증가';

      let bodyHtml = '<div class="text-muted" style="font-size:12px;margin-top:8px;">미장착</div>';
      if (equipped) {
        let subLines = '';
        equipped.subOptions.forEach(function (o) {
          subLines += '<div class="slot-sub-line">• ' + formatSubOption(o) + '</div>';
        });
        const mwBadge = equipped.level > 100 ? ' <span class="badge badge-masterwork">✨명품</span>' : '';
        bodyHtml =
          '<div class="slot-item-name" style="color:' + mineralColor(equipped.mineral) + '">' + equipped.name + ' Lv.' + equipped.level + mwBadge + '</div>' +
          '<div class="slot-stat-line">' + formatMainStats(equipped) + '</div>' +
          subLines;
      }

      slotsHtml +=
        '<div class="equip-slot-card ' + (sl.id === slotId ? 'selected' : '') + '" data-forge-slot="' + sl.id + '">' +
          '<div class="slot-head">' +
            '<span>' + sl.icon + ' ' + slotLabel + '</span>' +
            '<div style="display:flex;align-items:center;gap:4px;">' +
              '<span class="badge">' + catTag + '</span>' +
              '<button type="button" class="btn-info-chip" data-action="open-equip-info" data-unit-id="' + unitId + '" data-slot-id="' + sl.id + '" aria-label="장비 상세 정보">ℹ️</button>' +
            '</div>' +
          '</div>' +
          '<div>' + bodyHtml + '</div>' +
        '</div>';
    });

    const oreCost = PTE.Engine.getCraftOreCost(player, mId);
    const haveOre = Math.floor(player.ores[mId] || 0);
    const affordableCrafts = oreCost > 0 ? Math.floor(haveOre / oreCost) : 0;
    const batchCount = Math.min(10, affordableCrafts);
    const tenOreCost = oreCost * 10;
    const targetSlotLabel = slotId === 'sub' ? unitCfg.subSlotName : slotCfg.name;
    const canCraftOne = !isOffseason && stageNum >= 1 && affordableCrafts >= 1;
    const canCraftBatch = !isOffseason && stageNum >= 1 && batchCount >= 1;

    const batchBtnLabel =
      batchCount >= 10
        ? '🔥 10회 연속 제작 (광석 ' + fmt(tenOreCost) + '개)'
        : batchCount >= 1
          ? '🔥 ' + batchCount + '회 연속 제작 (총 ' + fmt(batchCount * oreCost) + '개 · 10회분 ' + fmt(tenOreCost) + '개 중 가능분)'
          : '🔥 10회 연속 제작 (광석 ' + fmt(tenOreCost) + '개 필요 · 부족)';

    const autoCfg = PTE.Engine.getAutoSalvageSettings(state);
    const inv = Array.isArray(player.inventory) ? player.inventory : [];

    // 보호 옵션 개수 집계 (8종 부가옵션 체크 수 + 2줄 보호 ON 여부)
    let protectedSubCount = 0;
    PTE.Config.SUB_OPTION_KEYS.forEach(function (subKey) {
      if (autoCfg.protectedSubOptions && autoCfg.protectedSubOptions[subKey]) {
        protectedSubCount += 1;
      }
    });
    const totalProtectedCount = protectedSubCount + (autoCfg.protectTwoSubOptions ? 1 : 0);

    // ③ 1줄짜리 컴팩트 자동정리 요약 바
    const autoSalvageCompactBarHtml =
      '<div class="auto-salvage-compact-bar">' +
        '<label class="compact-autosalvage-toggle" title="제작 시 보호 필터 외 하위 장비 자동 분해·환급 (' + salvagePct + '%)">' +
          '<input type="checkbox" data-toggle-auto-salvage ' + (autoCfg.enabled ? 'checked' : '') + ' />' +
          '<span class="compact-toggle-track"><span class="compact-toggle-thumb"></span></span>' +
          '<span class="compact-toggle-text">⚙️ 자동정리 <b class="' + (autoCfg.enabled ? 'text-emerald' : 'text-muted') + '">' + (autoCfg.enabled ? 'ON' : 'OFF') + '</b></span>' +
        '</label>' +
        '<span class="compact-bar-divider" aria-hidden="true">|</span>' +
        '<span class="compact-protect-count" title="부가옵션 2줄 보호 ' + (autoCfg.protectTwoSubOptions ? 'ON' : 'OFF') + ' · 개별 부가옵션 ' + protectedSubCount + '종">' +
          '🛡️ 보호 옵션 <b class="text-gold">' + totalProtectedCount + '개</b>' +
        '</span>' +
        '<button type="button" class="btn btn-sm compact-filter-btn" data-ui-action="open-salvage-filter">필터 설정</button>' +
      '</div>';

    // ④ [방금 제작된 장비] 결과 카드 영역 (버튼 바로 아래에 항상 고정 배치)
    const nowMs = Date.now();
    const pending = state.pendingCraft;
    let latestCraftHtml = '';

    if (pending) {
      const pUnitCfg = PTE.Config.UNIT_TYPES[pending.unitId];
      const pSlotCfg = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === pending.slotId; });
      const pSlotLabel = pending.slotId === 'sub' ? pUnitCfg.subSlotName : (pSlotCfg ? pSlotCfg.name : pending.slotId);
      const curItem = player.equipment[pending.unitId][pending.slotId];
      const evalPending = PTE.Engine.evaluateItemAgainstEquipped(player, pending, autoCfg);
      const curUnitStats = PTE.Engine.computeUnitStats(player, pending.unitId, null, state);
      const nextUnitStats = PTE.Engine.computeUnitStats(player, pending.unitId, pending, state);
      const powerDiff = nextUnitStats.unitPower - curUnitStats.unitPower;
      const diffBadge =
        powerDiff > 0 ? '<span class="badge badge-emerald craft-delta-badge">▲ 전투력 +' + fmt(powerDiff) + '</span>' :
        powerDiff < 0 ? '<span class="badge badge-crimson craft-delta-badge">▼ 전투력 ' + fmt(powerDiff) + '</span>' :
                        '<span class="badge craft-delta-badge">━ 변화 없음</span>';
      const protectBadge = evalPending.isProtected
        ? '<span class="badge badge-protected">🛡️ 보호됨 (' + escapeHtml(evalPending.protectionReasons.join(', ')) + ')</span>'
        : '';
      const isFlash = uiState.lastCraftFlashId === pending.id && (nowMs - uiState.lastCraftFlashAt) < 1800;

      const curCompareStrip = curItem
        ? '<div class="latest-craft-compare-strip">' +
            '<span class="text-sub">현재 장착:</span> ' +
            '<b style="color:' + mineralColor(curItem.mineral) + '">' + curItem.name + ' Lv.' + curItem.level + '</b> ' +
            '<span class="text-sub">(' + formatMainStats(curItem) + ')</span>' +
          '</div>'
        : '<div class="latest-craft-compare-strip text-emerald">✨ 현재 빈 슬롯입니다 — 바로 장착하면 즉시 전투력이 상승합니다!</div>';

      const defDiffLine = pending.unitId === 'cavalry' && pending.slotId === 'sub'
        ? '<div class="text-gold" style="font-size:11.5px;margin-top:4px;">예상 피해 감소율: ' + curUnitStats.estDefReductionPct + '% → <b>' + nextUnitStats.estDefReductionPct + '%</b></div>'
        : '';

      latestCraftHtml =
        '<div class="latest-craft-card has-item ' + (isFlash ? 'craft-flash-anim' : '') + '" id="forge-latest-craft-card">' +
          '<div class="latest-craft-head">' +
            '<div class="latest-craft-title">✨ 방금 제작된 장비 <small class="text-sub">(' + pUnitCfg.icon + ' ' + pUnitCfg.name + ' · ' + pSlotLabel + ')</small></div>' +
            '<div class="latest-craft-badges">' + diffBadge + protectBadge + '</div>' +
          '</div>' +
          '<div class="latest-craft-body">' +
            '<div class="latest-craft-name-row">' +
              '<span class="slot-item-name" style="color:' + mineralColor(pending.mineral) + ';font-size:15px;">' + pending.name + ' Lv.' + pending.level + '</span>' +
              (pending.level > 100 ? '<span class="badge badge-masterwork">✨ Lv.101 명품!</span>' : '') +
            '</div>' +
            '<div class="slot-stat-line" style="font-size:13px;margin:4px 0;">' + formatMainStats(pending) + '</div>' +
            (pending.subOptions && pending.subOptions.length
              ? '<div class="latest-craft-subs">' + pending.subOptions.map(function (o) { return '<span class="slot-sub-pill">• ' + formatSubOption(o) + '</span>'; }).join('') + '</div>'
              : '<div class="text-muted" style="font-size:11.5px;">부가옵션 없음</div>') +
            defDiffLine +
            curCompareStrip +
          '</div>' +
          '<div class="latest-craft-actions">' +
            '<button type="button" class="btn btn-gold" data-action="equip-pending" style="flex:1.4;" ' + (isOffseason ? 'disabled' : '') + '>✓ 바로 장착</button>' +
            '<button type="button" class="btn btn-crimson" data-action="salvage-pending" style="flex:1;" ' + (isOffseason ? 'disabled' : '') + '>♻️ 분해 (' + salvagePct + '%)</button>' +
            '<button type="button" class="btn btn-sm" data-action="store-pending" style="flex:0.75;">🎒 보관</button>' +
          '</div>' +
        '</div>';
    } else if (uiState.lastAutoSalvageNotice && uiState.lastAutoSalvageNotice.item) {
      const notice = uiState.lastAutoSalvageNotice;
      const nItem = notice.item;
      const nUnit = PTE.Config.UNIT_TYPES[nItem.unitId];
      const isFlash = (nowMs - notice.at) < 1800;
      const pDelta = notice.unitPowerDelta || 0;
      latestCraftHtml =
        '<div class="latest-craft-card is-auto-salvaged ' + (isFlash ? 'craft-flash-anim' : '') + '" id="forge-latest-craft-card">' +
          '<div class="latest-craft-head">' +
            '<div class="latest-craft-title">♻️ 방금 제작된 장비 (자동 정리됨)</div>' +
            '<span class="badge badge-crimson craft-delta-badge">▼ 전투력 ' + fmt(pDelta) + '</span>' +
          '</div>' +
          '<div class="latest-craft-body" style="font-size:12.5px;">' +
            '<span style="color:' + mineralColor(nItem.mineral) + ';font-weight:700;">' + (nUnit ? nUnit.icon + ' ' : '') + nItem.name + ' Lv.' + nItem.level + '</span> ' +
            '<span class="text-sub">(' + formatMainStats(nItem) + ')</span><br/>' +
            '<span class="text-emerald">하위 장비 자동 분해 완료 → ' + escapeHtml(notice.mineralName) + ' 광석 <b>+' + fmt(notice.refundOre) + '개</b> 환급 (' + notice.refundPct + '%)</span>' +
          '</div>' +
        '</div>';
    } else {
      latestCraftHtml =
        '<div class="latest-craft-card is-empty" id="forge-latest-craft-card">' +
          '<div class="latest-craft-empty-text">' +
            '⚒️ <b>방금 제작된 장비</b> — 위 <b>[1회 제작]</b>을 누르면 결과와 전투력 증감(▲/▼), [바로 장착]/[분해] 버튼이 이곳에 바로 표시됩니다.' +
          '</div>' +
        '</div>';
    }

    // 보관 장비 인벤토리(장비 정리칸) 렌더링 — 항상 표시 + 일괄 분해(보호 외 / 하위 티어) + 개별 잠금(🔒)
    const previewNonProt = PTE.Engine.previewBulkSalvage(state, 'non_protected');
    const previewLower = PTE.Engine.previewBulkSalvage(state, 'lower_tier');
    const oreSaleOverview = PTE.Engine.getOreSaleOverview(state, player.id);

    function formatRefundSummaryInline(refundByMineral) {
      const parts = PTE.Config.MINERAL_ORDER
        .filter(function (id) { return refundByMineral[id] > 0; })
        .map(function (id) {
          const mc = PTE.Config.MINERALS[id];
          return '<b style="color:' + mc.color + '">' + mc.icon + ' ' + mc.name + ' +' + fmt(refundByMineral[id]) + '</b>';
        });
      return parts.length ? parts.join(' · ') : '<span class="text-muted">없음</span>';
    }

    let invBodyHtml = '';
    if (inv.length === 0) {
      invBodyHtml =
        '<div class="info-box" style="text-align:center;color:var(--text-sub);padding:18px;font-size:12.5px;">' +
          '현재 정리칸(인벤토리)에 보관된 장비가 없습니다. 연속 제작이나 장비 교체 시 보관된 장비가 이곳에 쌓입니다.' +
        '</div>';
    } else {
      let invCardsHtml = '';
      inv.slice(0, 40).forEach(function (item) {
        const ev = PTE.Engine.evaluateItemAgainstEquipped(player, item, autoCfg);
        const uCfg = PTE.Config.UNIT_TYPES[item.unitId];
        const isLocked = !!item.locked;
        const cardCls = (isLocked ? 'is-locked ' : '') + (ev.isSuperior ? 'is-superior' : (ev.isProtected ? 'is-protected' : ''));
        let statusBadge = '';
        if (isLocked) {
          statusBadge = '<span class="badge badge-gold">🔒 잠금</span>';
        } else if (ev.isSuperior) {
          statusBadge = '<span class="badge badge-emerald">▲ 상위 (+' + fmt(ev.baseScoreDiff) + ')</span>';
        } else if (ev.isProtected) {
          statusBadge = '<span class="badge badge-protected">🛡️ 보호됨</span>';
        } else if (ev.isInferior) {
          statusBadge = '<span class="badge badge-crimson">▼ 하위 (' + fmt(ev.baseScoreDiff) + ')</span>';
        } else {
          statusBadge = '<span class="badge">동급</span>';
        }
        const reasonLine = ev.protectionReasons.length > 0
          ? '<div style="font-size:11px;color:#7dd3fc;margin-top:2px;">보호 필터: ' + escapeHtml(ev.protectionReasons.join(', ')) + '</div>'
          : '';
        const subsHtml = item.subOptions && item.subOptions.length
          ? item.subOptions.map(function (o) { return '<div class="slot-sub-line">• ' + formatSubOption(o) + '</div>'; }).join('')
          : '<div class="text-muted" style="font-size:11px;">부가옵션 없음</div>';
        const mwBadge = item.level > 100 ? ' <span class="badge badge-masterwork">✨명품</span>' : '';
        const pDeltaText = ev.unitPowerDelta >= 0
          ? '<span class="text-emerald">전투력 +' + fmt(ev.unitPowerDelta) + '</span>'
          : '<span class="text-crimson">전투력 ' + fmt(ev.unitPowerDelta) + '</span>';

        invCardsHtml +=
          '<div class="inventory-card ' + cardCls.trim() + '">' +
            '<div>' +
              '<div class="inventory-card-head">' +
                '<div class="slot-item-name" style="color:' + mineralColor(item.mineral) + ';font-size:13px;">' +
                  uCfg.icon + ' ' + item.name + ' Lv.' + item.level + mwBadge +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:5px;">' +
                  statusBadge +
                  '<button type="button" class="btn-lock-toggle ' + (isLocked ? 'locked' : '') + '" data-action="toggle-inv-lock" data-item-id="' + item.id + '" title="' + (isLocked ? '잠금 해제' : '잠금 설정 (일괄 분해 제외)') + '">' + (isLocked ? '🔒' : '🔓') + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="slot-stat-line">' + formatMainStats(item) + ' · <small>' + pDeltaText + '</small></div>' +
              subsHtml +
              reasonLine +
            '</div>' +
            '<div class="inventory-card-actions">' +
              '<button type="button" class="btn btn-gold btn-sm" data-action="equip-inv-item" data-item-id="' + item.id + '" style="flex:1;" ' + (isOffseason ? 'disabled' : '') + '>✓ 장착</button>' +
              '<button type="button" class="btn btn-sm" data-action="salvage-inv-item" data-item-id="' + item.id + '" style="flex:1;" ' + (isOffseason || isLocked ? 'disabled' : '') + ' title="' + (isLocked ? '잠금 해제 후 분해 가능' : '개별 분해') + '">' + (isLocked ? '🔒 잠김' : '♻️ 분해') + '</button>' +
            '</div>' +
          '</div>';
      });
      invBodyHtml =
        '<div class="inventory-list">' + invCardsHtml + '</div>' +
        (inv.length > 40 ? '<div class="text-sub" style="font-size:11.5px;margin-top:8px;">최신 40개까지 표시 중 (일괄 분해 버튼으로 빠르게 정리하세요)</div>' : '');
    }

    const previewLineHtml =
      '<div class="inv-preview-bar">' +
        '<span>♻️ <b>보호 외 일괄 분해</b> 예상 환급 (' + previewNonProt.refundPct + '%): ' +
          (previewNonProt.targetCount > 0
            ? '<b>' + previewNonProt.targetCount + '개</b> → ' + formatRefundSummaryInline(previewNonProt.refundByMineral)
            : '<span class="text-muted">대상 0개 (잠금/보호 필터 제외)</span>') +
        '</span>' +
        (previewLower.targetCount > 0
          ? '<span>⬇️ 하위 티어만: <b>' + previewLower.targetCount + '개</b> (' + formatRefundSummaryInline(previewLower.refundByMineral) + ')</span>'
          : '') +
      '</div>';

    const inventoryHtml =
      '<div class="panel" style="margin-top:14px;">' +
        '<div class="inv-toolbar">' +
          '<h3 class="panel-title" style="margin:0;border:none;padding:0;">' +
            '<span>🎒 장비 정리칸 · 인벤토리 (' + inv.length + '개)</span>' +
          '</h3>' +
          '<div class="inv-bulk-btns">' +
            '<button type="button" class="btn btn-crimson btn-sm" data-action="open-bulk-salvage" data-salvage-mode="non_protected" ' + (previewNonProt.targetCount === 0 || isOffseason ? 'disabled' : '') + '>' +
              '♻️ 보호 외 일괄 분해 (' + previewNonProt.targetCount + '개)' +
            '</button>' +
            '<button type="button" class="btn btn-sm" data-action="open-bulk-salvage" data-salvage-mode="lower_tier" ' + (previewLower.targetCount === 0 || isOffseason ? 'disabled' : '') + ' title="잠금 제외, 현재 최고 해금 대장간(' + previewLower.highestForgeMineralName + ')보다 낮은 티어 장비만 분해">' +
              '⬇️ 하위 티어만 일괄 분해 (' + previewLower.targetCount + '개)' +
            '</button>' +
          '</div>' +
        '</div>' +
        previewLineHtml +
        invBodyHtml +
      '</div>' +
      '<div class="ore-sale-inline-banner">' +
        '<div>' +
          '<b class="text-gold" style="font-size:13.5px;">💰 불필요한 하위 광물 금화(골드) 판매</b>' +
          '<div class="text-sub" style="font-size:12px;margin-top:2px;">' +
            (oreSaleOverview.sellableMineralCount > 0
              ? '현재 대장간 [' + oreSaleOverview.highestForgeMineralName + '] 미만 하위 광물 ' + oreSaleOverview.sellableMineralCount + '종 판매 가능 · 보유 ' + fmt(oreSaleOverview.totalSellableOres) + '개 → 예상 <b class="text-gold">+' + fmt(oreSaleOverview.totalSellableGold) + 'G</b>'
              : '현재 [' + oreSaleOverview.highestForgeMineralName + '] 대장간 단계입니다. 청동 이상 승급 후 이전 티어 광물 판매가 해금됩니다.') +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-gold btn-sm" data-action="open-ore-sale">💰 하위 광물 판매 창 열기</button>' +
          (oreSaleOverview.totalSellableGold > 0 && !isOffseason
            ? '<button type="button" class="btn btn-emerald btn-sm" data-action="sell-all-ores">⚡ 일괄 판매 (+' + fmt(oreSaleOverview.totalSellableGold) + 'G)</button>'
            : '') +
        '</div>' +
      '</div>';

    const uStats = PTE.Engine.computeUnitStats(player, unitId, null, state);
    const caps = PTE.Config.COMBAT_RULES.caps;

    function capBar(label, val, rawVal, maxCap) {
      const pct = Math.min(100, (val / maxCap) * 100);
      const isCapped = rawVal >= maxCap;
      return (
        '<div class="cap-bar-row">' +
          '<div class="cap-bar-head">' +
            '<span>' + label + '</span>' +
            '<span><b class="' + (isCapped ? 'text-gold' : '') + '">' + val + '%</b> <small class="text-muted">/ 최대 ' + maxCap + '%</small>' + (isCapped ? ' <span class="text-gold">(상한)</span>' : '') + '</span>' +
          '</div>' +
          '<div class="cap-bar-track"><div class="cap-bar-fill ' + (isCapped ? 'capped' : '') + '" style="width:' + pct + '%"></div></div>' +
        '</div>'
      );
    }

    container.innerHTML =
      subTabsHtml +
      '<div class="forge-layout">' +
        '<div>' +
          '<div class="panel panel-gold">' +
            '<h3 class="panel-title"><span>⚒️ 대장간 (병종 일괄 장비)</span><span class="text-sub" style="font-size:12px;">공격 3종=공격력 · 방어구 4종=체력 · 마갑=방어력</span></h3>' +
            '<div class="mineral-tabs">' + mineralTabsHtml + '</div>' +
            forgeCtrlHtml +
            '<div class="unit-subtabs">' + unitTabsHtml + '</div>' +
            '<div class="equip-slots-grid">' + slotsHtml + '</div>' +
            '<div class="craft-action-row">' +
              '<button class="btn btn-gold craft-btn-main" data-action="craft-equip" ' + (!canCraftOne ? 'disabled' : '') + '>' +
                '🔨 1회 제작 [' + unitCfg.name + ' ' + targetSlotLabel + ']<br/><small>(' + mCfg.name + ' 광석 ' + fmt(oreCost) + '개)</small>' +
              '</button>' +
              '<button class="btn btn-emerald craft-btn-main" data-action="craft-equip-10" ' + (!canCraftBatch ? 'disabled' : '') + '>' +
                batchBtnLabel +
              '</button>' +
            '</div>' +
            autoSalvageCompactBarHtml +
            latestCraftHtml +
          '</div>' +
          inventoryHtml +
        '</div>' +

        '<div class="panel">' +
          '<h3 class="panel-title">' +
            '<span>' + unitCfg.icon + ' ' + unitCfg.name + ' 합산 전투 스탯</span>' +
            '<span class="badge badge-gold">1인 전투력 ' + fmt(uStats.unitPower) + '</span>' +
          '</h3>' +
          '<div class="stat-row"><span>최종 공격력</span><b>' + fmt(uStats.atk) + ' <small class="text-emerald">(전체 공 +' + uStats.atkPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>최종 체력 (방어구 4종)</span><b>' + fmt(uStats.hp) + ' <small class="text-emerald">(전체 체 +' + uStats.hpPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>최종 방어력' + (unitId === 'cavalry' ? ' (마갑)' : '') + '</span><b class="' + (unitId === 'cavalry' ? 'text-gold' : '') + '">' + fmt(uStats.def) + '</b></div>' +
          '<div class="stat-row"><span>예상 피해 감소율 (동급 ATK ' + fmt(uStats.refAtkForDef) + ' 기준)</span><b class="' + (unitId === 'cavalry' ? 'text-gold' : 'text-emerald') + '">-' + uStats.estDefReductionPct + '%</b></div>' +
          '<div class="stat-row"><span>공격속도</span><b>' + uStats.atkSpeed + ' <small class="text-sub">(+' + uStats.atkSpeedPct + '%)</small></b></div>' +
          '<div class="stat-row"><span>치명타 피해 배율</span><b>' + (150 + uStats.critDamage).toFixed(1) + '%</b></div>' +
          '<div class="stat-row"><span>턴당 체력회복%</span><b>+' + uStats.regenPct + '%</b></div>' +
          '<div class="stat-row"><span>흡혈%</span><b>+' + uStats.lifestealPct + '%</b></div>' +
          '<hr style="border:none;border-top:1px solid var(--border-iron);margin:12px 0;" />' +
          '<div class="info-label" style="margin-bottom:8px;">확률 및 방어 상한 현황</div>' +
          capBar('방어력 피해 감소율 (동급 기준)', uStats.estDefReductionPct, uStats.raw.defReductionPct, uStats.defReductionCap) +
          capBar('치명타 확률', uStats.critRate, uStats.raw.critRate, caps.critRate) +
          capBar('블럭 확률 (방패)', uStats.blockRate, uStats.raw.blockRate, uStats.blockCap) +
          capBar('회피 확률', uStats.evasion, uStats.raw.evasion, caps.evasion) +
          capBar('더블공격 확률', uStats.doubleAttack, uStats.raw.doubleAttack, caps.doubleAttack) +
          '<div class="info-box" style="margin-top:12px;font-size:11.5px;color:var(--text-sub);">' +
            '💡 <b>방어 공식</b>: <code>방어력 / (방어력 + 공격자 공격력 × 1.5)</code>, 최대 ' + uStats.defReductionCap + '% 감소 (최소 피해 1 보장).' +
            (unitId === 'infantry' && uStats.counterAttackPct > 0 ? '<br/>🛡️ <b>방패 숙련</b>: 블럭 발동 시 공격력의 ' + uStats.counterAttackPct + '% 반격!' : '') +
            (unitId === 'cavalry' && uStats.firstChargeBonusPct > 0 ? '<br/>🐎 <b>중갑 기마술</b>: 첫 타격 돌격 피해 +' + uStats.firstChargeBonusPct + '%!' : '') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  // ========================
  // 6. 탭 5: 연구소 (3개 카테고리 · 16종 연구)
  // ========================

  function renderResearchTab(state) {
    const container = document.getElementById('view-research');
    const player = PTE.Engine.getMyLord(state);
    if (!player) {
      container.innerHTML = renderSpectatorTabPlaceholder('연구소');
      return;
    }
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const activeCat = uiState.researchCategory || 'resource';

    let catTabsHtml = '<div class="research-cat-tabs">';
    PTE.Config.RESEARCH_CATEGORIES.forEach(function (cat) {
      const items = PTE.Config.RESEARCH_ORDER.filter(function (id) {
        return PTE.Config.RESEARCH_CONFIG[id].category === cat.id;
      });
      const totalLv = items.reduce(function (acc, id) { return acc + (player.research[id] || 0); }, 0);
      const maxSum = items.reduce(function (acc, id) { return acc + PTE.Config.RESEARCH_CONFIG[id].maxLevel; }, 0);
      catTabsHtml +=
        '<button type="button" class="research-cat-btn ' + (cat.id === activeCat ? 'active' : '') + '" data-research-cat="' + cat.id + '">' +
          '<div style="display:flex;justify-content:space-between;width:100%;align-items:center;">' +
            '<b style="font-size:14.5px;">' + cat.icon + ' ' + cat.name + '</b>' +
            '<span class="badge badge-gold">' + totalLv + ' / ' + maxSum + '</span>' +
          '</div>' +
          '<small class="text-sub">' + cat.desc + '</small>' +
        '</button>';
    });
    catTabsHtml += '</div>';

    let cardsHtml = '';
    PTE.Config.RESEARCH_ORDER.forEach(function (rId) {
      const cfg = PTE.Config.RESEARCH_CONFIG[rId];
      if (cfg.category !== activeCat) return;
      const lv = player.research[rId] || 0;
      const isMax = lv >= cfg.maxLevel;
      const cost = PTE.Engine.getResearchCost(state, rId, lv);
      const curText = cfg.effectFormatter ? cfg.effectFormatter(lv) : ('+' + (lv * cfg.bonusPerLevel) + cfg.unit);
      const nextText = isMax ? 'MAX' : (cfg.effectFormatter ? cfg.effectFormatter(lv + 1) : ('+' + ((lv + 1) * cfg.bonusPerLevel) + cfg.unit));

      cardsHtml +=
        '<div class="panel panel-gold research-card" data-research-card="' + rId + '">' +
          '<div>' +
            '<h3 class="panel-title">' +
              '<span>' + cfg.icon + ' ' + cfg.name + '</span>' +
              '<div style="display:flex;align-items:center;gap:5px;">' +
                '<span class="badge badge-gold">Lv.' + lv + ' / ' + cfg.maxLevel + '</span>' +
                '<button type="button" class="btn-info-chip" data-action="open-research-info" data-research-id="' + rId + '" aria-label="연구 상세">ℹ️</button>' +
              '</div>' +
            '</h3>' +
            '<p class="text-sub" style="margin:0 0 12px;font-size:12.5px;">' + cfg.desc + '</p>' +
            '<div class="progress-track"><div class="progress-fill" style="width:' + ((lv / cfg.maxLevel) * 100) + '%"></div></div>' +
            '<div class="info-box" style="margin-top:10px;">' +
              '<div class="info-label">현재 효과</div>' +
              '<div style="font-size:13px;font-weight:700;color:var(--emerald);margin-top:2px;">' + curText + '</div>' +
              (isMax
                ? ''
                : '<div class="info-label" style="margin-top:6px;">다음 단계 (Lv.' + (lv + 1) + ')</div><div style="font-size:12.5px;font-weight:700;color:var(--gold);margin-top:2px;">' + nextText + '</div>') +
            '</div>' +
          '</div>' +
          '<button class="btn btn-gold" data-action="upgrade-research" data-research="' + rId + '" ' + (isMax || player.gold < cost || isOffseason ? 'disabled' : '') + '>' +
            (isMax ? '연구 완료 (최대 단계)' : '연구 진행 (' + fmt(cost) + ' 골드)') +
          '</button>' +
        '</div>';
    });

    container.innerHTML = catTabsHtml + '<div class="research-grid">' + cardsHtml + '</div>';
  }

  // ========================
  // 7. 탭 6: 명예의 전당 (Hall of Fame)
  // ========================

  function renderTitleAwardsGrid(titles) {
    let html = '<div class="titles-award-grid">';
    PTE.Config.SEASON_TITLE_ORDER.forEach(function (tId) {
      const def = PTE.Config.SEASON_TITLES[tId];
      const w = titles && titles[tId] ? titles[tId] : null;
      const metricUnit =
        tId === 'champion' ? '점' :
        tId === 'pioneer' ? '단계' :
        tId === 'blacksmith' ? '회 제작' : '승';
      html +=
        '<div class="title-award-card ' + (tId === 'champion' ? 'is-champ-award' : '') + '">' +
          '<div class="title-award-icon">' + def.icon + '</div>' +
          '<div style="font-weight:700;font-size:12.5px;color:var(--gold);">' + def.name + '</div>' +
          '<div class="text-muted" style="font-size:11px;margin-bottom:6px;">' + def.metricLabel + '</div>' +
          (w
            ? '<div style="font-weight:700;font-size:13px;"><span class="lord-dot" style="background:' + w.color + '"></span>' + escapeHtml(w.lordName) + '</div>' +
              '<div class="text-emerald" style="font-size:11.5px;margin-top:2px;">' + fmt(w.metricValue) + metricUnit + '</div>'
            : '<div class="text-muted" style="font-size:12px;">수상자 없음</div>') +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function renderRankingsTableHtml(rankings, myUid) {
    let rows = '';
    if (!rankings || rankings.length === 0) {
      rows = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:12px;">참여 기록이 없습니다.</td></tr>';
    } else {
      rankings.forEach(function (r) {
        const isChamp = r.rank === 1;
        const isMe = !!(myUid && r.lordId === myUid);
        rows +=
          '<tr class="' + (isMe ? 'is-player ' : '') + (isChamp ? 'is-champion' : '') + '">' +
            '<td><b>' + r.rank + '위</b></td>' +
            '<td><span class="lord-dot" style="background:' + r.color + '"></span>' +
              (isChamp ? '👑 ' : '') + escapeHtml(r.lordName) +
              (r.kingdomName ? ' <small class="' + (isMe ? 'text-gold' : 'text-sub') + '">[' + escapeHtml(r.kingdomName) + ']</small>' : '') +
            '</td>' +
            '<td class="text-gold"><b>' + fmt(r.totalScore) + '</b></td>' +
            '<td>' + fmt(r.territoryScore) + '</td>' +
            '<td>' + fmt(r.mineScore) + '</td>' +
            '<td>' + r.totalCastles + '</td>' +
          '</tr>';
      });
    }
    return (
      '<div class="table-scroll-wrap">' +
        '<table class="ranking-table">' +
          '<thead><tr><th>순위</th><th>영주</th><th>통합 점수</th><th>영토 점수</th><th>광산 점수</th><th>최종 성</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>'
    );
  }

  function renderHofTab(state) {
    const container = document.getElementById('view-hof');
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const prevChamp = state.season.prevChampionId ? state.lords[state.season.prevChampionId] : null;
    const prevChampName = prevChamp ? prevChamp.name : state.season.prevChampionName;
    const prevChampKingdom = prevChamp ? prevChamp.kingdomName : state.season.prevChampionKingdom;
    const activeBuff = player ? PTE.Engine.getLordActiveTitleBuff(player) : null;
    const playerIsChamp = !!(player && PTE.Engine.isPrevChampion(state, player.id));

    let historyHtml = '';
    if (!state.hallOfFame || state.hallOfFame.length === 0) {
      historyHtml =
        '<div class="panel" style="text-align:center;padding:36px 20px;">' +
          '<div style="font-size:32px;margin-bottom:8px;">🏛️</div>' +
          '<div style="font-weight:700;color:var(--gold);margin-bottom:6px;">아직 종료된 시즌 기록이 없습니다</div>' +
          '<p class="text-sub" style="margin:0;font-size:13px;">매주 금요일 23:00(KST) 시즌이 종료되면 참여 영주들의 최종 순위와 [제국의 황제] 등 5대 칭호 수상자가 이곳에 영구 등재됩니다. 토·일은 자동 정비기간입니다.</p>' +
        '</div>';
    } else {
      state.hallOfFame.forEach(function (rec) {
        const dateStr = new Date(rec.settledAt).toLocaleString('ko-KR');
        historyHtml +=
          '<div class="panel panel-gold hof-season-card">' +
            '<h3 class="panel-title">' +
              '<span>🏆 제' + rec.seasonNumber + '시즌 영구 기록</span>' +
              '<span class="badge badge-gold">제국의 황제: 👑 ' + escapeHtml(rec.championName) + ' · ' + dateStr + '</span>' +
            '</h3>' +
            renderTitleAwardsGrid(rec.titles) +
            renderRankingsTableHtml(rec.rankings, myUid) +
          '</div>';
      });
    }

    container.innerHTML =
      '<div class="hof-summary-grid">' +
        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>👑 현 시즌 [제국의 황제] 특권 현황</span><span class="badge badge-gold">제' + state.season.number + '시즌</span></h3>' +
          (prevChampName
            ? '<div class="info-box">' +
                '<div class="info-label">직전 시즌 [제국의 황제] (황금 본성 · 왕관 상시 적용)</div>' +
                '<div class="info-value champion-name-badge">👑 ' + escapeHtml(prevChampName) +
                  (prevChampKingdom ? ' (' + escapeHtml(prevChampKingdom) + ')' : '') +
                '</div>' +
                '<div class="text-sub" style="font-size:12px;margin-top:4px;">직전 시즌 <b>[제국의 황제]</b>의 영토를 탈취 시 1시간 세금 2배 <b>[제국에 도전한 자]</b> 버프가 발동됩니다.</div>' +
              '</div>'
            : '<div class="info-box"><div class="text-sub">아직 직전 시즌 [제국의 황제]가 없습니다. 제1시즌의 초대 황제에 도전하세요!</div></div>') +
        '</div>' +

        '<div class="panel panel-gold">' +
          '<h3 class="panel-title"><span>🎖️ 나의 이번 시즌 칭호 버프</span><span class="badge">1시즌 유지 · 변경 불가</span></h3>' +
          '<div class="info-box">' +
            (activeBuff
              ? '<div class="info-label">현재 확정된 칭호 어드밴티지</div>' +
                '<div class="info-value text-gold">' + activeBuff.icon + ' ' + activeBuff.name + '</div>' +
                '<div class="text-emerald" style="font-size:12.5px;margin-top:3px;">효과: ' + activeBuff.effectLabel + '</div>'
              : '<div class="info-label">현재 활성 칭호 버프</div><div class="info-value text-sub">' + (player ? '없음 (시즌 종료 시 부문 1위 달성 시 다음 시즌 적용)' : '관전 모드') + '</div>') +
            (playerIsChamp
              ? '<div class="text-gold" style="font-size:11.5px;margin-top:6px;">✨ [제국의 황제] 전용 황금 본성·왕관 꾸미기가 상시 적용 중입니다.</div>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      historyHtml;
  }

  // ========================
  // 8. 시즌 종료 정산 팝업 & 중복 칭호 선택 팝업 (오프시즌 사전 선택 지원)
  // ========================

  function openSeasonEndModal(state) {
    const rec = state.season.pendingSettlement;
    if (!rec) return;
    const modal = document.getElementById('season-end-modal');
    const titleEl = document.getElementById('season-end-title');
    const bodyEl = document.getElementById('season-end-body');
    const preBtn = document.getElementById('btn-open-preselect-title');
    const myUid = PTE.Engine.getMyLordId(state);
    const me = PTE.Engine.getMyLord(state);

    if (titleEl) titleEl.textContent = '🏆 제' + rec.seasonNumber + '시즌 종료 정산';

    const pendingChoices = me ? me.pendingTitleChoices : null;
    const hasChoices = !!(pendingChoices && pendingChoices.choices && pendingChoices.choices.length >= 2);
    if (preBtn) {
      if (hasChoices) {
        preBtn.classList.remove('hidden');
        preBtn.textContent = me.preselectedTitleBuffId
          ? '🎖️ 사전 선택한 칭호 변경하기'
          : '🎖️ 다음 시즌 적용 칭호 미리 선택하기';
      } else {
        preBtn.classList.add('hidden');
      }
    }

    const myRow = (rec.rankings || []).find(function (r) { return r.lordId === myUid; });
    const myRankText = myRow ? (myRow.rank + '위') : '미참여';
    const myTitles = (rec.earnedByLord && myUid && rec.earnedByLord[myUid]) ? rec.earnedByLord[myUid] : [];
    const myTitlesText = myTitles.length > 0
      ? myTitles.map(function (tId) { return PTE.Config.SEASON_TITLES[tId].icon + ' ' + PTE.Config.SEASON_TITLES[tId].name; }).join(', ')
      : '획득 칭호 없음';

    const offRem = PTE.Engine.getOffseasonRemainingSeconds(state);
    const topScore = rec.rankings && rec.rankings[0] ? rec.rankings[0].totalScore : 0;
    const nextNum = rec.seasonNumber + 1;

    // 1) 영주별 다음 시즌 칭호 현황표 구성
    let nextTitlesRowsHtml = '';
    (rec.rankings || []).forEach(function (r) {
      const earned = (rec.earnedByLord && rec.earnedByLord[r.lordId]) ? rec.earnedByLord[r.lordId] : [];
      const liveLord = state.lords ? state.lords[r.lordId] : null;
      const preId = liveLord ? liveLord.preselectedTitleBuffId : null;
      const preCfg = preId ? PTE.Config.TITLE_BUFF_OPTIONS[preId] : null;
      const earnedText = earned.length > 0
        ? earned.map(function (tId) {
            const tc = PTE.Config.SEASON_TITLES[tId];
            return tc ? (tc.icon + ' ' + tc.name) : tId;
          }).join(', ')
        : '<span class="text-muted">없음</span>';
      let appliedText = '<span class="text-muted">-</span>';
      if (earned.length >= 2) {
        appliedText = preCfg
          ? '<b class="text-emerald">' + preCfg.icon + ' ' + preCfg.name + '</b> <small class="text-sub">(사전 선택 완료)</small>'
          : '<b class="text-gold">다관왕 선택 대기 중</b>';
      } else if (earned.length === 1) {
        const singleCfg = PTE.Config.TITLE_BUFF_OPTIONS[earned[0]];
        appliedText = singleCfg
          ? '<b class="text-gold">' + singleCfg.icon + ' ' + singleCfg.name + '</b> <small class="text-sub">(' + singleCfg.effectLabel.replace(' (+황금 꾸미기)', '') + ')</small>'
          : earned[0];
      }
      const isMeRow = r.lordId === myUid;
      nextTitlesRowsHtml +=
        '<tr class="' + (isMeRow ? 'is-player' : '') + '">' +
          '<td><b>' + r.rank + '위</b></td>' +
          '<td><span class="lord-dot" style="background:' + (r.color || '#ccc') + '"></span>' + escapeHtml(r.lordName || '') +
            (r.kingdomName ? ' <small class="text-sub">[' + escapeHtml(r.kingdomName) + ']</small>' : '') + '</td>' +
          '<td>' + earnedText + '</td>' +
          '<td>' + appliedText + '</td>' +
        '</tr>';
    });

    // 2) 전 시즌 분석 기반 다음 시즌 자동 밸런스 패치 예고 박스
    const nextPatch = rec.nextSeasonPatch
      ? PTE.State.normalizeBalancePatch(rec.nextSeasonPatch)
      : PTE.Engine.generateSeasonBalancePatch(nextNum, Date.now(), state, rec.rankings);
    const patchReasonsHtml = (nextPatch.analysisReasons || []).length > 0
      ? '<ul style="margin:6px 0 0 16px;padding:0;font-size:12px;color:var(--text-sub);line-height:1.55;">' +
          nextPatch.analysisReasons.map(function (rs) { return '<li>' + escapeHtml(rs) + '</li>'; }).join('') +
        '</ul>'
      : '';

    // 3) 다음 시즌 순위 기반 본성 재배치 매칭 예고 박스
    const seatingList = Array.isArray(rec.nextSeasonSeatingPreview) && rec.nextSeasonSeatingPreview.length > 0
      ? rec.nextSeasonSeatingPreview
      : PTE.Engine.buildSeatingPreviewFromRankings(state.lords || {}, rec.rankings || []);
    let seatingHtml = '';
    if (seatingList.length > 0) {
      seatingHtml =
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:6px;margin-top:6px;">' +
          seatingList.map(function (g) {
            const badge = g.kind === 'rival_top'
              ? '<span class="badge badge-crimson">🔥 1·2위 라이벌 격돌</span>'
              : (g.isSolo
                ? '<span class="badge badge-emerald">🌱 하위 배려 (옆자리 비움)</span>'
                : '<span class="badge badge-gold">⚔️ 권역 라이벌</span>');
            return (
              '<div class="info-box" style="padding:8px 10px;font-size:12px;">' +
                '<div style="margin-bottom:4px;">' + badge + '</div>' +
                '<div>' + g.labels.map(escapeHtml).join(' <b class="text-crimson">vs</b> ') +
                (g.isSolo ? ' <span class="text-muted">· (옆자리 빈 본성)</span>' : '') + '</div>' +
              '</div>'
            );
          }).join('') +
        '</div>';
    }

    if (bodyEl) {
      bodyEl.innerHTML =
        '<div class="settlement-champ-banner">' +
          '<div style="font-size:28px;">👑</div>' +
          '<div style="font-family:var(--font-display);font-size:19px;font-weight:900;color:var(--gold);">제' + rec.seasonNumber + '시즌 제국의 황제: ' + escapeHtml(rec.championName) + '</div>' +
          '<div class="text-sub" style="font-size:12.5px;margin-top:4px;">최종 통합 점수 <b class="text-gold">' + fmt(topScore) + '점</b> · 나의 최종 순위: <b class="text-emerald">' + myRankText + '</b> · 획득 칭호: <b class="text-gold">' + myTitlesText + '</b></div>' +
        '</div>' +
        '<h4 style="margin:0 0 6px;color:var(--gold);font-family:var(--font-display);">🎖️ 시즌 칭호 수상자 5종</h4>' +
        renderTitleAwardsGrid(rec.titles) +
        '<h4 style="margin:12px 0 6px;color:var(--gold);font-family:var(--font-display);">👑 제' + nextNum + '시즌 영주별 칭호 적용 현황</h4>' +
        '<div class="table-scroll-wrap">' +
          '<table class="ranking-table">' +
            '<thead><tr><th>순위</th><th>영주</th><th>획득 칭호</th><th>다음 시즌 적용 버프</th></tr></thead>' +
            '<tbody>' + (nextTitlesRowsHtml || '<tr><td colspan="4" style="text-align:center;">참여 영주 없음</td></tr>') + '</tbody>' +
          '</table>' +
        '</div>' +
        '<h4 style="margin:12px 0 6px;color:var(--gold);font-family:var(--font-display);">🔧 전 시즌 자동 분석 · 제' + nextNum + '시즌 밸런스 패치 예고</h4>' +
        '<div class="info-box" style="font-size:12.5px;">' +
          '<div style="color:var(--emerald);font-weight:700;">' + escapeHtml(PTE.Engine.formatSeasonBalancePatchSummary(nextPatch)) + '</div>' +
          patchReasonsHtml +
        '</div>' +
        '<h4 style="margin:12px 0 4px;color:var(--gold);font-family:var(--font-display);">🗺️ 제' + nextNum + '시즌 본성 재배치 예고 (방위는 월 08:00 랜덤 셔플)</h4>' +
        seatingHtml +
        '<h4 style="margin:12px 0 6px;color:var(--gold);font-family:var(--font-display);">📊 참여 영주 최종 순위표 (명예의 전당 영구 등재)</h4>' +
        renderRankingsTableHtml(rec.rankings, myUid) +
        '<div class="info-box" style="margin-top:12px;font-size:12px;color:var(--text-sub);">' +
          '🔧 <b>주말 자동 정비기간 안내</b>: 금요일 23:00 ~ 월요일 08:00 KST(토·일) 동안 자원·점수·전투가 중단되며, <b>월요일 08:00</b>(남은 시간 ' + fmtTime(offRem) + ')에 자동으로 제' + nextNum + '시즌이 개막합니다.<br/>' +
          '• 영토·광산·재화·건물·장비·병력은 초기화되고 <b>나라/영주 이름·명예의 전당·직전 시즌 칭호</b>는 이월됩니다. (1·2위 라이벌 매칭 · 하위 순위 단독 권역 배려)' +
        '</div>';
    }

    if (modal) modal.classList.remove('hidden');
  }

  function closeSeasonEndModal() {
    const modal = document.getElementById('season-end-modal');
    if (modal) modal.classList.add('hidden');
  }

  function openTitleSelectModal(state) {
    const me = PTE.Engine.getMyLord(state);
    const data = me ? me.pendingTitleChoices : state.season.pendingTitleChoices;
    if (!data) return;
    const modal = document.getElementById('title-select-modal');
    const heading = document.getElementById('title-select-heading');
    const bodyEl = document.getElementById('title-select-body');
    const confirmBtn = document.getElementById('btn-confirm-title-choice');
    const closeBtn = document.getElementById('btn-close-title-modal');

    const isOffseasonPreselect = state.season.status === 'offseason';
    const currentSelection = isOffseasonPreselect
      ? ((me && me.preselectedTitleBuffId) || (data.choices[0] ? data.choices[0].id : null))
      : (data.choices[0] ? data.choices[0].id : null);

    uiState.selectedTitleBuffId = currentSelection;

    if (heading) {
      heading.textContent = isOffseasonPreselect
        ? '🎖️ 제' + data.nextSeasonNumber + '시즌 적용 칭호 사전 선택 (오프시즌)'
        : '🎖️ 제' + data.nextSeasonNumber + '시즌 적용 칭호 확정';
    }
    if (closeBtn) {
      closeBtn.classList.toggle('hidden', !isOffseasonPreselect);
    }
    if (confirmBtn) {
      confirmBtn.disabled = !uiState.selectedTitleBuffId;
      confirmBtn.textContent = isOffseasonPreselect
        ? '✓ 다음 시즌 적용 칭호 예약 저장'
        : '✓ 선택한 칭호로 제' + data.nextSeasonNumber + '시즌 진행';
    }

    let cardsHtml = '<div class="title-choice-grid">';
    data.choices.forEach(function (c) {
      const isSel = c.id === uiState.selectedTitleBuffId;
      cardsHtml +=
        '<button type="button" class="title-choice-card ' + (isSel ? 'selected' : '') + '" data-select-title-buff="' + c.id + '">' +
          '<div style="font-size:20px;margin-bottom:4px;">' + c.icon + '</div>' +
          '<div style="font-weight:700;font-size:14px;color:var(--gold);">' + c.name + '</div>' +
          '<div class="text-emerald" style="font-size:12.5px;margin-top:4px;">' + c.effectLabel + '</div>' +
        '</button>';
    });
    cardsHtml += '</div>';

    if (bodyEl) {
      bodyEl.innerHTML =
        '<p style="margin:0 0 8px;font-size:13px;">직전 시즌에서 칭호를 2개 이상 획득했습니다! <b>제' + data.nextSeasonNumber + '시즌에 적용할 칭호 버프 1개</b>를 선택하세요.</p>' +
        '<div class="info-box" style="font-size:12px;color:var(--text-sub);margin-bottom:10px;">' +
          '• 선택한 칭호 버프는 <b>새 시즌 개막(월요일 08:00) 후 1시즌 동안 고정</b>되며 시즌 중 변경·중첩할 수 없습니다.' +
          (isOffseasonPreselect ? ' (오프시즌 중에는 개막 전까지 변경 가능)' : '') + '<br/>' +
          (data.isEmperor
            ? '• <b class="text-gold">👑 [제국의 황제] 전용 황금 본성·왕관 꾸미기</b>는 다른 부문 칭호 버프를 선택하더라도 그대로 유지됩니다!'
            : '') +
        '</div>' +
        cardsHtml;
    }

    if (modal) modal.classList.remove('hidden');
  }

  function selectTitleChoiceCard(buffId) {
    uiState.selectedTitleBuffId = buffId;
    document.querySelectorAll('[data-select-title-buff]').forEach(function (el) {
      el.classList.toggle('selected', el.getAttribute('data-select-title-buff') === buffId);
    });
    const confirmBtn = document.getElementById('btn-confirm-title-choice');
    if (confirmBtn) confirmBtn.disabled = !buffId;
  }

  function closeTitleSelectModal() {
    const modal = document.getElementById('title-select-modal');
    if (modal) modal.classList.add('hidden');
  }

  // ========================
  // 9. 실시간 전투 애니메이션 플레이어
  // ========================

  function updateAnimSpeedButton(state) {
    const btn = document.getElementById('btn-anim-speed');
    if (!btn) return;
    const sp = state && state.settings ? state.settings.battleAnimSpeed : 1;
    btn.textContent = sp === 2 ? '⏩ 2배속 ON' : '⏩ 1배속 (2배속 전환)';
    btn.className = 'btn btn-sm ' + (sp === 2 ? 'btn-emerald' : '');
  }

  function renderArenaSquads(sideKey, snapshot, isMineEnemy, isBossStage) {
    const elId = sideKey === 'atk' ? 'anim-atk-squads' : 'anim-def-squads';
    const host = document.getElementById(elId);
    if (!host) return;

    const enemyMineIcons = {
      infantry: { icon: isBossStage ? '👹' : '🗿', name: isBossStage ? '광산 수호자' : '광산 골렘' },
      cavalry:  { icon: isBossStage ? '🐗' : '🐺', name: '어둠 돌격수' },
      archer:   { icon: '🏹', name: '암흑 궁수' }
    };

    let html = '';
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const sq = snapshot[u];
      const uCfg = PTE.Config.UNIT_TYPES[u];
      const icon = sideKey === 'def' && isMineEnemy ? enemyMineIcons[u].icon : uCfg.icon;
      const label = sideKey === 'def' && isMineEnemy ? enemyMineIcons[u].name : uCfg.name;
      const pct = sq.maxHp > 0 ? Math.max(0, Math.min(100, (sq.hp / sq.maxHp) * 100)) : 0;

      html +=
        '<div class="squad-card ' + (sq.count <= 0 ? 'is-dead' : '') + '" id="squad-' + sideKey + '-' + u + '">' +
          '<div class="squad-icon">' + icon + '</div>' +
          '<div class="squad-meta">' +
            '<div class="squad-top-line">' +
              '<b>' + label + '</b>' +
              '<span id="squad-cnt-' + sideKey + '-' + u + '">' + sq.count + ' / ' + sq.initialCount + '명</span>' +
            '</div>' +
            '<div class="squad-hp-track">' +
              '<div class="squad-hp-fill" id="squad-hp-' + sideKey + '-' + u + '" style="width:' + pct.toFixed(1) + '%"></div>' +
            '</div>' +
          '</div>' +
          '<div class="squad-float-layer" id="squad-float-' + sideKey + '-' + u + '"></div>' +
        '</div>';
    });

    host.innerHTML = html;
  }

  function triggerCssClass(el, cls, ms) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(function () {
      el.classList.remove(cls);
    }, ms || 300);
  }

  function spawnProjectile(side, actorUnit) {
    const layer = document.getElementById('anim-vfx-layer');
    if (!layer) return;
    const proj = document.createElement('div');
    const symbol = actorUnit === 'archer' ? '🏹' : actorUnit === 'cavalry' ? '⚡' : '⚔️';
    const topPos = actorUnit === 'infantry' ? '20%' : actorUnit === 'cavalry' ? '48%' : '76%';
    proj.className = 'vfx-projectile ' + (side === 'atk' ? 'fly-right' : 'fly-left');
    proj.style.top = topPos;
    proj.textContent = symbol;
    layer.appendChild(proj);
    setTimeout(function () {
      if (proj.parentNode) proj.parentNode.removeChild(proj);
    }, 280);
  }

  function spawnFloatPopup(sideKey, unitId, mainText, mainClass, tags) {
    const layer = document.getElementById('squad-float-' + sideKey + '-' + unitId);
    if (!layer) return;
    const pop = document.createElement('div');
    pop.className = 'float-pop';

    let tagsHtml = '';
    if (tags && tags.length) {
      tagsHtml = '<div class="float-tags">' + tags.map(function (t) {
        return '<span class="float-tag ' + t.cls + '">' + t.label + '</span>';
      }).join('') + '</div>';
    }

    pop.innerHTML =
      '<div class="float-dmg ' + (mainClass || '') + '">' + mainText + '</div>' +
      tagsHtml;
    layer.appendChild(pop);
    setTimeout(function () {
      if (pop.parentNode) pop.parentNode.removeChild(pop);
    }, 760);
  }

  function updateSquadBar(sideKey, unitId, hpAfter, maxHp, countAfter) {
    const card = document.getElementById('squad-' + sideKey + '-' + unitId);
    const cntEl = document.getElementById('squad-cnt-' + sideKey + '-' + unitId);
    const hpEl = document.getElementById('squad-hp-' + sideKey + '-' + unitId);
    if (cntEl) {
      const parts = cntEl.textContent.split('/');
      const initStr = parts[1] ? parts[1].trim() : countAfter + '명';
      cntEl.textContent = countAfter + ' / ' + initStr;
    }
    if (hpEl) {
      const pct = maxHp > 0 ? Math.max(0, Math.min(100, (hpAfter / maxHp) * 100)) : 0;
      hpEl.style.width = pct.toFixed(1) + '%';
    }
    if (card) {
      card.classList.toggle('is-dead', countAfter <= 0);
    }
  }

  function showArenaBanner(title, sub, durationMs, cb) {
    const banner = document.getElementById('anim-banner');
    if (!banner) {
      if (cb) cb();
      return;
    }
    banner.innerHTML =
      '<div class="arena-banner-inner">' +
        '<div class="arena-banner-title">' + escapeHtml(title) + '</div>' +
        (sub ? '<div class="arena-banner-sub">' + escapeHtml(sub) + '</div>' : '') +
      '</div>';
    banner.classList.remove('hidden');

    animRuntime.timerId = setTimeout(function () {
      banner.classList.add('hidden');
      if (animRuntime.active && cb) cb();
    }, durationMs);
  }

  function startCurrentWave() {
    if (!animRuntime.active) return;
    if (animRuntime.waveIdx >= animRuntime.waves.length) {
      finishBattleAnimation();
      return;
    }

    const wave = animRuntime.waves[animRuntime.waveIdx];
    const totalWaves = animRuntime.waves.length;
    animRuntime.eventIdx = 0;

    const titleEl = document.getElementById('anim-title');
    const subEl = document.getElementById('anim-subtitle');
    const atkNameEl = document.getElementById('anim-atk-name');
    const defNameEl = document.getElementById('anim-def-name');
    const waveBar = document.getElementById('anim-wave-bar');
    const waveLabel = document.getElementById('anim-wave-label');
    const waveFill = document.getElementById('anim-wave-fill');
    const turnBadge = document.getElementById('anim-turn-badge');
    const tickerEl = document.getElementById('anim-ticker-text');

    if (titleEl) titleEl.textContent = wave.title;
    if (subEl) subEl.textContent = wave.subtitle;
    if (atkNameEl) atkNameEl.textContent = wave.atkName;
    if (defNameEl) defNameEl.textContent = wave.defName;
    if (turnBadge) turnBadge.textContent = '턴 1';
    if (tickerEl) tickerEl.textContent = '교전이 시작되었습니다!';

    if (waveBar) {
      if (totalWaves > 1) {
        waveBar.classList.remove('hidden');
        if (waveLabel) waveLabel.textContent = '연속 토벌 웨이브 ' + (animRuntime.waveIdx + 1) + ' / ' + totalWaves;
        if (waveFill) waveFill.style.width = (((animRuntime.waveIdx) / totalWaves) * 100).toFixed(1) + '%';
      } else {
        waveBar.classList.add('hidden');
      }
    }

    renderArenaSquads('atk', wave.result.initialSnapshot.atk, false, false);
    renderArenaSquads('def', wave.result.initialSnapshot.def, wave.isMine, wave.isBoss);

    const speed = animRuntime.stateRef && animRuntime.stateRef.settings ? animRuntime.stateRef.settings.battleAnimSpeed : 1;
    animRuntime.timerId = setTimeout(stepAnimationEvent, Math.round(280 / speed));
  }

  function stepAnimationEvent() {
    if (!animRuntime.active) return;
    const wave = animRuntime.waves[animRuntime.waveIdx];
    const events = wave.result.events || [];
    const speed = animRuntime.stateRef && animRuntime.stateRef.settings ? animRuntime.stateRef.settings.battleAnimSpeed : 1;

    if (animRuntime.eventIdx >= events.length) {
      const waveFill = document.getElementById('anim-wave-fill');
      if (waveFill && animRuntime.waves.length > 1) {
        waveFill.style.width = (((animRuntime.waveIdx + 1) / animRuntime.waves.length) * 100).toFixed(1) + '%';
      }

      const hasNext = animRuntime.waveIdx + 1 < animRuntime.waves.length;
      const bannerTitle = wave.result.won
        ? (hasNext ? '⚔️ ' + wave.shortName + ' 돌파!' : '🏆 전투 승리!')
        : '💀 전멸 — 전투 종료';
      const supplyNote = wave.result.won && wave.supplyHealPct > 0
        ? ' · 🩹 행군 보급술 +' + wave.supplyHealPct + '% 회복!'
        : '';
      const bannerSub = hasNext
        ? '다음 웨이브 [' + animRuntime.waves[animRuntime.waveIdx + 1].shortName + '] 돌입!' + supplyNote
        : '최종 전투 보고서로 이동합니다...' + supplyNote;

      showArenaBanner(bannerTitle, bannerSub, Math.round((hasNext ? 620 : 680) / speed), function () {
        animRuntime.waveIdx++;
        startCurrentWave();
      });
      return;
    }

    const ev = events[animRuntime.eventIdx];
    animRuntime.eventIdx++;

    const actorSide = ev.side;
    const targetSide = actorSide === 'atk' ? 'def' : 'atk';
    const actorCard = document.getElementById('squad-' + actorSide + '-' + ev.actorUnit);
    const targetCard = document.getElementById('squad-' + targetSide + '-' + ev.targetUnit);

    triggerCssClass(actorCard, actorSide === 'atk' ? 'lunge-right' : 'lunge-left', 260);
    spawnProjectile(actorSide, ev.actorUnit);

    const tags = [];
    if (ev.charge) tags.push({ label: '🐎 돌격!+' + (ev.chargeBonusPct || 0) + '%', cls: 'tag-charge' });
    if (ev.counter) tags.push({ label: '상성+' + (ev.counterBonusPct || 30) + '%', cls: 'tag-counter' });
    if (ev.double) tags.push({ label: '더블!', cls: 'tag-double' });
    if (ev.crit) tags.push({ label: '치명타!', cls: 'tag-crit' });
    if (ev.block) tags.push({ label: '블럭!', cls: 'tag-block' });

    if (ev.evaded) {
      triggerCssClass(targetCard, 'evade-dodge', 280);
      spawnFloatPopup(targetSide, ev.targetUnit, '회피!', 'evade', [{ label: '회피!', cls: 'tag-evade' }]);
    } else {
      triggerCssClass(targetCard, ev.block ? 'block-flash' : 'hit-shake', 280);
      updateSquadBar(targetSide, ev.targetUnit, ev.targetHpAfter, ev.targetMaxHp, ev.targetCountAfter);
      spawnFloatPopup(
        targetSide,
        ev.targetUnit,
        '-' + fmt(ev.damage),
        ev.crit ? 'crit' : '',
        tags
      );
    }

    // 보병 방패 숙련: 블럭 시 반격 피해 연출
    if (ev.retaliation > 0) {
      triggerCssClass(actorCard, 'hit-shake', 280);
      updateSquadBar(actorSide, ev.actorUnit, ev.actorHpAfter, ev.actorMaxHp, ev.actorCountAfter);
      spawnFloatPopup(actorSide, ev.actorUnit, '-' + fmt(ev.retaliation), 'crit', [{ label: '🛡️ 반격!', cls: 'tag-retal' }]);
    }

    if (ev.lifesteal > 0) {
      updateSquadBar(actorSide, ev.actorUnit, ev.actorHpAfter, ev.actorMaxHp, ev.actorCountAfter);
      spawnFloatPopup(actorSide, ev.actorUnit, '+' + fmt(ev.lifesteal), 'heal', [{ label: '흡혈', cls: 'tag-heal' }]);
    }

    const turnBadge = document.getElementById('anim-turn-badge');
    const tickerEl = document.getElementById('anim-ticker-text');
    if (turnBadge) turnBadge.textContent = '턴 ' + ev.turn;
    if (tickerEl) {
      const aUnitName = PTE.Config.UNIT_TYPES[ev.actorUnit].name;
      const tUnitName = PTE.Config.UNIT_TYPES[ev.targetUnit].name;
      const sideLabel = actorSide === 'atk' ? '[아군]' : '[적군]';
      tickerEl.textContent = ev.evaded
        ? sideLabel + ' ' + aUnitName + '의 공격을 ' + tUnitName + '이(가) 회피했습니다!'
        : sideLabel + ' ' + aUnitName + ' → ' + tUnitName + ' ' + fmt(ev.damage) + ' 피해!' +
          (ev.charge ? ' [🐎 돌격!]' : '') +
          (ev.retaliation > 0 ? ' [🛡️ 반격 -' + fmt(ev.retaliation) + '!]' : '') +
          (ev.defReductionPct >= 15 ? ' (방어 -' + ev.defReductionPct + '%)' : '');
    }

    const baseDelay = events.length > 26 ? 190 : events.length > 14 ? 250 : 320;
    const delay = Math.max(85, Math.round(baseDelay / speed));
    animRuntime.timerId = setTimeout(stepAnimationEvent, delay);
  }

  function finishBattleAnimation() {
    if (animRuntime.timerId) {
      clearTimeout(animRuntime.timerId);
      animRuntime.timerId = null;
    }
    animRuntime.active = false;
    const modal = document.getElementById('battle-anim-modal');
    const banner = document.getElementById('anim-banner');
    if (banner) banner.classList.add('hidden');
    if (modal) modal.classList.add('hidden');

    const cb = animRuntime.onComplete;
    animRuntime.onComplete = null;
    if (cb) cb();
  }

  function playBattleAnimation(state, report, onComplete) {
    if (animRuntime.timerId) {
      clearTimeout(animRuntime.timerId);
      animRuntime.timerId = null;
    }

    const waves = [];
    if (report.kind === 'mine') {
      report.stageResults.forEach(function (sr) {
        waves.push({
          title: '⛏️ 무한 광산 — ' + sr.stageCfg.name,
          subtitle: sr.stageCfg.formationLabel + ' · 돌파 시 골드 +' + fmt(sr.stageCfg.firstClearGold),
          shortName: sr.stageCfg.mineralName + ' ' + sr.stageCfg.stage + '단계',
          atkName: report.attackerLabel || '아군',
          defName: sr.stageCfg.name,
          isMine: true,
          isBoss: sr.stageCfg.isBoss,
          supplyHealPct: sr.supplyHealPct || 0,
          result: sr.result
        });
      });
    } else if (report.kind === 'siege') {
      waves.push({
        title: '⚔️ 공성전 — [' + report.castleName + ']',
        subtitle: '목표 거점 공략 · 수비: ' + report.prevOwnerName,
        shortName: report.castleName,
        atkName: report.attackerLabel || '아군',
        defName: report.defenderLabel || report.prevOwnerName,
        isMine: false,
        isBoss: report.castleCfg && report.castleCfg.type === 'grand',
        result: report.result
      });
    }

    if (waves.length === 0 || !waves[0].result || !waves[0].result.initialSnapshot) {
      if (onComplete) onComplete();
      return;
    }

    animRuntime.active = true;
    animRuntime.stateRef = state;
    animRuntime.report = report;
    animRuntime.onComplete = onComplete;
    animRuntime.waves = waves;
    animRuntime.waveIdx = 0;
    animRuntime.eventIdx = 0;

    updateAnimSpeedButton(state);
    const modal = document.getElementById('battle-anim-modal');
    if (modal) modal.classList.remove('hidden');

    startCurrentWave();
  }

  function skipBattleAnimation() {
    if (!animRuntime.active) return;
    finishBattleAnimation();
  }

  // ========================
  // 10. 최종 전투 리포트 모달
  // ========================

  function openBattleModal(report) {
    const modal = document.getElementById('battle-modal');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body');
    if (!modal || !report) return;

    titleEl.textContent = report.title;

    if (report.kind === 'mine') {
      const rem = report.remainingTroops;
      let stagesHtml = '';
      report.stageResults.forEach(function (sr) {
        const res = sr.result;
        const h = res.highlights;
        const logLines = res.log.map(function (t) {
          return '<div><b class="text-gold">[T' + t.turn + ']</b> ' + escapeHtml(t.entries.join(' · ')) + '</div>';
        }).join('');

        stagesHtml +=
          '<div class="battle-stage-row">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
              '<b>' + escapeHtml(sr.stageCfg.name) + ' <small class="text-sub">(' + sr.stageCfg.formationLabel + ')</small></b>' +
              '<span class="badge ' + (res.won ? 'badge-emerald' : 'badge-crimson') + '">' + (res.won ? '돌파 성공' : '토벌 실패') + ' (' + res.turns + '턴)</span>' +
            '</div>' +
            '<div class="text-sub" style="font-size:12px;margin-top:4px;">' +
              '아군 잔존: 보병 ' + res.attackerRemaining.infantry + ' / 기병 ' + res.attackerRemaining.cavalry + ' / 궁병 ' + res.attackerRemaining.archer +
              ' · 상성 ' + h.atkCounters + '회 · 치명타 ' + h.atkCrits + '회 · 더블 ' + h.atkDoubles + '회 · 블럭 ' + h.atkBlocks + '회' +
              (h.atkRetaliations ? ' · 반격 ' + h.atkRetaliations + '회' : '') +
              (h.atkCharges ? ' · 돌격 ' + h.atkCharges + '회' : '') +
              (sr.supplyHealPct > 0 ? ' · <b class="text-emerald">🩹 행군보급 +' + sr.supplyHealPct + '%</b>' : '') +
            '</div>' +
            (logLines ? '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:11.5px;color:var(--gold);">전투 상세 로그 보기</summary><div class="battle-log-box">' + logLines + '</div></details>' : '') +
          '</div>';
      });

      const activeRatesSummary = PTE.Config.MINERAL_ORDER
        .filter(function (mId) { return (report.newMiningRates[mId] || 0) > 0; })
        .map(function (mId) { return PTE.Config.MINERALS[mId].name + ' <b>+' + report.newMiningRates[mId] + '</b>'; })
        .join(' · ') || '없음';

      bodyEl.innerHTML =
        '<div class="castle-info-grid" style="margin-top:0;">' +
          '<div class="info-box"><div class="info-label">연속 돌파 단계</div><div class="info-value text-emerald">' + report.clearedCount + '개 단계 클리어</div></div>' +
          '<div class="info-box"><div class="info-label">획득 골드 보상</div><div class="info-value text-gold">+' + fmt(report.totalGoldEarned) + ' 골드</div></div>' +
          '<div class="info-box"><div class="info-label">종료 지점</div><div class="info-value">' + escapeHtml(report.stoppedAt || '최종 단계 완료!') + '</div></div>' +
          '<div class="info-box"><div class="info-label">최종 잔존 병력</div><div class="info-value">보 ' + rem.infantry + ' / 기 ' + rem.cavalry + ' / 궁 ' + rem.archer + '</div></div>' +
        '</div>' +
        '<div class="info-box" style="margin-bottom:12px;font-size:12.5px;">' +
          '⛏️ 갱신된 분당 자동 채굴량 — ' + activeRatesSummary +
        '</div>' +
        stagesHtml;
    } else if (report.kind === 'siege') {
      const res = report.result;
      const h = res.highlights;
      const logLines = res.log.map(function (t) {
        return '<div><b class="text-gold">[T' + t.turn + ']</b> ' + escapeHtml(t.entries.join(' · ')) + '</div>';
      }).join('');

      const chalBanner = report.triggeredChallenger
        ? '<div class="challenger-box" style="margin-bottom:10px;">🔥 <b>[제국에 도전한 자] 발동!</b> 직전 시즌 [제국의 황제]의 영토를 탈취해 지금부터 1시간 동안 해당 영토 세금이 <b>2배</b>로 징수됩니다!</div>'
        : '';

      const raidBanner = report.raidInfo && report.raidInfo.active
        ? '<div class="challenger-box" style="margin-bottom:10px;border-color:rgba(248,113,113,0.6);background:rgba(127,29,29,0.34);">🔥⚔️ <b>[' + escapeHtml(report.raidInfo.name) + ' ' + report.raidInfo.stage + '단계]</b> (상대 황실 성채 ' + report.raidInfo.grandCount + '개 보유)<br/>아군 전투력 <b>+' + report.raidInfo.attackerStatBuffPct + '%</b> 버프 적용' + (report.raidBountyGold > 0 ? ' · 탈환 현상금 <b class="text-gold">+' + fmt(report.raidBountyGold) + ' 골드</b> 추가 획득!' : '') + '</div>'
        : '';

      const shieldMinVal = typeof report.shieldMinutes === 'number' && report.shieldMinutes > 0
        ? report.shieldMinutes
        : (report.shieldHours > 0 ? Math.round(report.shieldHours * 60) : 0);
      const shieldRedNote = report.shieldReductionPct > 0
        ? ' <small class="text-crimson">(황실 성채 2개+ 보유로 보호시간 -' + report.shieldReductionPct + '% 단축)</small>'
        : '';
      const shieldNote = shieldMinVal > 0
        ? '<div class="shield-box" style="margin-bottom:10px;">🛡️ <b>점령 보호막 활성화</b> — 지금부터 <b>' + shieldMinVal + '분</b> 동안 외부 공격으로부터 보호됩니다.' + shieldRedNote + '</div>'
        : '';

      const siegeItemBanner = (report.catapultUsed || report.wallReinforceUsed)
        ? '<div class="info-box" style="margin-bottom:10px;border-color:rgba(245,197,66,0.5);background:rgba(120,53,15,0.22);font-size:12px;">' +
            (report.catapultUsed
              ? '💣 <b>공성용 투석기 투입!</b> 공격력 +18%' + (report.catapultBlocked ? ' · <span class="text-gold">적 성벽 보강재가 선제 포격(12%)을 막아냈습니다!</span>' : ' · 선제 성벽 포격(적 주둔군 체력 -' + (report.catapultPreDmgPct || 12) + '%) 명중!')
              : '') +
            (report.catapultUsed && report.wallReinforceUsed ? '<br/>' : '') +
            (report.wallReinforceUsed
              ? '🧱 <b>수비측 성벽 보강재 발동!</b> 주둔군 체력 +55% · 방어력 +35% 적용 후 소모됨'
              : '') +
          '</div>'
        : '';

      const totalSiegeGold = (report.lootGold || 0) + (report.raidBountyGold || 0);
      const goldBreakdownLabel = report.raidBountyGold > 0
        ? '전리품 ' + fmt(report.lootGold) + 'G + 레이드 현상금 ' + fmt(report.raidBountyGold) + 'G'
        : (report.plunderHours > 0 ? '전리품 약탈 ' + report.plunderHours + '시간 치' : '점령 보상');

      bodyEl.innerHTML =
        chalBanner +
        raidBanner +
        siegeItemBanner +
        shieldNote +
        '<div class="castle-info-grid" style="margin-top:0;">' +
          '<div class="info-box"><div class="info-label">전투 결과 (' + res.turns + '턴)</div><div class="info-value ' + (res.won ? 'text-emerald' : 'text-crimson') + '">' + (res.won ? '🏆 공성 승리 — 영토 점령!' : '💀 공성 패배 — 병력 후퇴') + '</div></div>' +
          '<div class="info-box"><div class="info-label">획득 골드 (' + goldBreakdownLabel + ')</div><div class="info-value text-gold">+' + fmt(totalSiegeGold) + ' 골드</div></div>' +
          '<div class="info-box"><div class="info-label">아군 잔존 병력</div><div class="info-value">보 ' + res.attackerRemaining.infantry + ' / 기 ' + res.attackerRemaining.cavalry + ' / 궁 ' + res.attackerRemaining.archer + '</div></div>' +
          '<div class="info-box"><div class="info-label">적 수비대 잔존</div><div class="info-value">보 ' + res.defenderRemaining.infantry + ' / 기 ' + res.defenderRemaining.cavalry + ' / 궁 ' + res.defenderRemaining.archer + '</div></div>' +
        '</div>' +
        '<div class="info-box" style="margin-bottom:10px;font-size:12px;color:var(--text-sub);">' +
          '전투 하이라이트 — 상성 발동 <b>' + h.atkCounters + '회</b> · 치명타 <b>' + h.atkCrits + '회</b> · 더블공격 <b>' + h.atkDoubles + '회</b> · 블럭 <b>' + h.atkBlocks + '회</b> · 반격 <b>' + (h.atkRetaliations || 0) + '회</b> · 돌격 <b>' + (h.atkCharges || 0) + '회</b>' +
        '</div>' +
        '<div class="battle-log-box">' + (logLines || '전투 로그가 없습니다.') + '</div>';
    }

    modal.classList.remove('hidden');
  }

  function openSalvageConfirmModal(state, mode) {
    const preview = PTE.Engine.previewBulkSalvage(state, mode);
    if (preview.targetCount <= 0) {
      showToast(
        preview.mode === 'lower_tier'
          ? '분해할 하위 티어 장비가 없습니다. (잠금 장비 제외)'
          : '분해할 대상 장비가 없습니다. (잠금 및 보호 필터 장비 제외)',
        true
      );
      return;
    }
    uiState.pendingSalvageMode = preview.mode;
    const modal = document.getElementById('salvage-confirm-modal');
    const titleEl = document.getElementById('salvage-confirm-title');
    const bodyEl = document.getElementById('salvage-confirm-body');
    if (!modal || !titleEl || !bodyEl) return;

    const isLower = preview.mode === 'lower_tier';
    titleEl.textContent = isLower ? '⬇️ 하위 티어 장비 일괄 분해 확인' : '♻️ 보호 외 장비 일괄 분해 확인';

    let chipsHtml = '';
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      const qty = preview.refundByMineral[mId] || 0;
      if (qty > 0) {
        const mc = PTE.Config.MINERALS[mId];
        chipsHtml += '<span class="salvage-refund-chip" style="color:' + mc.color + '">' + mc.icon + ' ' + mc.name + ' +' + fmt(qty) + '개</span>';
      }
    });

    const excludeNotes = [];
    if (preview.lockedSkippedCount > 0) excludeNotes.push('🔒 잠금 장비 ' + preview.lockedSkippedCount + '개');
    if (!isLower && preview.protectedSkippedCount > 0) excludeNotes.push('🛡️ 보호 필터 장비 ' + preview.protectedSkippedCount + '개');

    bodyEl.innerHTML =
      '<div class="info-box" style="margin-bottom:12px;">' +
        '<div style="font-size:14px;font-weight:700;color:var(--text-main);">' +
          (isLower
            ? '현재 최고 해금 대장간([' + preview.highestForgeMineralName + '])보다 낮은 티어 장비 <b class="text-crimson">' + preview.targetCount + '개</b>를 일괄 분해합니다.'
            : '잠금(🔒) 및 보호 필터 해당 장비를 제외한 <b class="text-crimson">' + preview.targetCount + '개</b>의 장비를 일괄 분해합니다.') +
        '</div>' +
        '<div class="text-sub" style="font-size:12px;margin-top:6px;">' +
          (excludeNotes.length ? '안전 제외: ' + excludeNotes.join(' · ') + ' (분해 후 인벤토리 ' + preview.keptCount + '개 유지)' : '분해 후 인벤토리 ' + preview.keptCount + '개 유지') +
        '</div>' +
      '</div>' +
      '<div class="info-box">' +
        '<div class="info-label">예상 환급 광석 (분해 환급률 ' + preview.refundPct + '% 적용 · 총 +' + fmt(preview.totalRefundOre) + '개)</div>' +
        '<div class="salvage-refund-chips">' + chipsHtml + '</div>' +
      '</div>';

    modal.classList.remove('hidden');
  }

  function closeSalvageConfirmModal() {
    const modal = document.getElementById('salvage-confirm-modal');
    if (modal) modal.classList.add('hidden');
    uiState.pendingSalvageMode = null;
  }

  function renderSalvageFilterModalBody(state) {
    const body = document.getElementById('salvage-filter-body');
    const player = PTE.Engine.getMyLord(state);
    if (!body || !player) return;

    const autoCfg = PTE.Engine.getAutoSalvageSettings(state);
    const salvagePct = Math.round(PTE.Engine.getSalvageRefundRate(player) * 100);
    const inv = Array.isArray(player.inventory) ? player.inventory : [];
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';

    let subFilterHtml = '';
    PTE.Config.SUB_OPTION_KEYS.forEach(function (subKey) {
      const def = PTE.Config.SUB_OPTIONS[subKey];
      const checked = !!(autoCfg.protectedSubOptions && autoCfg.protectedSubOptions[subKey]);
      subFilterHtml +=
        '<label class="protect-chip ' + (checked ? 'checked' : '') + '">' +
          '<input type="checkbox" data-toggle-protect-sub="' + subKey + '" ' + (checked ? 'checked' : '') + ' />' +
          '<span>' + def.name + '</span>' +
        '</label>';
    });

    body.innerHTML =
      '<div class="info-box" style="margin-bottom:12px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<div>' +
            '<b class="text-gold" style="font-size:13.5px;">🧹 하위 장비 자동 정리</b>' +
            '<div class="text-sub" style="font-size:11.5px;margin-top:2px;">장착 장비보다 기본 전투력이 낮은 장비를 자동 분해 · 광석 <b>' + salvagePct + '%</b> 환급</div>' +
          '</div>' +
          '<label class="compact-autosalvage-toggle">' +
            '<input type="checkbox" data-toggle-auto-salvage ' + (autoCfg.enabled ? 'checked' : '') + ' />' +
            '<span class="compact-toggle-track"><span class="compact-toggle-thumb"></span></span>' +
            '<span class="compact-toggle-text"><b>' + (autoCfg.enabled ? 'ON' : 'OFF') + '</b></span>' +
          '</label>' +
        '</div>' +
      '</div>' +
      '<div class="protect-two-row">' +
        '<label class="protect-check-label">' +
          '<input type="checkbox" data-toggle-protect-two ' + (autoCfg.protectTwoSubOptions ? 'checked' : '') + ' />' +
          '<span><b>🛡️ 부가옵션 2줄 장비 무조건 보호</b> <small class="text-sub">(전투력이 낮아도 자동 정리 제외)</small></span>' +
        '</label>' +
      '</div>' +
      '<div class="info-label" style="margin:10px 0 6px;">🛡️ 보호할 부가옵션 선택 (1개라도 포함 시 자동 정리 제외)</div>' +
      '<div class="protect-filter-grid salvage-modal-grid">' + subFilterHtml + '</div>' +
      '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-iron);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
        '<span class="text-sub" style="font-size:12px;">현재 인벤토리 보관 장비: <b>' + inv.length + '개</b></span>' +
        '<button type="button" class="btn btn-sm" data-action="clean-inventory" ' + (inv.length === 0 || isOffseason ? 'disabled' : '') + '>🧹 인벤토리 하위 장비 일괄 정리</button>' +
      '</div>';
  }

  function openSalvageFilterModal(state) {
    renderSalvageFilterModalBody(state);
    const modal = document.getElementById('salvage-filter-modal');
    if (modal) modal.classList.remove('hidden');
  }

  function refreshSalvageFilterModal(state) {
    const modal = document.getElementById('salvage-filter-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderSalvageFilterModalBody(state);
    }
  }

  function closeSalvageFilterModal() {
    const modal = document.getElementById('salvage-filter-modal');
    if (modal) modal.classList.add('hidden');
  }

  function markSingleCraftFeedback(craftResult) {
    const now = Date.now();
    if (!craftResult || !craftResult.ok) return;
    if (craftResult.autoSalvaged) {
      uiState.lastCraftFlashId = null;
      uiState.lastCraftFlashAt = 0;
      const mInfo = craftResult.item && PTE.Config.MINERALS[craftResult.item.mineral];
      uiState.lastAutoSalvageNotice = {
        item: craftResult.item,
        refundOre: craftResult.refundOre || 0,
        refundPct: craftResult.refundPct || 10,
        mineralName: mInfo ? mInfo.name : '',
        unitPowerDelta: craftResult.evalInfo ? craftResult.evalInfo.unitPowerDelta : 0,
        at: now
      };
    } else if (craftResult.item) {
      uiState.lastAutoSalvageNotice = null;
      uiState.lastCraftFlashId = craftResult.item.id;
      uiState.lastCraftFlashAt = now;
    }
  }

  function renderOreSaleModalBody(state) {
    const bodyEl = document.getElementById('ore-sale-body');
    const titleEl = document.getElementById('ore-sale-title');
    const player = PTE.Engine.getMyLord(state);
    if (!bodyEl || !titleEl || !player) return;

    const ov = PTE.Engine.getOreSaleOverview(state, player.id);
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    titleEl.textContent = '💰 하위 광물 금화 판매 (현재 대장간: ' + ov.highestForgeMineralName + ')';

    let rowsHtml = '';
    ov.rows.forEach(function (row) {
      const mc = row.mineralCfg;
      const priceText = typeof row.pricePerOre === 'number'
        ? row.pricePerOre.toFixed(2) + ' G/개'
        : '판매 불가';

      let actionHtml = '';
      if (!row.isSellable) {
        actionHtml = '<span class="badge">🔒 ' + escapeHtml(row.lockReason) + '</span>';
      } else {
        const disabled = isOffseason || row.owned <= 0;
        actionHtml =
          '<div class="ore-sale-actions">' +
            '<button type="button" class="btn btn-sm" data-action="sell-ore" data-mineral="' + row.mineralId + '" data-fraction="0.5" ' + (disabled ? 'disabled' : '') + '>' +
              '50% 판매 (+' + fmt(row.halfGold) + 'G)' +
            '</button>' +
            '<button type="button" class="btn btn-gold btn-sm" data-action="sell-ore" data-mineral="' + row.mineralId + '" data-fraction="1" ' + (disabled ? 'disabled' : '') + '>' +
              '전량 판매 (+' + fmt(row.allGold) + 'G)' +
            '</button>' +
          '</div>';
      }

      rowsHtml +=
        '<tr class="ore-sale-row ' + (!row.isSellable ? 'locked' : '') + '">' +
          '<td><b style="color:' + mc.color + '">' + mc.icon + ' ' + mc.name + '</b></td>' +
          '<td><b>' + fmt(row.owned) + '개</b></td>' +
          '<td class="text-sub">' + priceText + '</td>' +
          '<td class="' + (row.allGold > 0 ? 'text-gold' : 'text-muted') + '"><b>' + (row.isSellable ? '+' + fmt(row.allGold) + ' G' : '—') + '</b></td>' +
          '<td style="text-align:right;">' + actionHtml + '</td>' +
        '</tr>';
    });

    bodyEl.innerHTML =
      '<div class="ore-sale-top-bar">' +
        '<div>' +
          '<div style="font-size:13.5px;font-weight:700;">현재 최고 해금 대장간: <span class="text-gold">' + ov.highestForgeMineralName + '</span></div>' +
          '<div class="text-sub" style="font-size:12px;margin-top:2px;">실수 방지를 위해 <b>' + ov.highestForgeMineralName + '보다 낮은 티어 광물</b>만 금화로 판매할 수 있습니다. (소형 성 시간당 세금의 약 10~15% 보조 수익)</div>' +
        '</div>' +
        '<button type="button" class="btn btn-emerald" data-action="sell-all-ores" ' + (isOffseason || ov.totalSellableGold <= 0 ? 'disabled' : '') + '>' +
          '💰 판매 가능 하위 광물 일괄 판매 (+' + fmt(ov.totalSellableGold) + 'G)' +
        '</button>' +
      '</div>' +
      '<div class="table-scroll-wrap">' +
        '<table class="ore-sale-table">' +
          '<thead><tr><th>광물</th><th>보유량</th><th>개당 단가</th><th>전량 예상 골드</th><th style="text-align:right;">판매</th></tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>';
  }

  function openOreSaleModal(state) {
    const modal = document.getElementById('ore-sale-modal');
    if (!modal) return;
    renderOreSaleModalBody(state);
    modal.classList.remove('hidden');
  }

  function refreshOreSaleModal(state) {
    const modal = document.getElementById('ore-sale-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderOreSaleModalBody(state);
    }
  }

  function closeOreSaleModal() {
    const modal = document.getElementById('ore-sale-modal');
    if (modal) modal.classList.add('hidden');
  }

  function openCraftBatchModal(state, batchReport) {
    uiState.lastBatchReport = batchReport;
    const modal = document.getElementById('craft-batch-modal');
    if (!modal) return;
    renderCraftBatchModalBody(state);
    modal.classList.remove('hidden');
  }

  function renderCraftBatchModalBody(state) {
    const report = uiState.lastBatchReport;
    const titleEl = document.getElementById('craft-batch-title');
    const bodyEl = document.getElementById('craft-batch-body');
    const player = PTE.Engine.getMyLord(state);
    if (!report || !titleEl || !bodyEl || !player) return;
    const autoCfg = PTE.Engine.getAutoSalvageSettings(state);
    const uCfg = PTE.Config.UNIT_TYPES[report.unitId];
    const slotCfg = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === report.slotId; });
    const slotLabel = report.slotId === 'sub' ? uCfg.subSlotName : slotCfg.name;
    const invIds = {};
    (player.inventory || []).forEach(function (it) { invIds[it.id] = true; });
    const eqItem = player.equipment[report.unitId][report.slotId];

    titleEl.textContent = '🔥 ' + report.mineralName + ' ' + uCfg.name + ' ' + slotLabel + ' — ' + report.craftedCount + '회 연속 제작 결과';

    const superiorCount = report.keptEntries.filter(function (e) { return e.evalInfo.isSuperior; }).length;
    const protectedCount = report.keptEntries.filter(function (e) { return e.evalInfo.isProtected; }).length;

    let keptHtml = '';
    if (report.keptEntries.length === 0) {
      keptHtml =
        '<div class="info-box" style="margin-bottom:14px;text-align:center;color:var(--text-sub);padding:18px;">' +
          '이번 ' + report.craftedCount + '회 연속 제작에서는 상위 장비나 보호 필터 해당 장비가 등장하지 않아 모두 자동 정리되었습니다.' +
        '</div>';
    } else {
      let cards = '';
      report.keptEntries.forEach(function (entry) {
        const item = entry.item;
        const liveEval = PTE.Engine.evaluateItemAgainstEquipped(player, item, autoCfg);
        const isEquippedNow = eqItem && eqItem.id === item.id;
        const isInInventory = !!invIds[item.id];
        const cardCls = isEquippedNow
          ? 'is-superior'
          : (entry.evalInfo.isSuperior ? 'is-superior' : (entry.evalInfo.isProtected ? 'is-protected' : ''));

        let tagHtml = '';
        if (isEquippedNow) {
          tagHtml = '<span class="badge badge-gold">✓ 장착 중</span>';
        } else if (entry.evalInfo.isSuperior) {
          tagHtml = '<span class="badge badge-emerald">▲ 상위 (+' + fmt(entry.evalInfo.baseScoreDiff) + ')</span>';
        } else if (entry.evalInfo.isProtected) {
          tagHtml = '<span class="badge badge-protected">🛡️ 보호됨</span>';
        } else if (entry.evalInfo.isInferior) {
          tagHtml = '<span class="badge badge-crimson">▼ 하위 (정리 OFF)</span>';
        } else {
          tagHtml = '<span class="badge">동급</span>';
        }

        const mwBadge = item.level > 100 ? ' <span class="badge badge-masterwork">✨명품</span>' : '';
        const subsHtml = item.subOptions && item.subOptions.length
          ? item.subOptions.map(function (o) { return '<div class="slot-sub-line">• ' + formatSubOption(o) + '</div>'; }).join('')
          : '<div class="text-muted" style="font-size:11px;">부가옵션 없음</div>';
        const reasonLine = entry.evalInfo.isProtected
          ? '<div style="font-size:11px;color:#7dd3fc;margin-top:2px;">보호 사유: ' + escapeHtml(entry.evalInfo.protectionReasons.join(', ')) + '</div>'
          : '';
        const deltaText = liveEval.unitPowerDelta >= 0
          ? '<span class="text-emerald">전투력 +' + fmt(liveEval.unitPowerDelta) + '</span>'
          : '<span class="text-crimson">전투력 ' + fmt(liveEval.unitPowerDelta) + '</span>';

        let btnRow = '';
        if (isEquippedNow) {
          btnRow = '<div class="text-gold" style="font-size:12px;font-weight:700;text-align:center;padding:4px 0;">현재 장착 중인 장비</div>';
        } else if (isInInventory) {
          btnRow =
            '<div class="inventory-card-actions">' +
              '<button type="button" class="btn btn-gold btn-sm" data-action="equip-inv-item" data-item-id="' + item.id + '" style="flex:1;">✓ 즉시 장착</button>' +
              '<button type="button" class="btn btn-sm" data-action="salvage-inv-item" data-item-id="' + item.id + '" style="flex:1;">♻️ 분해</button>' +
            '</div>';
        } else {
          btnRow = '<div class="text-muted" style="font-size:11.5px;text-align:center;padding:4px 0;">분해 완료됨</div>';
        }

        cards +=
          '<div class="inventory-card ' + cardCls + '">' +
            '<div>' +
              '<div class="inventory-card-head">' +
                '<div class="slot-item-name" style="color:' + mineralColor(item.mineral) + ';font-size:13px;">' +
                  item.name + ' Lv.' + item.level + mwBadge +
                '</div>' +
                tagHtml +
              '</div>' +
              '<div class="slot-stat-line">' + formatMainStats(item) + ' · <small>' + deltaText + '</small></div>' +
              subsHtml +
              reasonLine +
            '</div>' +
            btnRow +
          '</div>';
      });

      keptHtml =
        '<div style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">' +
          '<b class="text-gold" style="font-size:13.5px;">✨ 상위 / 보호 보관 장비 (' + report.keptEntries.length + '개)</b>' +
          '<span class="text-sub" style="font-size:12px;">상위 ' + superiorCount + '개 · 🛡️ 보호 보관 ' + protectedCount + '개</span>' +
        '</div>' +
        '<div class="batch-kept-grid">' + cards + '</div>';
    }

    bodyEl.innerHTML =
      '<div class="batch-summary-bar">' +
        '<div class="info-box"><div class="info-label">제작 횟수 / 소모 광석</div><div class="info-value">' + report.craftedCount + '회 <small class="text-sub">(' + fmt(report.oreSpent) + '개)</small></div></div>' +
        '<div class="info-box"><div class="info-label">상위 / 보호 보관</div><div class="info-value text-emerald">' + report.keptEntries.length + '개 <small class="text-sub">(보호 ' + protectedCount + ')</small></div></div>' +
        '<div class="info-box"><div class="info-label">자동 정리 / 광석 환급</div><div class="info-value text-gold">' + report.salvagedCount + '개 <small class="text-emerald">(+' + fmt(report.totalRefundOre) + '개)</small></div></div>' +
      '</div>' +
      keptHtml +
      '<div class="batch-salvage-footer">' +
        '<div>♻️ <b>자동 정리된 하위 장비</b>: <b class="text-gold">' + report.salvagedCount + '개</b>' +
          (report.autoSalvageEnabled ? '' : ' <small class="text-sub">(자동 정리 OFF 상태)</small>') +
        '</div>' +
        '<div>⛏️ <b>총 환급 광석량</b>: <b class="text-emerald">' + report.mineralName + ' +' + fmt(report.totalRefundOre) + '개</b> <small class="text-sub">(분해 환급률 ' + report.refundPct + '%)</small></div>' +
      '</div>';
  }

  function refreshCraftBatchModal(state) {
    const modal = document.getElementById('craft-batch-modal');
    if (modal && !modal.classList.contains('hidden')) {
      renderCraftBatchModalBody(state);
    }
  }

  function closeCraftBatchModal() {
    const modal = document.getElementById('craft-batch-modal');
    if (modal) modal.classList.add('hidden');
    uiState.lastBatchReport = null;
  }

  function closeBattleModal() {
    const modal = document.getElementById('battle-modal');
    if (modal) modal.classList.add('hidden');
  }

  // ========================
  // 8-3. 터치 친화 상세 정보 하단 시트 (성 정보 · 장비 상세 · 연구 상세)
  // ========================

  function openInfoSheet(title, bodyHtml) {
    const modal = document.getElementById('info-sheet-modal');
    const titleEl = document.getElementById('info-sheet-title');
    const bodyEl = document.getElementById('info-sheet-body');
    if (!modal || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = bodyHtml;
    modal.classList.remove('hidden');
  }

  function closeInfoSheet() {
    const modal = document.getElementById('info-sheet-modal');
    if (modal) modal.classList.add('hidden');
  }

  function openCastleInfoSheet(state, castleId) {
    const cfg = PTE.Engine.getCastleConfig(castleId);
    const rt = state.castles[castleId];
    if (!cfg || !rt) return;

    const name = PTE.Engine.getCastleName(state, castleId);
    const owner = rt.ownerId ? state.lords[rt.ownerId] : null;
    const isEmptyCap = cfg.type === 'capital' && !owner;
    const typeInfo = PTE.Config.CASTLE_TYPES[cfg.type];
    const player = PTE.Engine.getMyLord(state);
    const myUid = PTE.Engine.getMyLordId(state);
    const playerPower = player ? PTE.Engine.computeArmyPower(player, false, state) : 0;
    const playerTroopsTotal = player ? PTE.Engine.getTotalTroops(player.troops) : 0;
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const isFinalDay = PTE.Engine.isFinalDayDoubleScore(state);
    const chalRem = PTE.Engine.getChallengerBuffRemainingSec(state, castleId);
    const shieldRem = PTE.Engine.getCastleShieldRemainingSec(state, castleId);
    const effScoreHr = typeInfo.scorePerHour * (isFinalDay ? 2 : 1);
    const displayTax = isEmptyCap ? 0 : (typeInfo.taxPerTick * (chalRem > 0 ? PTE.Config.SEASON_CONFIG.challengerTaxMultiplier : 1));
    const taxUnitLabel = PTE.Config.TAX_TICK_SECONDS === 60 ? '/분' : '/' + PTE.Config.TAX_TICK_SECONDS + '초';

    const ownerDisplay = isEmptyCap
      ? '<span class="text-muted">🔒 빈 본성 (미입주 · 불가침)</span>'
      : (owner
        ? '<span class="lord-dot" style="background:' + owner.color + '"></span>' + escapeHtml(owner.name || '미설정')
        : '<span class="text-sub">중립 수비대</span>');

    let detailHtml =
      '<div class="castle-info-grid" style="margin-top:0;">' +
        '<div class="info-box"><div class="info-label">현재 점령 영주</div><div class="info-value">' + ownerDisplay + '</div></div>' +
        '<div class="info-box"><div class="info-label">세금 / 패권 점수</div><div class="info-value text-gold">' + (isEmptyCap ? '미입주' : ('+' + displayTax + 'G' + taxUnitLabel + ' · ' + effScoreHr + '점/시')) + '</div></div>' +
      '</div>';

    if (chalRem > 0) {
      detailHtml += '<div class="challenger-box">🔥🚩 <b>[제국에 도전한 자]</b> 세금 2배 적용 중 · 남은 시간 <b>' + fmtMinSec(chalRem) + '</b></div>';
    }
    const sheetRaidInfo = typeInfo.captureable && owner
      ? PTE.Engine.getAntiEmpireRaidInfo(state, owner.id, castleId)
      : { active: false };
    if (sheetRaidInfo.active) {
      if (owner.id !== myUid) {
        detailHtml +=
          '<div class="challenger-box" style="border-color:rgba(248,113,113,0.6);background:rgba(127,29,29,0.32);">' +
            '🔥⚔️ <b>[' + escapeHtml(sheetRaidInfo.name) + ' ' + sheetRaidInfo.stage + '단계]</b> (황실 ' + sheetRaidInfo.grandCount + '성 보유)<br/>' +
            '공격 전투력 <b class="text-emerald">+' + sheetRaidInfo.attackerStatBuffPct + '%</b> · 상대 보호막 <b>-' + sheetRaidInfo.shieldReductionPct + '%</b> · 현상금 <b class="text-gold">+' + fmt(sheetRaidInfo.bountyGold) + 'G</b>' +
          '</div>';
      } else {
        detailHtml +=
          '<div class="shield-box" style="border-color:rgba(245,158,11,0.55);background:rgba(120,53,15,0.28);">' +
            '⚠️ <b>[' + escapeHtml(sheetRaidInfo.name) + ' ' + sheetRaidInfo.stage + '단계] 견제 대상</b> — 신규 보호막 <b>-' + sheetRaidInfo.shieldReductionPct + '%</b> · 적 공격 시 <b>+' + sheetRaidInfo.attackerStatBuffPct + '%</b>' +
          '</div>';
      }
    }
    if (shieldRem > 0) {
      detailHtml += '<div class="shield-box">🛡️ <b>점령 보호막 발동 중</b> · 남은 시간 <b>' + fmtTime(shieldRem) + '</b></div>';
    }

    if (isEmptyCap) {
      detailHtml += '<div class="info-box" style="margin-top:8px;">🔒 <b>빈 본성 (불가침 구역)</b> — 새로운 영주 입장을 기다리는 중이며, 절대 공격하거나 침범할 수 없습니다.</div>';
    } else if (!typeInfo.captureable) {
      detailHtml += '<div class="info-box" style="margin-top:8px;">🛡️ <b>본성은 절대 점령 불가</b>입니다.</div>';
    } else {
      const intel = PTE.Engine.getCastleScoutIntel(state, castleId, myUid);
      const defSide = intel.defSide;
      const defPower = PTE.Engine.computeSidePower(defSide);
      let sheetPlayerPower = playerPower;
      if (player && sheetRaidInfo.active && owner && owner.id !== myUid) {
        const buffedStats = PTE.Engine.applyRaidBuffToAllUnitStats(PTE.Engine.computeAllUnitStats(player, state), sheetRaidInfo.attackerStatBuffPct);
        sheetPlayerPower = PTE.Engine.computeSidePower({ troops: player.troops, stats: buffedStats });
      }
      const isSheetAdjacent = !!(myUid && PTE.Engine.isCastleAdjacentToLord(state, myUid, castleId));
      let troopLine = '';
      if (intel.mode === 'none') {
        troopLine = '<div class="text-sub" style="font-size:12px;margin-top:6px;">🔭 정찰망 미구축 — 추정 총 병력 약 <b>' + PTE.Engine.getTotalTroops(defSide.troops) + '명</b></div>';
      } else if (intel.mode === 'primary') {
        const pCfg = PTE.Config.UNIT_TYPES[intel.primaryUnit];
        troopLine = '<div class="text-gold" style="font-size:12.5px;margin-top:6px;">🔭 주력 병종: <b>' + pCfg.icon + ' ' + pCfg.name + '</b></div>';
      } else if (intel.mode === 'approx') {
        troopLine = '<div class="troop-mini-row"><div class="troop-chip">🛡️ ~' + intel.approxRatios.infantry + '%</div><div class="troop-chip">🐎 ~' + intel.approxRatios.cavalry + '%</div><div class="troop-chip">🏹 ~' + intel.approxRatios.archer + '%</div></div>';
      } else {
        troopLine = '<div class="troop-mini-row"><div class="troop-chip">🛡️ ' + defSide.troops.infantry + '명</div><div class="troop-chip">🐎 ' + defSide.troops.cavalry + '명</div><div class="troop-chip">🏹 ' + defSide.troops.archer + '명</div></div>';
      }

      const sheetWallActive = PTE.Engine.isCastleWallReinforced(state, castleId);
      if (sheetWallActive) {
        detailHtml += '<div class="info-box" style="margin-top:8px;border-color:rgba(251,191,36,0.55);background:rgba(120,53,15,0.28);font-size:12px;">🧱 <b class="text-gold">성벽 보강재 가동 중</b> (체력+55% · 방어+35% · 투석기 포격 방어 · 오늘 23:59까지)</div>';
      }

      detailHtml +=
        '<div class="info-box" style="margin-top:8px;">' +
          '<div class="info-label" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<span>수비군: ' + escapeHtml(defSide.name) + '</span>' +
            (defSide.isNeutral && cfg.isStarterSmall ? '<span class="badge badge-emerald">🌱 입문 추천</span>' : '') +
          '</div>' +
          (defSide.isNeutral && cfg.isStarterSmall
            ? '<div style="font-size:11.5px;color:var(--emerald);margin:4px 0 2px;">초반 입문 관문 · 구리 초반 장비 3~4부위로 안정적 점령 가능!</div>'
            : '') +
          '<div class="info-value">예상 전투력 <span class="text-crimson">' + fmt(defPower) + '</span>' +
            (player && sheetRaidInfo.active && owner && owner.id !== myUid
              ? ' <small class="text-emerald">(레이드 적용 내 전투력 ' + fmt(sheetPlayerPower) + ')</small>'
              : (player ? ' <small class="text-sub">(내 전투력 ' + fmt(playerPower) + ')</small>' : '')) +
          '</div>' +
          troopLine +
        '</div>';

      if (state.isSpectator || !player) {
        detailHtml += '<button type="button" class="btn" disabled style="width:100%;margin-top:10px;">👁️ 관전 모드</button>';
      } else if (isOffseason) {
        detailHtml += '<button type="button" class="btn" disabled style="width:100%;margin-top:10px;">🌙 오프시즌 중</button>';
      } else if (rt.ownerId === myUid) {
        const curDefTotal = PTE.Engine.getTotalTroops(defSide.troops);
        const tgtDefTotal = defSide.targetTroops ? PTE.Engine.getTotalTroops(defSide.targetTroops) : curDefTotal;
        const myWsSheet = PTE.Engine.syncSiegeWorkshopDaily(player);
        const wallStockSheet = (myWsSheet && myWsSheet.stock && myWsSheet.stock.wall_reinforce) || 0;
        detailHtml +=
          '<div class="info-box" style="margin-top:8px;font-size:12.5px;">✓ 아군 점령지 · 주둔 <b class="text-emerald">' + fmt(curDefTotal) + ' / ' + fmt(tgtDefTotal) + '명</b></div>' +
          '<button type="button" class="btn btn-gold" data-action="open-defense-castle" data-castle-id="' + castleId + '" data-close-sheet="true" style="width:100%;margin-top:10px;">🛡️ 수비 편성하기</button>' +
          (sheetWallActive
            ? '<button type="button" class="btn btn-sm" disabled style="width:100%;margin-top:6px;">🧱 성벽 보강재 가동 중 (오늘 23:59까지)</button>'
            : (wallStockSheet > 0
              ? '<button type="button" class="btn btn-emerald btn-sm" data-action="install-wall-reinforce" data-castle-id="' + castleId + '" data-close-sheet="true" style="width:100%;margin-top:6px;">🧱 성벽 보강재 설치 (보유 ' + wallStockSheet + '개)</button>'
              : '<button type="button" class="btn btn-sm" data-action="open-forge-subtab" data-subtab="siege" data-close-sheet="true" style="width:100%;margin-top:6px;">🧱 공성 공방에서 보강재 제작 (10분)</button>'));
      } else if (!isSheetAdjacent) {
        const linkedNames = cfg.neighbors.map(function (nId) { return PTE.Engine.getCastleName(state, nId); }).join(', ');
        detailHtml +=
          '<div class="info-box" style="margin-top:8px;font-size:12px;color:var(--text-sub);">🔒 <b>인접 영토 연결 필요</b> (연결 거점: ' + escapeHtml(linkedNames) + ')</div>' +
          '<button type="button" class="btn" disabled style="width:100%;margin-top:8px;">🔒 인접 영토와 연결되지 않음</button>';
      } else if (shieldRem > 0) {
        detailHtml += '<button type="button" class="btn" disabled style="width:100%;margin-top:10px;">🛡️ 보호막 종료 후 공격 가능</button>';
      } else if (playerTroopsTotal <= 0) {
        detailHtml += '<button type="button" class="btn btn-gold" data-nav-jump="barracks" data-close-sheet="true" style="width:100%;margin-top:10px;">병력 전멸 — 훈련소로 이동</button>';
      } else {
        const myWsSheet = PTE.Engine.syncSiegeWorkshopDaily(player);
        const catStockSheet = (myWsSheet && myWsSheet.stock && myWsSheet.stock.catapult) || 0;
        if (catStockSheet <= 0) uiState.useCatapultNextAttack = false;
        detailHtml +=
          '<div class="catapult-toggle-box" style="margin-top:8px;">' +
            '<label class="catapult-toggle-label">' +
              '<input type="checkbox" data-toggle-catapult="true" ' + (uiState.useCatapultNextAttack && catStockSheet > 0 ? 'checked' : '') + ' ' + (catStockSheet <= 0 ? 'disabled' : '') + ' />' +
              '<span>💣 <b>공성용 투석기 투입</b> (+18% 공 · 선제포격 -12%)</span>' +
            '</label>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;font-size:11.5px;">' +
              '<span class="' + (catStockSheet > 0 ? 'text-gold' : 'text-muted') + '">당일 보유: <b>' + catStockSheet + '개</b></span>' +
              '<button type="button" class="btn btn-xs" data-action="open-forge-subtab" data-subtab="siege" data-close-sheet="true">공성 공방 →</button>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-crimson" data-action="attack-castle" data-castle-id="' + castleId + '" data-close-sheet="true" style="width:100%;margin-top:10px;">' + (sheetRaidInfo.active ? '🔥⚔️ [반제국 연합 레이드] ' : '⚔️ ') + (uiState.useCatapultNextAttack && catStockSheet > 0 ? '💣 ' : '') + '[' + escapeHtml(name) + '] 공성전 출정</button>';
      }
    }

    openInfoSheet((isEmptyCap ? '🔒 ' : cfg.type === 'grand' ? '👑 ' : cfg.type === 'capital' ? '🏰 ' : '🏯 ') + name + ' (' + (isEmptyCap ? '빈 본성' : typeInfo.label) + ')', detailHtml);
  }

  function openEquipSlotInfoSheet(state, unitId, slotId) {
    const player = PTE.Engine.getMyLord(state);
    const uCfg = PTE.Config.UNIT_TYPES[unitId];
    const sl = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === slotId; });
    if (!player || !uCfg || !sl) return;
    const slotLabel = slotId === 'sub' ? uCfg.subSlotName : sl.name;
    const equipped = player.equipment[unitId][slotId];
    const roleDesc =
      sl.category === 'attack' ? slotLabel + ': 해당 병종 전체의 기본 공격력을 증가시킵니다.' :
      sl.category === 'defense' ? slotLabel + ': 해당 병종 전체의 기본 체력(HP)을 증가시킵니다.' :
      unitId === 'cavalry' ? '마갑: 기병 방어력 증가 — 방어/(방어+공격×1.5) 공식으로 최대 60%(중갑 기마술 63%) 피해 감소.' :
      unitId === 'infantry' ? '방패: 보병 블럭 확률(최대 50%, 방패 숙련 55%) 및 보조 체력 증가.' :
      '화살통: 궁병 공격속도 및 보조 공격력 증가.';

    let eqHtml = '<div class="info-box"><div class="text-muted">현재 장착된 장비가 없습니다.</div></div>';
    if (equipped) {
      const baseScore = PTE.Engine.computeItemBaseScore(equipped);
      const subsHtml = equipped.subOptions && equipped.subOptions.length
        ? equipped.subOptions.map(function (o) {
            const def = PTE.Config.SUB_OPTIONS[o.key];
            const capNote = def && def.cap ? ' (최대 상한 ' + def.cap + '%)' : '';
            return '<div class="slot-sub-line" style="font-size:12.5px;">• ' + formatSubOption(o) + '<small class="text-muted">' + capNote + '</small></div>';
          }).join('')
        : '<div class="text-muted" style="font-size:12px;">부가옵션 없음</div>';
      eqHtml =
        '<div class="info-box">' +
          '<div class="info-label">현재 장착 장비 (기본 전투력 점수 ' + fmt(baseScore) + ')</div>' +
          '<div class="slot-item-name" style="color:' + mineralColor(equipped.mineral) + ';font-size:15px;">' + equipped.name + ' Lv.' + equipped.level + '</div>' +
          '<div class="slot-stat-line" style="font-size:13.5px;margin:6px 0;">' + formatMainStats(equipped) + '</div>' +
          subsHtml +
        '</div>';
    }

    openInfoSheet(
      uCfg.icon + ' ' + uCfg.name + ' · ' + sl.icon + ' ' + slotLabel + ' 상세',
      '<div class="info-box" style="margin-bottom:10px;font-size:12.5px;color:var(--text-sub);">' + roleDesc + '</div>' + eqHtml
    );
  }

  function openResearchInfoSheet(state, researchId) {
    const player = PTE.Engine.getMyLord(state);
    const cfg = PTE.Config.RESEARCH_CONFIG[researchId];
    if (!player || !cfg) return;
    const isOffseason = !state.season.isPreseason && state.season.status === 'offseason';
    const lv = player.research[researchId] || 0;
    const isMax = lv >= cfg.maxLevel;
    const curText = cfg.effectFormatter ? cfg.effectFormatter(lv) : ('+' + (lv * cfg.bonusPerLevel) + cfg.unit);
    const nextText = isMax ? '최대 레벨 도달' : (cfg.effectFormatter ? cfg.effectFormatter(lv + 1) : ('+' + ((lv + 1) * cfg.bonusPerLevel) + cfg.unit));
    const maxText = cfg.effectFormatter ? cfg.effectFormatter(cfg.maxLevel) : ('+' + (cfg.maxLevel * cfg.bonusPerLevel) + cfg.unit);
    const cost = PTE.Engine.getResearchCost(state, researchId, lv);

    const bodyHtml =
      '<div class="info-box" style="margin-bottom:10px;font-size:13px;">' + cfg.desc + '</div>' +
      '<div class="info-box" style="margin-bottom:10px;">' +
        '<div class="stat-row"><span>현재 레벨</span><b class="text-gold">Lv.' + lv + ' / ' + cfg.maxLevel + '</b></div>' +
        '<div class="stat-row"><span>현재 적용 효과</span><b class="text-emerald">' + curText + '</b></div>' +
        '<div class="stat-row"><span>다음 단계 효과</span><b class="text-gold">' + nextText + '</b></div>' +
        '<div class="stat-row"><span>최대(Lv.' + cfg.maxLevel + ') 효과</span><b>' + maxText + '</b></div>' +
      '</div>' +
      (!isMax
        ? '<button type="button" class="btn btn-gold" data-action="upgrade-research" data-research="' + researchId + '" data-close-sheet="true" style="width:100%;" ' + (player.gold < cost || isOffseason ? 'disabled' : '') + '>연구 진행 (' + fmt(cost) + ' 골드)</button>'
        : '<div class="text-emerald" style="text-align:center;font-weight:700;">✓ 최대 단계 연구 완료</div>');

    openInfoSheet(cfg.icon + ' ' + cfg.name + ' 상세 정보', bodyHtml);
  }

  function switchTab(tabId, state) {
    uiState.activeTab = tabId;
    document.querySelectorAll('.nav-tab').forEach(function (btn) {
      const btnTab = btn.getAttribute('data-tab');
      const isArmyMobileGroup = btn.getAttribute('data-mobile-group') === 'army' && isMobileViewport() && (tabId === 'barracks' || tabId === 'defense');
      btn.classList.toggle('active', btnTab === tabId || isArmyMobileGroup);
    });
    document.querySelectorAll('.tab-view').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'view-' + tabId);
    });
    renderActiveTab(state);
  }

  function renderActiveTab(state) {
    renderHud(state);
    if (uiState.activeTab === 'map') renderMapTab(state);
    else if (uiState.activeTab === 'barracks') renderBarracksTab(state);
    else if (uiState.activeTab === 'defense') renderDefenseTab(state);
    else if (uiState.activeTab === 'mine') renderMineTab(state);
    else if (uiState.activeTab === 'forge') renderForgeTab(state);
    else if (uiState.activeTab === 'research') renderResearchTab(state);
    else if (uiState.activeTab === 'hof') renderHofTab(state);
  }

  PTE.UI = {
    uiState: uiState,
    showToast: showToast,
    showLoading: showLoading,
    hideLoading: hideLoading,
    setAuthMode: setAuthMode,
    openAuthModal: openAuthModal,
    closeAuthModal: closeAuthModal,
    showAuthError: showAuthError,
    setAuthSubmitting: setAuthSubmitting,
    openSetupModal: openSetupModal,
    refreshSetupModal: refreshSetupModal,
    selectSetupCapital: selectSetupCapital,
    closeSetupModal: closeSetupModal,
    showSetupError: showSetupError,
    setSetupSubmitting: setSetupSubmitting,
    openHostAdminModal: openHostAdminModal,
    refreshHostAdminModal: refreshHostAdminModal,
    closeHostAdminModal: closeHostAdminModal,
    openHostResetConfirmModal: openHostResetConfirmModal,
    refreshHostResetConfirmModal: refreshHostResetConfirmModal,
    closeHostResetConfirmModal: closeHostResetConfirmModal,
    openSeasonEndModal: openSeasonEndModal,
    closeSeasonEndModal: closeSeasonEndModal,
    openTitleSelectModal: openTitleSelectModal,
    selectTitleChoiceCard: selectTitleChoiceCard,
    closeTitleSelectModal: closeTitleSelectModal,
    renderHud: renderHud,
    renderActiveTab: renderActiveTab,
    switchTab: switchTab,
    playBattleAnimation: playBattleAnimation,
    skipBattleAnimation: skipBattleAnimation,
    updateAnimSpeedButton: updateAnimSpeedButton,
    openBattleModal: openBattleModal,
    closeBattleModal: closeBattleModal,
    openCraftBatchModal: openCraftBatchModal,
    refreshCraftBatchModal: refreshCraftBatchModal,
    closeCraftBatchModal: closeCraftBatchModal,
    openSalvageConfirmModal: openSalvageConfirmModal,
    closeSalvageConfirmModal: closeSalvageConfirmModal,
    openSalvageFilterModal: openSalvageFilterModal,
    refreshSalvageFilterModal: refreshSalvageFilterModal,
    closeSalvageFilterModal: closeSalvageFilterModal,
    markSingleCraftFeedback: markSingleCraftFeedback,
    openHelpModal: openHelpModal,
    refreshHelpModal: refreshHelpModal,
    closeHelpModal: closeHelpModal,
    renderGuideMissionBanner: renderGuideMissionBanner,
    jumpToGuideMission: jumpToGuideMission,
    clearGuideHighlight: clearGuideHighlight,
    openOreSaleModal: openOreSaleModal,
    refreshOreSaleModal: refreshOreSaleModal,
    closeOreSaleModal: closeOreSaleModal,
    isMobileViewport: isMobileViewport,
    adjustMapZoom: adjustMapZoom,
    resetMapZoom: resetMapZoom,
    openInfoSheet: openInfoSheet,
    closeInfoSheet: closeInfoSheet,
    openCastleInfoSheet: openCastleInfoSheet,
    openEquipSlotInfoSheet: openEquipSlotInfoSheet,
    openResearchInfoSheet: openResearchInfoSheet,
    getDefenseDraft: getDefenseDraft,
    collectAllDefenseDrafts: collectAllDefenseDrafts,
    clearDefenseDraft: clearDefenseDraft,
    clearAllDefenseDrafts: clearAllDefenseDrafts,
    toggleDefenseMainCastle: toggleDefenseMainCastle,
    toggleDefenseZeroCastle: toggleDefenseZeroCastle,
    setDefenseMainRatioPct: setDefenseMainRatioPct,
    applyDefenseStrategicDistribute: applyDefenseStrategicDistribute,
    updateDefenseDraftUnit: updateDefenseDraftUnit,
    applyDefensePreset: applyDefensePreset,
    patchDefenseLiveMetrics: patchDefenseLiveMetrics,
    renderDefenseTab: renderDefenseTab
  };
})(window);
