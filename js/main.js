/**
 * Protect the Empire - Multiplayer Bootstrap, Auth Flow & Real-Time Firestore Sync (v6)
 * - 매초 서버 쓰기 0회: 실제 행동 시에만 Firestore 기록 + 로컬 250ms 부드러운 보간
 * - 공성전, 수비 편성, 빈 본성 배정, 시즌 정산/개막/초기화는 Firestore runTransaction으로 원자적 처리
 */
(function (global) {
  'use strict';

  const PTE = (global.PTE = global.PTE || {});
  let gameState = null;
  let booted = false;
  let controlsBound = false;
  let loopStarted = false;
  let uiRefreshAccumSec = 0;
  let lastTickMs = Date.now();
  let actionInFlight = false;
  let seasonTxCooldownUntil = 0;
  let lastSeenResetNonce = null;
  let lastSeenResetToken = null;
  let lastSeenSeasonNumber = null;
  let resetSyncInProgress = false;
  let resetToastShownForToken = null;
  let lastShownSettlementSeason = null;
  let initialOfflineToastShown = false;
  let onboardingAutoOpenedForUid = null;
  let clientReloadScheduled = false;
  let versionSyncTriggered = false;

  function forceReloadLatestVersion(reasonMsg) {
    if (clientReloadScheduled) return;
    clientReloadScheduled = true;
    PTE.UI.showToast(reasonMsg || '🔄 새 밸런스 패치가 감지되었습니다! 최신 버전으로 새로고침합니다...', true);
    setTimeout(function () {
      try {
        const url = new URL(global.location.href);
        url.searchParams.set('v', String(Date.now()));
        global.location.replace(url.toString());
      } catch (e) {
        global.location.reload();
      }
    }, 1200);
  }

  function renderAll() {
    if (!gameState) return;
    PTE.UI.renderActiveTab(gameState);
    PTE.UI.refreshOreSaleModal(gameState);
    PTE.UI.refreshCraftBatchModal(gameState);
    PTE.UI.refreshHostAdminModal(gameState);
    PTE.UI.refreshHostResetConfirmModal(gameState);
    PTE.UI.refreshSetupModal(gameState);
    PTE.UI.refreshHelpModal(gameState);
    PTE.UI.refreshSalvageFilterModal(gameState);
  }

  function getExpectedSeasonMeta() {
    return {
      seasonNumber: (gameState && gameState.season && gameState.season.number) || 1,
      seasonResetToken: (gameState && gameState.season && gameState.season.seasonResetToken) || 0
    };
  }

  async function finalizeHelpModalClose() {
    PTE.UI.closeHelpModal();
    const me = gameState ? PTE.Engine.getMyLord(gameState) : null;
    if (me && me.tutorial && !me.tutorial.introSeen) {
      PTE.Engine.markTutorialIntroSeen(gameState, gameState.myUid);
      await persistMyPlayer();
    }
  }

  function presentBattleOutcome(report) {
    const showAnim = !!(gameState.settings && gameState.settings.showBattleAnim);
    if (showAnim) {
      PTE.UI.playBattleAnimation(gameState, report, function () {
        PTE.UI.openBattleModal(report);
      });
    } else {
      PTE.UI.openBattleModal(report);
    }
  }

  function closeTransientModalsOnReset() {
    PTE.UI.skipBattleAnimation();
    PTE.UI.closeBattleModal();
    PTE.UI.closeSeasonEndModal();
    PTE.UI.closeTitleSelectModal();
    PTE.UI.closeSalvageConfirmModal();
    PTE.UI.closeSalvageFilterModal();
    PTE.UI.closeOreSaleModal();
    PTE.UI.closeCraftBatchModal();
    PTE.UI.closeHostResetConfirmModal();
    PTE.UI.closeInfoSheet();
    PTE.UI.clearGuideHighlight();
    PTE.UI.clearAllDefenseDrafts();
    PTE.UI.uiState.lastAutoSalvageNotice = null;
    PTE.UI.uiState.forgeSubTab = 'craft';
    PTE.UI.uiState.forgeMineral = 'copper';
    PTE.UI.uiState.useCatapultNextAttack = false;
    PTE.UI.uiState.selectedCastleId = 'small_0';
  }

  /**
   * 시즌 초기화 / 새 시즌 개막 감지 시 로컬 옛날 상태로 서버를 덮어쓰지 않고
   * 즉시 초기화된 최신 서버 상태를 다시 불러오는 안전 동기화 루틴
   */
  async function resyncWorldAfterSeasonReset(showStandardToast, customToastMsg) {
    if (!gameState || !PTE.Firebase) return;
    resetSyncInProgress = true;
    closeTransientModalsOnReset();
    try {
      const fresh = await PTE.Firebase.fetchFreshWorldState();
      if (fresh && fresh.ok) {
        if (fresh.meta) {
          lastSeenResetNonce = fresh.meta.seasonResetNonce || 0;
          lastSeenResetToken = fresh.meta.seasonResetToken || 0;
          lastSeenSeasonNumber = fresh.meta.seasonNumber || 1;
          applyMetaSnapshot(fresh.meta, true);
        }
        if (fresh.map) {
          applyMapSnapshot(fresh.map, true);
        }
        if (fresh.logs) {
          applyLogsSnapshot(fresh.logs, true);
        }
        if (fresh.players) {
          applyPlayersSnapshot(fresh.players, true);
        }
        renderAll();
      }
      const tokenKey = String(lastSeenSeasonNumber) + ':' + String(lastSeenResetToken) + ':' + String(lastSeenResetNonce);
      if (customToastMsg) {
        resetToastShownForToken = tokenKey;
        PTE.UI.showToast(customToastMsg);
      } else if (showStandardToast && resetToastShownForToken !== tokenKey) {
        resetToastShownForToken = tokenKey;
        PTE.UI.showToast('새 시즌이 시작되어 게임 상태가 초기화되었습니다.');
      }
    } finally {
      resetSyncInProgress = false;
    }
  }

  // ========================
  // 1. Firestore 실시간 스냅샷 반영
  // ========================

  function applyMetaSnapshot(meta, skipResetTrigger) {
    if (!meta || !gameState) return;
    const nowMs = Date.now();
    const prevStatus = gameState.season.status;
    const incomingSeasonNum = meta.seasonNumber || 1;
    const incomingNonce = meta.seasonResetNonce || 0;
    const incomingToken = meta.seasonResetToken || 0;

    const resetDetected = !skipResetTrigger && (
      (lastSeenResetToken !== null && incomingToken !== lastSeenResetToken) ||
      (lastSeenResetNonce !== null && incomingNonce !== lastSeenResetNonce) ||
      (lastSeenSeasonNumber !== null && incomingSeasonNum !== lastSeenSeasonNumber)
    );

    gameState.season.number = incomingSeasonNum;
    gameState.season.name = meta.seasonName || ('제' + gameState.season.number + '시즌: 깨어난 대륙');
    gameState.season.isPreseason = !!meta.isPreseason;
    gameState.season.cheatPanelEnabled = !!meta.cheatPanelEnabled;
    gameState.season.hostUid = meta.hostUid || null;
    gameState.season.weekIndex = meta.weekIndex || PTE.Config.getKstWeekInfo(nowMs).weekIndex;
    gameState.season.startMs = meta.startMs || nowMs;
    const maxDurMs = PTE.Config.SEASON_CONFIG.durationSeconds * 1000;
    const rawEndMs = meta.endMs || PTE.Config.getKstWeekInfo(gameState.season.startMs).seasonEndMs;
    gameState.season.endMs = (!gameState.season.isPreseason && rawEndMs > gameState.season.startMs + maxDurMs)
      ? PTE.Config.getKstWeekInfo(gameState.season.startMs).seasonEndMs
      : rawEndMs;
    gameState.season.nextStartMs = meta.nextStartMs || PTE.Config.getKstWeekInfo(nowMs).nextStartMs;
    gameState.season.status = meta.status || 'active';
    gameState.season.prevChampionId = meta.prevChampionId || null;
    gameState.season.prevChampionName = meta.prevChampionName || null;
    gameState.season.prevChampionKingdom = meta.prevChampionKingdom || null;
    gameState.season.pendingSettlement = meta.pendingSettlement || null;
    gameState.season.balancePatch = PTE.State.normalizeBalancePatch(meta.balancePatch);
    gameState.season.minClientVersion = meta.minClientVersion || '';
    gameState.season.seasonResetNonce = incomingNonce;

    // 클라이언트 버전 강제 동기화 (구버전 캐시 탭의 4시간 보호막·원거리 점령 원천 차단)
    const myClientVer = (PTE.Config && PTE.Config.CLIENT_VERSION) || '';
    const srvMinVer = meta.minClientVersion ? String(meta.minClientVersion) : '';
    if (srvMinVer && myClientVer && srvMinVer > myClientVer) {
      forceReloadLatestVersion('🔄 새 밸런스 패치(' + srvMinVer + ')가 적용되었습니다! 최신 버전으로 자동 새로고침합니다.');
      return;
    } else if (myClientVer && (!srvMinVer || myClientVer > srvMinVer) && !versionSyncTriggered && gameState.myUid) {
      versionSyncTriggered = true;
      PTE.Firebase.syncMinClientVersion(myClientVer);
    }
    gameState.season.seasonResetToken = incomingToken;
    gameState.season.durationSeconds = PTE.Engine.getSeasonDurationSec(gameState);
    gameState.season.elapsedSeconds = PTE.Engine.getSeasonElapsedSec(gameState, nowMs);
    gameState.season.dayNumber = Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(gameState.season.elapsedSeconds / 86400) + 1);

    gameState.hallOfFame = Array.isArray(meta.hallOfFame) ? meta.hallOfFame : [];
    gameState.isHost = !!(gameState.myUid && gameState.season.hostUid === gameState.myUid);

    // 현재 로그인 유저의 시즌 개막 퀘스트도 새 seasonNumber/seasonResetToken에 맞춰 자동 동기화
    const curMe = PTE.Engine.getMyLord(gameState);
    if (curMe) {
      PTE.Engine.syncTutorialForSeason(gameState, curMe);
    }

    lastSeenResetNonce = incomingNonce;
    lastSeenResetToken = incomingToken;
    lastSeenSeasonNumber = incomingSeasonNum;

    // 방장 시즌 초기화 또는 새 시즌 개막 감지 시 옛날 로컬 상태 덮어쓰기 차단 + 최신 서버 상태 즉시 재조회
    if (resetDetected) {
      resyncWorldAfterSeasonReset(true);
      return;
    }

    // 오프시즌 정산 팝업 자동 표시 (최초 1회)
    if (
      gameState.worldLoaded &&
      !gameState.season.isPreseason &&
      gameState.season.status === 'offseason' &&
      gameState.season.pendingSettlement &&
      lastShownSettlementSeason !== gameState.season.pendingSettlement.seasonNumber
    ) {
      lastShownSettlementSeason = gameState.season.pendingSettlement.seasonNumber;
      if (prevStatus === 'active' || gameState.playerProfile.setupCompleted) {
        PTE.UI.openSeasonEndModal(gameState);
      }
    }

    if (gameState.worldLoaded) renderAll();
  }

  function applyMapSnapshot(mapDoc, fromFreshResync) {
    if (!gameState) return;
    if (resetSyncInProgress && !fromFreshResync) return;
    const elapsedSec = PTE.Engine.getSeasonElapsedSec(gameState, Date.now());
    gameState.castles = PTE.State.normalizeCastlesMap(mapDoc && mapDoc.castles, elapsedSec);
    if (gameState.worldLoaded) renderAll();
  }

  function applyLogsSnapshot(logsDoc, fromFreshResync) {
    if (!gameState) return;
    if (resetSyncInProgress && !fromFreshResync) return;
    gameState.chronicle = logsDoc && Array.isArray(logsDoc.entries)
      ? logsDoc.entries.slice(0, 30)
      : [];
    if (gameState.worldLoaded && PTE.UI.uiState.activeTab === 'map') {
      PTE.UI.renderActiveTab(gameState);
    }
  }

  function applyPlayersSnapshot(playersMap, fromFreshResync) {
    if (!gameState) return;
    if (resetSyncInProgress && !fromFreshResync) return;

    const myUid = gameState.myUid;
    const nowMs = Date.now();
    const nextLords = {};

    Object.keys(playersMap || {}).forEach(function (uid) {
      const norm = PTE.State.normalizePlayerDoc(playersMap[uid], myUid);
      if (norm && norm.capitalId) {
        PTE.Engine.syncTutorialForSeason(gameState, norm);
        nextLords[uid] = norm;
      }
    });
    gameState.lords = nextLords;

    const me = myUid ? nextLords[myUid] : null;
    if (me) {
      const prevSyncMs = me.lastResourceSyncMs || nowMs;
      const settleRes = PTE.Engine.settlePlayerResourcesUpTo(gameState, myUid, nowMs);

      gameState.isSpectator = false;
      gameState.playerProfile = {
        uid: myUid,
        username: me.username || gameState.myUsername,
        setupCompleted: true,
        kingdomName: me.kingdomName,
        playerName: me.name,
        capitalId: me.capitalId,
        createdAt: me.createdAtMs
      };
      gameState.settings = PTE.State.normalizeSettings(me.settings);
      gameState.pendingCraft = me.pendingCraft || null;
      gameState.season.pendingTitleChoices = me.pendingTitleChoices || null;
      gameState.season.preselectedTitleBuffId = me.preselectedTitleBuffId || null;
      gameState.season.needsLoginTitleChoice = !!me.needsLoginTitleChoice;

      PTE.UI.closeSetupModal();

      if (!initialOfflineToastShown && gameState.worldLoaded) {
        initialOfflineToastShown = true;
        if (nowMs - prevSyncMs >= 60000 && settleRes.settledSec >= 60) {
          PTE.UI.showToast(
            '오프라인 경과 시간(' + Math.floor(settleRes.settledSec / 60) + '분)이 정산되었습니다.' +
            (settleRes.grantedCharges > 0 ? ' (08:00 충전권 +' + settleRes.grantedCharges + '회)' : '')
          );
        }
      }

      // 미접속 중 새 시즌 개막 시 다관왕 칭호 확정 팝업
      if (
        gameState.worldLoaded &&
        me.needsLoginTitleChoice &&
        me.pendingTitleChoices &&
        (gameState.season.isPreseason || gameState.season.status === 'active')
      ) {
        PTE.UI.openTitleSelectModal(gameState);
      } else if (
        gameState.worldLoaded &&
        me.tutorial &&
        !me.tutorial.introSeen &&
        onboardingAutoOpenedForUid !== me.uid
      ) {
        // 첫 본성 배정 직후 3장 요약 카드 자동 표시
        onboardingAutoOpenedForUid = me.uid;
        PTE.UI.openHelpModal(gameState, { tab: 'slides', slideIndex: 0, isFirstJoin: true });
      }
    } else if (myUid) {
      gameState.playerProfile.setupCompleted = false;
      gameState.pendingCraft = null;
      if (gameState.worldLoaded && !gameState.isSpectator) {
        PTE.UI.openSetupModal(gameState);
      }
    }

    if (gameState.worldLoaded) renderAll();
  }

  function onWorldSyncReady() {
    gameState.worldLoaded = true;
    PTE.UI.hideLoading();
    renderAll();

    const me = PTE.Engine.getMyLord(gameState);
    if (!me && !gameState.isSpectator) {
      PTE.UI.openSetupModal(gameState);
    } else if (me) {
      if (!gameState.season.isPreseason && gameState.season.status === 'offseason' && gameState.season.pendingSettlement) {
        lastShownSettlementSeason = gameState.season.pendingSettlement.seasonNumber;
        PTE.UI.openSeasonEndModal(gameState);
      } else if (me.needsLoginTitleChoice && me.pendingTitleChoices) {
        PTE.UI.openTitleSelectModal(gameState);
      } else if (me.tutorial && !me.tutorial.introSeen && onboardingAutoOpenedForUid !== me.uid) {
        onboardingAutoOpenedForUid = me.uid;
        PTE.UI.openHelpModal(gameState, { tab: 'slides', slideIndex: 0, isFirstJoin: true });
      }
    }
  }

  // ========================
  // 2. 개인 행동 저장 헬퍼 (행동 시에만 Firestore 기록)
  // ========================

  async function persistMyPlayer(optionalLogEntry) {
    if (resetSyncInProgress) {
      return { ok: false, code: 'SEASON_RESET_CONFLICT', msg: '새 시즌 초기화 동기화 중입니다.' };
    }
    const uid = gameState.myUid;
    const me = PTE.Engine.getMyLord(gameState);
    if (!uid || !me) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    me.pendingCraft = gameState.pendingCraft || null;
    me.settings = PTE.State.normalizeSettings(gameState.settings);
    PTE.Engine.syncTutorialForSeason(gameState, me);
    const saveRes = await PTE.Firebase.savePlayerState(uid, me, optionalLogEntry || null, getExpectedSeasonMeta());
    if (!saveRes.ok) {
      if (saveRes.code === 'CLIENT_OUTDATED') {
        forceReloadLatestVersion(saveRes.msg);
        return saveRes;
      }
      if (saveRes.code === 'SEASON_RESET_CONFLICT') {
        await resyncWorldAfterSeasonReset(true);
        return saveRes;
      }
      PTE.UI.showToast('저장 오류: ' + saveRes.msg, true);
    }
    return saveRes;
  }

  function settleMyNow() {
    if (gameState && gameState.myUid && gameState.lords[gameState.myUid]) {
      PTE.Engine.settlePlayerResourcesUpTo(gameState, gameState.myUid, Date.now());
    }
  }

  /**
   * 수비 편성 저장 성공 직후 로컬 gameState.castles[castleId].garrison을 즉시 동기화
   * (Firestore onSnapshot 도착 전 clearDefenseDraft → renderAll 시 옛날 값이 되살아나는 경합 버그 방지)
   */
  function syncLocalCastleGarrison(castleId, garrisonObj) {
    if (!gameState || !gameState.castles || !gameState.castles[castleId] || !garrisonObj) return;
    const rt = gameState.castles[castleId];
    const tgt = PTE.State.sanitizeGarrisonTriplet(garrisonObj.target);
    const cur = PTE.State.sanitizeGarrisonTriplet(garrisonObj.current);
    const exact = garrisonObj.currentExact
      ? {
          infantry: Math.max(0, Number(garrisonObj.currentExact.infantry) || 0),
          cavalry: Math.max(0, Number(garrisonObj.currentExact.cavalry) || 0),
          archer: Math.max(0, Number(garrisonObj.currentExact.archer) || 0)
        }
      : { infantry: cur.infantry, cavalry: cur.cavalry, archer: cur.archer };
    rt.garrison = {
      target: tgt,
      current: cur,
      currentExact: exact,
      lastRecoveredAtSec: typeof garrisonObj.lastRecoveredAtSec === 'number'
        ? garrisonObj.lastRecoveredAtSec
        : (gameState.season ? gameState.season.elapsedSeconds : 0)
    };
    const tgtSum = PTE.Engine.getTotalTroops(tgt);
    const curSum = PTE.Engine.getTotalTroops(cur);
    rt.garrisonReadiness = tgtSum > 0 ? Math.min(1, Math.max(0, curSum / tgtSum)) : 1.0;
  }

  // ========================
  // 3. 클릭 / 변경 / 입력 이벤트 처리
  // ========================

  async function handleActionClick(e) {
    // 0) 로그인/회원가입 모드 탭 전환
    const authModeBtn = e.target.closest('[data-auth-mode]');
    if (authModeBtn) {
      PTE.UI.setAuthMode(authModeBtn.getAttribute('data-auth-mode'));
      return;
    }

    // 0-1) 건국 모달 본성 위치 선택 버튼
    const pickCapBtn = e.target.closest('[data-pick-capital]');
    if (pickCapBtn && !pickCapBtn.disabled) {
      PTE.UI.selectSetupCapital(pickCapBtn.getAttribute('data-pick-capital'), gameState);
      return;
    }

    // 0-2) 중복 칭호 선택 카드 클릭
    const titleChoiceCard = e.target.closest('[data-select-title-buff]');
    if (titleChoiceCard) {
      PTE.UI.selectTitleChoiceCard(titleChoiceCard.getAttribute('data-select-title-buff'));
      return;
    }

    // 0-3) 방장 관리 패널 및 시즌 수동 초기화 확인 모달 액션
    const hostActBtn = e.target.closest('[data-host-action]');
    if (hostActBtn) {
      if (!gameState.isHost) return;
      const hAct = hostActBtn.getAttribute('data-host-action');

      // 모달 전환 UI 액션 (서버 통신 없음)
      if (hAct === 'open-reset-advance') {
        if (actionInFlight) return;
        PTE.UI.openHostResetConfirmModal(gameState, 'advance');
        return;
      }
      if (hAct === 'open-reset-clean') {
        if (actionInFlight) return;
        PTE.UI.openHostResetConfirmModal(gameState, 'clean');
        return;
      }
      if (hAct === 'close-reset-confirm') {
        if (PTE.UI.uiState.hostResetBusy) return;
        PTE.UI.closeHostResetConfirmModal();
        return;
      }
      if (hAct === 'next-reset-step') {
        if (!PTE.UI.uiState.hostResetAck) return;
        PTE.UI.uiState.hostResetStep = 2;
        PTE.UI.refreshHostResetConfirmModal(gameState);
        return;
      }
      if (hAct === 'prev-reset-step') {
        if (PTE.UI.uiState.hostResetBusy) return;
        PTE.UI.uiState.hostResetStep = 1;
        PTE.UI.refreshHostResetConfirmModal(gameState);
        return;
      }

      if (actionInFlight || resetSyncInProgress) return;
      actionInFlight = true;
      try {
        let hRes = null;
        if (hAct === 'set-preseason') {
          hRes = await PTE.Firebase.hostToggleSeasonMode(gameState.myUid, true);
        } else if (hAct === 'set-regular') {
          hRes = await PTE.Firebase.hostToggleSeasonMode(gameState.myUid, false);
        } else if (hAct === 'toggle-cheat') {
          hRes = await PTE.Firebase.hostToggleCheatPanel(gameState.myUid, !gameState.season.cheatPanelEnabled);
        } else if (hAct === 'execute-season-reset') {
          const resetMode = PTE.UI.uiState.hostResetMode || 'clean';
          const resetOpts = {
            switchToRegularMode: !!PTE.UI.uiState.hostResetSwitchRegular,
            resetToSeasonOne: !!PTE.UI.uiState.hostResetToSeasonOne
          };
          PTE.UI.uiState.hostResetBusy = true;
          PTE.UI.refreshHostResetConfirmModal(gameState);
          resetSyncInProgress = true;
          try {
            hRes = await PTE.Firebase.hostManualSeasonReset(gameState.myUid, resetMode, resetOpts);
            if (hRes && hRes.ok) {
              PTE.UI.closeHostResetConfirmModal();
              PTE.UI.closeHostAdminModal();
              await resyncWorldAfterSeasonReset(false, hRes.msg);
              hRes.msg = null;
            } else {
              resetSyncInProgress = false;
              PTE.UI.uiState.hostResetBusy = false;
              PTE.UI.refreshHostResetConfirmModal(gameState);
            }
          } catch (err) {
            resetSyncInProgress = false;
            PTE.UI.uiState.hostResetBusy = false;
            PTE.UI.refreshHostResetConfirmModal(gameState);
            throw err;
          }
        }
        if (hRes && hRes.msg) {
          PTE.UI.showToast(hRes.msg, !hRes.ok);
        }
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // 로그인 및 월드 로드 완료 전에는 메인 게임 클릭 무시
    if (!gameState || !gameState.worldLoaded) return;
    const isJoinedOrSpectator = gameState.isSpectator || (gameState.playerProfile && gameState.playerProfile.setupCompleted);
    if (!isJoinedOrSpectator) return;

    // 오프시즌 배너 · 도움말/요약 카드 · 가이드 바로가기 · 대장간 필터 모달 버튼
    const uiAction = e.target.closest('[data-ui-action]');
    if (uiAction) {
      const act = uiAction.getAttribute('data-ui-action');
      if (act === 'reopen-settlement') {
        PTE.UI.openSeasonEndModal(gameState);
      } else if (act === 'open-preselect-title') {
        PTE.UI.openTitleSelectModal(gameState);
      } else if (act === 'open-help-modal') {
        PTE.UI.openHelpModal(gameState, { tab: 'slides', slideIndex: 0, isFirstJoin: false });
      } else if (act === 'help-tab') {
        PTE.UI.uiState.helpModalTab = uiAction.getAttribute('data-help-tab') || 'slides';
        PTE.UI.refreshHelpModal(gameState);
      } else if (act === 'help-slide-prev') {
        PTE.UI.uiState.helpSlideIndex = Math.max(0, (PTE.UI.uiState.helpSlideIndex || 0) - 1);
        PTE.UI.refreshHelpModal(gameState);
      } else if (act === 'help-slide-next') {
        const maxIdx = Math.max(0, (PTE.Config.ONBOARDING_SLIDES || []).length - 1);
        PTE.UI.uiState.helpSlideIndex = Math.min(maxIdx, (PTE.UI.uiState.helpSlideIndex || 0) + 1);
        PTE.UI.refreshHelpModal(gameState);
      } else if (act === 'help-slide-goto') {
        PTE.UI.uiState.helpSlideIndex = Number(uiAction.getAttribute('data-slide-idx')) || 0;
        PTE.UI.refreshHelpModal(gameState);
      } else if (act === 'help-finish-intro') {
        await finalizeHelpModalClose();
      } else if (act === 'guide-jump') {
        PTE.UI.jumpToGuideMission(gameState, uiAction.getAttribute('data-guide-step'));
      } else if (act === 'open-salvage-filter') {
        if (!gameState.isSpectator) PTE.UI.openSalvageFilterModal(gameState);
      }
      return;
    }

    // 1) 탭 이동 버튼
    const navTab = e.target.closest('.nav-tab');
    if (navTab) {
      PTE.UI.switchTab(navTab.getAttribute('data-tab'), gameState);
      return;
    }

    const navJump = e.target.closest('[data-nav-jump]');
    if (navJump) {
      if (navJump.getAttribute('data-close-sheet') === 'true') {
        PTE.UI.closeInfoSheet();
      }
      PTE.UI.switchTab(navJump.getAttribute('data-nav-jump'), gameState);
      return;
    }

    // 2) 대륙 지도 성 클릭
    const castleNode = e.target.closest('.castle-node');
    if (castleNode) {
      const cId = castleNode.getAttribute('data-castle-id');
      PTE.UI.uiState.selectedCastleId = cId;
      renderAll();
      if (PTE.UI.isMobileViewport()) {
        PTE.UI.openCastleInfoSheet(gameState, cId);
      }
      return;
    }

    // 3) 대장간 서브탭 / 광물 / 병종 / 슬롯 / 재련 대상 / 연구 카테고리 선택
    const fSubBtn = e.target.closest('[data-forge-subtab]');
    if (fSubBtn) {
      PTE.UI.uiState.forgeSubTab = fSubBtn.getAttribute('data-forge-subtab') || 'craft';
      renderAll();
      return;
    }

    const refPickBtn = e.target.closest('[data-refine-pick]');
    if (refPickBtn) {
      PTE.UI.uiState.refineTarget = {
        source: refPickBtn.getAttribute('data-source') || 'equipped',
        unitId: refPickBtn.getAttribute('data-unit') || 'infantry',
        slotId: refPickBtn.getAttribute('data-slot') || 'weapon',
        itemId: refPickBtn.getAttribute('data-item-id') || null
      };
      renderAll();
      return;
    }

    const mBtn = e.target.closest('[data-forge-mineral]');
    if (mBtn) {
      PTE.UI.uiState.forgeMineral = mBtn.getAttribute('data-forge-mineral');
      renderAll();
      return;
    }

    const uBtn = e.target.closest('[data-forge-unit]');
    if (uBtn) {
      PTE.UI.uiState.forgeUnit = uBtn.getAttribute('data-forge-unit');
      renderAll();
      return;
    }

    if (!e.target.closest('[data-action="open-equip-info"]')) {
      const slotCard = e.target.closest('[data-forge-slot]');
      if (slotCard) {
        PTE.UI.uiState.forgeSlot = slotCard.getAttribute('data-forge-slot');
        renderAll();
        return;
      }
    }

    const rCatBtn = e.target.closest('[data-research-cat]');
    if (rCatBtn) {
      PTE.UI.uiState.researchCategory = rCatBtn.getAttribute('data-research-cat');
      renderAll();
      return;
    }

    // 4) 훈련소 편성 프리셋
    const presetBtn = e.target.closest('[data-preset]');
    if (presetBtn) {
      if (gameState.isSpectator || actionInFlight || resetSyncInProgress) return;
      const parts = presetBtn.getAttribute('data-preset').split(',').map(Number);
      PTE.UI.uiState.draftRatio = null;
      settleMyNow();
      const res = PTE.Engine.setFormationRatio(gameState, gameState.myUid, {
        infantry: parts[0],
        cavalry: parts[1],
        archer: parts[2]
      });
      PTE.UI.showToast(res.msg, !res.ok);
      renderAll();
      if (res.ok) await persistMyPlayer();
      return;
    }

    // 5) 방장 전용 치트 버튼
    const cheatBtn = e.target.closest('[data-cheat]');
    if (cheatBtn) {
      if (!gameState.isHost || !gameState.season.cheatPanelEnabled || actionInFlight || resetSyncInProgress) return;
      const type = cheatBtn.getAttribute('data-cheat');
      actionInFlight = true;
      try {
        let res = null;
        if (type === 'gold_10k') {
          settleMyNow();
          res = PTE.Engine.cheatAddGold(gameState, 10000);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'gold_100k') {
          settleMyNow();
          res = PTE.Engine.cheatAddGold(gameState, 100000);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'ores_500') {
          settleMyNow();
          res = PTE.Engine.cheatAddOres(gameState, 500);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'ores_5000') {
          settleMyNow();
          res = PTE.Engine.cheatAddOres(gameState, 5000);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'charges') {
          settleMyNow();
          res = PTE.Engine.cheatRestoreCharges(gameState);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'test_score') {
          settleMyNow();
          res = PTE.Engine.cheatAddTestScore(gameState, 5000);
          if (res.ok) await persistMyPlayer();
        } else if (type === 'clear_shields') {
          res = await PTE.Firebase.hostClearAllShields(gameState.myUid);
        } else if (type === 'force_settle') {
          if (!global.confirm('현재 시즌을 즉시 정산하고 오프시즌 정산 팝업을 테스트할까요?')) return;
          res = await PTE.Firebase.settleSeasonTransaction(true);
        } else if (type === 'force_launch') {
          if (!global.confirm('다음 시즌을 즉시 개막할까요? (모든 영주 자원/장비/중립 성이 초기화되고 칭호가 계승됩니다)')) return;
          res = await PTE.Firebase.launchNextSeasonTransaction(true);
        }
        if (res && res.msg) {
          PTE.UI.showToast(res.msg, !res.ok);
        }
        renderAll();
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // 6) 일반 게임 액션 버튼
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.getAttribute('data-action');
    if (actionEl.getAttribute('data-close-sheet') === 'true') {
      PTE.UI.closeInfoSheet();
    }

    // UI 전용 액션 (서버 쓰기 없음)
    if (action === 'map-zoom-in') {
      PTE.UI.adjustMapZoom(0.25);
      renderAll();
      return;
    } else if (action === 'map-zoom-out') {
      PTE.UI.adjustMapZoom(-0.25);
      renderAll();
      return;
    } else if (action === 'map-zoom-reset') {
      PTE.UI.resetMapZoom();
      renderAll();
      return;
    } else if (action === 'open-equip-info') {
      PTE.UI.openEquipSlotInfoSheet(gameState, actionEl.getAttribute('data-unit-id'), actionEl.getAttribute('data-slot-id'));
      return;
    } else if (action === 'open-research-info') {
      PTE.UI.openResearchInfoSheet(gameState, actionEl.getAttribute('data-research-id'));
      return;
    } else if (action === 'open-bulk-salvage') {
      PTE.UI.openSalvageConfirmModal(gameState, actionEl.getAttribute('data-salvage-mode') || 'non_protected');
      return;
    } else if (action === 'open-ore-sale') {
      if (!gameState.isSpectator) PTE.UI.openOreSaleModal(gameState);
      return;
    } else if (action === 'open-forge-subtab') {
      PTE.UI.uiState.forgeSubTab = actionEl.getAttribute('data-subtab') || 'craft';
      PTE.UI.switchTab('forge', gameState);
      return;
    } else if (action === 'open-defense-castle') {
      const castleId = actionEl.getAttribute('data-castle-id');
      PTE.UI.uiState.focusedDefenseCastleId = castleId;
      PTE.UI.switchTab('defense', gameState);
      const card = document.getElementById('defense-card-' + castleId);
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    } else if (action === 'defense-preset') {
      const castleId = actionEl.getAttribute('data-castle-id');
      const mode = actionEl.getAttribute('data-preset-mode');
      const res = PTE.UI.applyDefensePreset(gameState, castleId, mode);
      PTE.UI.renderDefenseTab(gameState, true);
      if (res && res.msg) PTE.UI.showToast(res.msg, !!res.warn);
      return;
    } else if (action === 'defense-toggle-main') {
      const castleId = actionEl.getAttribute('data-castle-id');
      const res = PTE.UI.toggleDefenseMainCastle(gameState, castleId);
      PTE.UI.renderDefenseTab(gameState, true);
      if (res && res.msg) PTE.UI.showToast(res.msg);
      return;
    } else if (action === 'defense-toggle-zero') {
      const castleId = actionEl.getAttribute('data-castle-id');
      const res = PTE.UI.toggleDefenseZeroCastle(gameState, castleId);
      PTE.UI.renderDefenseTab(gameState, true);
      if (res && res.msg) PTE.UI.showToast(res.msg);
      return;
    } else if (action === 'defense-set-main-ratio') {
      const pct = Number(actionEl.getAttribute('data-ratio-pct')) || 60;
      PTE.UI.setDefenseMainRatioPct(pct);
      PTE.UI.renderDefenseTab(gameState, true);
      return;
    } else if (action === 'defense-auto-distribute') {
      const res = PTE.UI.applyDefenseStrategicDistribute(gameState);
      PTE.UI.renderDefenseTab(gameState, true);
      if (res && res.msg) PTE.UI.showToast(res.msg, !res.ok);
      return;
    }

    // 여기서부터는 Firestore에 기록되는 실제 게임 행동
    if (gameState.isSpectator) {
      PTE.UI.showToast('관전 모드에서는 게임 행동을 수행할 수 없습니다.', true);
      return;
    }
    if (actionInFlight || resetSyncInProgress) return;

    // A) 공성전 (Firestore runTransaction — 상대 최신 스펙 + 경과 수비 병력 + 투석기/성벽보강재 반영)
    if (action === 'attack-castle') {
      const castleId = actionEl.getAttribute('data-castle-id');
      const useCatapult = !!PTE.UI.uiState.useCatapultNextAttack;
      actionInFlight = true;
      PTE.UI.showToast(useCatapult ? '💣⚔️ 투석기 배치 · 공성전 출정 중...' : '⚔️ 공성전 출정 중...');
      try {
        const res = await PTE.Firebase.attackCastleTransaction(gameState.myUid, castleId, getExpectedSeasonMeta(), {
          useCatapult: useCatapult
        });
        if (!res.ok) {
          if (res.code === 'CLIENT_OUTDATED') {
            forceReloadLatestVersion(res.msg);
            return;
          }
          if (res.code === 'SEASON_RESET_CONFLICT') {
            await resyncWorldAfterSeasonReset(true);
            return;
          }
          PTE.UI.showToast(res.msg || '공성전을 진행할 수 없습니다.', true);
          return;
        }
        PTE.UI.uiState.useCatapultNextAttack = false;
        if (res.report) {
          presentBattleOutcome(res.report);
        }
        renderAll();
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // A-2) 성벽 보강재 설치 (Firestore runTransaction — world/map + players/{uid})
    if (action === 'install-wall-reinforce') {
      const castleId = actionEl.getAttribute('data-castle-id');
      actionInFlight = true;
      try {
        const res = await PTE.Firebase.installWallReinforcementTransaction(gameState.myUid, castleId, getExpectedSeasonMeta());
        if (!res.ok) {
          if (res.code === 'CLIENT_OUTDATED') {
            forceReloadLatestVersion(res.msg);
            return;
          }
          if (res.code === 'SEASON_RESET_CONFLICT') {
            await resyncWorldAfterSeasonReset(true);
            return;
          }
        }
        if (res.msg) PTE.UI.showToast(res.msg, !res.ok);
        renderAll();
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // B-1) 수비 편성 개별 저장 (Firestore runTransaction — world/map + players/{uid})
    if (action === 'save-defense') {
      const castleId = actionEl.getAttribute('data-castle-id');
      const draft = PTE.UI.getDefenseDraft(gameState, castleId);
      actionInFlight = true;
      try {
        const res = await PTE.Firebase.saveCastleGarrisonTransaction(gameState.myUid, castleId, draft, getExpectedSeasonMeta());
        if (res.ok) {
          if (res.garrison) syncLocalCastleGarrison(castleId, res.garrison);
          PTE.UI.clearDefenseDraft(castleId);
        } else if (res.code === 'SEASON_RESET_CONFLICT') {
          await resyncWorldAfterSeasonReset(true);
          return;
        }
        if (res.msg) PTE.UI.showToast(res.msg, !res.ok);
        renderAll();
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // B-2) 수비 편성 전체 영토 일괄 저장 (단일 원자적 runTransaction — 순서 제약 및 경합 원천 해소)
    if (action === 'save-all-defense') {
      const targetMap = PTE.UI.collectAllDefenseDrafts(gameState);
      actionInFlight = true;
      try {
        const res = await PTE.Firebase.saveAllCastleGarrisonsTransaction(gameState.myUid, targetMap, getExpectedSeasonMeta());
        if (res.ok) {
          if (res.garrisons) {
            Object.keys(res.garrisons).forEach(function (cId) {
              syncLocalCastleGarrison(cId, res.garrisons[cId]);
              PTE.UI.clearDefenseDraft(cId);
            });
          } else {
            PTE.UI.clearAllDefenseDrafts(true);
          }
        } else if (res.code === 'SEASON_RESET_CONFLICT') {
          await resyncWorldAfterSeasonReset(true);
          return;
        }
        if (res.msg) PTE.UI.showToast(res.msg, !res.ok);
        renderAll();
      } finally {
        actionInFlight = false;
      }
      return;
    }

    // C) 개인 성장/제작/광산/판매 액션 (타임스탬프 정산 후 players/{uid} 기록)
    actionInFlight = true;
    try {
      settleMyNow();
      const myUid = gameState.myUid;
      let res = null;
      let logEntry = null;

      if (action === 'upgrade-barracks') {
        res = PTE.Engine.upgradeBarracks(gameState, myUid);
      } else if (action === 'recharge-troops') {
        res = PTE.Engine.rechargeTroops(gameState, myUid);
      } else if (action === 'challenge-mine') {
        res = PTE.Engine.challengeMine(gameState, myUid);
        if (res.ok) {
          logEntry = res.logEntry || null;
          if (res.report) presentBattleOutcome(res.report);
        }
      } else if (action === 'upgrade-forge') {
        res = PTE.Engine.upgradeForge(gameState, myUid, actionEl.getAttribute('data-mineral'));
      } else if (action === 'promote-forge') {
        const mId = actionEl.getAttribute('data-mineral');
        res = PTE.Engine.promoteForge(gameState, myUid, mId);
        if (res.ok) {
          const nextM = PTE.Config.MINERALS[mId].nextMineral;
          if (nextM) PTE.UI.uiState.forgeMineral = nextM;
        }
      } else if (action === 'craft-equip') {
        res = PTE.Engine.craftEquipment(
          gameState,
          myUid,
          PTE.UI.uiState.forgeMineral,
          PTE.UI.uiState.forgeUnit,
          PTE.UI.uiState.forgeSlot
        );
        if (res.ok) {
          PTE.UI.markSingleCraftFeedback(res);
          const mwNote = !res.autoSalvaged && res.item.level > 100 ? ' ✨ Lv.101 명품 탄생!' : '';
          PTE.UI.showToast(res.msg + mwNote);
          res.msg = null;
        }
      } else if (action === 'craft-equip-10') {
        res = PTE.Engine.craftEquipmentBatch(
          gameState,
          myUid,
          PTE.UI.uiState.forgeMineral,
          PTE.UI.uiState.forgeUnit,
          PTE.UI.uiState.forgeSlot,
          10
        );
        if (res.ok && res.batchReport) {
          renderAll();
          PTE.UI.openCraftBatchModal(gameState, res.batchReport);
          PTE.UI.showToast(res.msg);
          await persistMyPlayer();
          return;
        }
      } else if (action === 'equip-pending') {
        res = PTE.Engine.equipPendingCraft(gameState);
        if (res.ok) PTE.UI.uiState.lastAutoSalvageNotice = null;
      } else if (action === 'store-pending') {
        res = PTE.Engine.storePendingCraftToInventory(gameState);
        if (res.ok) PTE.UI.uiState.lastAutoSalvageNotice = null;
      } else if (action === 'salvage-pending') {
        res = PTE.Engine.salvagePendingCraft(gameState);
        if (res.ok) PTE.UI.uiState.lastAutoSalvageNotice = null;
      } else if (action === 'claim-guide-mission') {
        res = PTE.Engine.claimGuideMissionReward(gameState, myUid, Number(actionEl.getAttribute('data-guide-step')));
      } else if (action === 'hide-guide-banner') {
        res = PTE.Engine.setGuideBannerHidden(gameState, myUid, true);
        if (res.ok) res.msg = '시즌 개막 퀘스트 배너를 숨겼습니다. 상단 [?] 버튼에서 언제든 다시 열 수 있습니다.';
      } else if (action === 'show-guide-banner') {
        res = PTE.Engine.setGuideBannerHidden(gameState, myUid, false);
        if (res.ok) res.msg = '📌 상단 시즌 개막 퀘스트 배너를 다시 표시했습니다.';
      } else if (action === 'equip-inv-item') {
        res = PTE.Engine.equipInventoryItem(gameState, actionEl.getAttribute('data-item-id'));
      } else if (action === 'salvage-inv-item') {
        res = PTE.Engine.salvageInventoryItem(gameState, actionEl.getAttribute('data-item-id'));
      } else if (action === 'toggle-inv-lock') {
        res = PTE.Engine.toggleInventoryItemLock(gameState, actionEl.getAttribute('data-item-id'));
      } else if (action === 'sell-ore') {
        const mId = actionEl.getAttribute('data-mineral');
        const frac = parseFloat(actionEl.getAttribute('data-fraction')) || 1;
        res = PTE.Engine.sellLowerTierOre(gameState, myUid, mId, frac);
      } else if (action === 'sell-all-ores') {
        res = PTE.Engine.sellAllLowerTierOres(gameState, myUid);
      } else if (action === 'clean-inventory') {
        res = PTE.Engine.cleanInventoryInferior(gameState);
      } else if (action === 'upgrade-research') {
        res = PTE.Engine.upgradeResearch(gameState, myUid, actionEl.getAttribute('data-research'));
      } else if (action === 'refine-ore') {
        const targetId = actionEl.getAttribute('data-material') || actionEl.getAttribute('data-mineral');
        const cnt = parseInt(actionEl.getAttribute('data-count'), 10) || 1;
        res = PTE.Engine.refineLowerOreToMaterial(gameState, myUid, targetId, cnt);
      } else if (action === 'start-expedition') {
        const zId = actionEl.getAttribute('data-zone-id');
        res = PTE.Engine.startExpedition(
          gameState,
          myUid,
          zId,
          PTE.UI.uiState.expeditionSupplyMineral,
          PTE.UI.uiState.expeditionSupplyTier,
          Date.now()
        );
      } else if (action === 'claim-expedition') {
        res = PTE.Engine.claimExpedition(gameState, myUid, Date.now());
      } else if (action === 'craft-relic') {
        res = PTE.Engine.craftRelic(gameState, myUid, actionEl.getAttribute('data-relic-id'));
      } else if (action === 'toggle-equip-relic') {
        res = PTE.Engine.toggleEquipRelic(gameState, myUid, actionEl.getAttribute('data-relic-id'));
      } else if (action === 'refine-subopt') {
        const src = actionEl.getAttribute('data-source') || 'equipped';
        const subIdx = parseInt(actionEl.getAttribute('data-sub-idx'), 10) || 0;
        res = PTE.Engine.refineEquipmentSubOption(
          gameState,
          myUid,
          src,
          {
            unitId: actionEl.getAttribute('data-unit'),
            slotId: actionEl.getAttribute('data-slot'),
            itemId: actionEl.getAttribute('data-item-id')
          },
          subIdx
        );
      } else if (action === 'start-siege-craft') {
        const sType = actionEl.getAttribute('data-siege-type');
        res = PTE.Engine.startSiegeWorkshopCraft(
          gameState,
          myUid,
          sType,
          PTE.UI.uiState.siegeCraftMineral,
          Date.now()
        );
      } else if (action === 'claim-siege-craft') {
        const sType = actionEl.getAttribute('data-siege-type');
        res = PTE.Engine.claimSiegeWorkshopCraft(gameState, myUid, sType, Date.now());
      }

      if (res && res.msg) {
        PTE.UI.showToast(res.msg, !res.ok);
      }
      renderAll();
      if (res && res.ok) {
        await persistMyPlayer(logEntry);
      }
    } finally {
      actionInFlight = false;
    }
  }

  async function handleChangeEvents(e) {
    if (!gameState || !gameState.worldLoaded) return;

    const hostResetOpt = e.target.closest('[data-host-reset-opt]');
    if (hostResetOpt && gameState.isHost) {
      const opt = hostResetOpt.getAttribute('data-host-reset-opt');
      if (opt === 'ack') {
        PTE.UI.uiState.hostResetAck = !!hostResetOpt.checked;
      } else if (opt === 'switch-regular') {
        PTE.UI.uiState.hostResetSwitchRegular = !!hostResetOpt.checked;
      } else if (opt === 'reset-season-1') {
        PTE.UI.uiState.hostResetToSeasonOne = !!hostResetOpt.checked;
      }
      PTE.UI.refreshHostResetConfirmModal(gameState);
      return;
    }

    if (resetSyncInProgress) return;

    const animToggle = e.target.closest('[data-toggle-anim]');
    if (animToggle) {
      const res = PTE.Engine.setBattleAnimEnabled(gameState, animToggle.checked);
      PTE.UI.showToast(res.msg);
      renderAll();
      if (!gameState.isSpectator && PTE.Engine.getMyLord(gameState)) {
        await persistMyPlayer();
      }
      return;
    }

    if (gameState.isSpectator || !PTE.Engine.getMyLord(gameState)) return;

    const autoSalvageToggle = e.target.closest('[data-toggle-auto-salvage]');
    if (autoSalvageToggle) {
      const res = PTE.Engine.setAutoSalvageEnabled(gameState, autoSalvageToggle.checked);
      PTE.UI.showToast(res.msg);
      renderAll();
      await persistMyPlayer();
      return;
    }

    const protectTwoToggle = e.target.closest('[data-toggle-protect-two]');
    if (protectTwoToggle) {
      PTE.Engine.setProtectTwoSubOptions(gameState, protectTwoToggle.checked);
      renderAll();
      await persistMyPlayer();
      return;
    }

    const protectSubToggle = e.target.closest('[data-toggle-protect-sub]');
    if (protectSubToggle) {
      const subKey = protectSubToggle.getAttribute('data-toggle-protect-sub');
      PTE.Engine.toggleProtectedSubOption(gameState, subKey);
      renderAll();
      await persistMyPlayer();
      return;
    }

    const catToggle = e.target.closest('[data-toggle-catapult]');
    if (catToggle) {
      PTE.UI.uiState.useCatapultNextAttack = !!catToggle.checked;
      renderAll();
      return;
    }

    const expMinSel = e.target.closest('[data-exp-supply-mineral]');
    if (expMinSel) {
      PTE.UI.uiState.expeditionSupplyMineral = expMinSel.value || null;
      renderAll();
      return;
    }

    const expTierSel = e.target.closest('[data-exp-supply-tier]');
    if (expTierSel) {
      PTE.UI.uiState.expeditionSupplyTier = parseInt(expTierSel.value, 10) || 0;
      renderAll();
      return;
    }

    const siegeMinSel = e.target.closest('[data-siege-craft-mineral]');
    if (siegeMinSel) {
      PTE.UI.uiState.siegeCraftMineral = siegeMinSel.value || null;
      renderAll();
      return;
    }

    const slider = e.target.closest('[data-ratio-slider]');
    if (!slider) return;
    const me = PTE.Engine.getMyLord(gameState);
    if (!me) return;
    const changedUnit = slider.getAttribute('data-ratio-slider');
    const val = Math.max(0, Math.min(100, parseInt(slider.value, 10) || 0));

    const current = Object.assign({}, me.formationRatio);
    const others = PTE.Config.UNIT_ORDER.filter(function (u) { return u !== changedUnit; });
    const remain = 100 - val;
    const otherSum = current[others[0]] + current[others[1]];

    const nextRatio = {};
    nextRatio[changedUnit] = val;
    if (otherSum <= 0) {
      nextRatio[others[0]] = Math.floor(remain / 2);
      nextRatio[others[1]] = remain - nextRatio[others[0]];
    } else {
      nextRatio[others[0]] = Math.round((current[others[0]] / otherSum) * remain);
      nextRatio[others[1]] = Math.max(0, remain - nextRatio[others[0]]);
    }

    settleMyNow();
    PTE.Engine.setFormationRatio(gameState, gameState.myUid, nextRatio);
    renderAll();
    await persistMyPlayer();
  }

  function handleInputEvents(e) {
    if (!gameState || gameState.isSpectator) return;
    const defSlider = e.target.closest('[data-defense-slider]');
    const defNum = e.target.closest('[data-defense-number]');
    const targetInp = defSlider || defNum;
    if (!targetInp) return;

    const castleId = targetInp.getAttribute('data-castle-id');
    const unitId = targetInp.getAttribute(defSlider ? 'data-defense-slider' : 'data-defense-number');
    const rawStr = String(targetInp.value == null ? '' : targetInp.value).trim();

    // 숫자 입력칸에서 지우는 도중(빈 칸)에는 "0"을 강제 덮어쓰지 않고 내부 초안만 0으로 반영
    if (defNum && rawStr === '') {
      PTE.UI.updateDefenseDraftUnit(gameState, castleId, unitId, 0);
      PTE.UI.patchDefenseLiveMetrics(gameState);
      return;
    }

    const result = PTE.UI.updateDefenseDraftUnit(gameState, castleId, unitId, rawStr);
    if (defSlider) {
      if (String(targetInp.value) !== String(result.clamped)) {
        targetInp.value = String(result.clamped);
      }
    } else if (result.wasBlocked) {
      targetInp.value = String(result.clamped);
    }
    PTE.UI.patchDefenseLiveMetrics(gameState, result.wasBlocked ? castleId : null, result.blockReason || null);
  }

  function handleFocusOutEvents(e) {
    if (!gameState || gameState.isSpectator) return;
    const defNum = e.target.closest('[data-defense-number]');
    if (!defNum) return;
    const castleId = defNum.getAttribute('data-castle-id');
    const unitId = defNum.getAttribute('data-defense-number');
    const result = PTE.UI.updateDefenseDraftUnit(gameState, castleId, unitId, defNum.value);
    defNum.value = String(result.clamped);
    PTE.UI.patchDefenseLiveMetrics(gameState);
  }

  // ========================
  // 4. 정적 UI 컨트롤 바인딩
  // ========================

  function bindStaticControls() {
    if (controlsBound) return;
    controlsBound = true;

    document.addEventListener('click', handleActionClick);
    document.addEventListener('change', handleChangeEvents);
    document.addEventListener('input', handleInputEvents);
    document.addEventListener('focusout', handleFocusOutEvents);

    // 로그인 / 회원가입 폼 제출
    const authForm = document.getElementById('auth-form');
    if (authForm) {
      authForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const uVal = document.getElementById('auth-username').value;
        const pVal = document.getElementById('auth-password').value;
        const pConfirmVal = document.getElementById('auth-password-confirm').value;
        const mode = PTE.UI.uiState.authMode;

        if (mode === 'signup' && pVal !== pConfirmVal) {
          PTE.UI.showAuthError('비밀번호 확인이 일치하지 않습니다.');
          return;
        }

        PTE.UI.setAuthSubmitting(true);
        try {
          const res = mode === 'signup'
            ? await PTE.Firebase.signUp(uVal, pVal)
            : await PTE.Firebase.signIn(uVal, pVal);
          if (!res.ok) {
            PTE.UI.showAuthError(res.msg);
            return;
          }
          PTE.UI.closeAuthModal();
          PTE.UI.showToast(mode === 'signup' ? '계정 생성 완료! 대륙에 입장합니다.' : '환영합니다, @' + res.username + '님!');
        } finally {
          PTE.UI.setAuthSubmitting(false);
        }
      });
    }

    // 로그아웃 버튼
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function () {
        if (!global.confirm('현재 계정에서 로그아웃할까요?')) return;
        await PTE.Firebase.signOut();
        PTE.UI.showToast('로그아웃되었습니다.');
      });
    }

    // 건국 (빈 본성 차지) 폼 제출 — Firestore Transaction
    const setupForm = document.getElementById('setup-form');
    if (setupForm) {
      setupForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        if (!gameState || !gameState.myUid || actionInFlight) return;
        const kVal = document.getElementById('input-kingdom-name').value;
        const pVal = document.getElementById('input-player-name').value;
        const chosenCap = PTE.UI.uiState.selectedSetupCapitalId || 'auto';

        actionInFlight = true;
        PTE.UI.setSetupSubmitting(true);
        try {
          const res = await PTE.Firebase.claimCapitalTransaction(
            gameState.myUid,
            gameState.myUsername,
            kVal,
            pVal,
            chosenCap
          );
          if (!res.ok) {
            PTE.UI.showSetupError(res.msg);
            PTE.UI.refreshSetupModal(gameState);
            return;
          }
          PTE.UI.closeSetupModal();
          PTE.UI.showToast(res.msg);
        } finally {
          actionInFlight = false;
          PTE.UI.setSetupSubmitting(false);
        }
      });
    }

    // 정원 마감 시 관전 모드 입장
    const enterSpecBtn = document.getElementById('btn-enter-spectator');
    if (enterSpecBtn) {
      enterSpecBtn.addEventListener('click', function () {
        gameState.isSpectator = true;
        PTE.UI.closeSetupModal();
        PTE.UI.switchTab('map', gameState);
        PTE.UI.showToast('👁️ 관전 모드로 대륙에 입장했습니다.');
      });
    }

    // 방장 관리 모달 열기/닫기
    const openHostBtn = document.getElementById('btn-open-host-admin');
    const closeHostBtn = document.getElementById('btn-close-host-admin');
    const confirmHostBtn = document.getElementById('btn-confirm-host-admin');
    const hostBackdrop = document.getElementById('host-admin-modal');
    if (openHostBtn) openHostBtn.addEventListener('click', function () { PTE.UI.openHostAdminModal(gameState); });
    if (closeHostBtn) closeHostBtn.addEventListener('click', PTE.UI.closeHostAdminModal);
    if (confirmHostBtn) confirmHostBtn.addEventListener('click', PTE.UI.closeHostAdminModal);
    if (hostBackdrop) {
      hostBackdrop.addEventListener('click', function (ev) {
        if (ev.target === hostBackdrop) PTE.UI.closeHostAdminModal();
      });
    }

    // 방장 전용 시즌 수동 초기화 이중 확인 모달 닫기
    const closeHostResetBtn = document.getElementById('btn-close-host-reset-confirm');
    const hostResetBackdrop = document.getElementById('host-reset-confirm-modal');
    if (closeHostResetBtn) {
      closeHostResetBtn.addEventListener('click', function () {
        if (!PTE.UI.uiState.hostResetBusy) PTE.UI.closeHostResetConfirmModal();
      });
    }
    if (hostResetBackdrop) {
      hostResetBackdrop.addEventListener('click', function (ev) {
        if (ev.target === hostResetBackdrop && !PTE.UI.uiState.hostResetBusy) {
          PTE.UI.closeHostResetConfirmModal();
        }
      });
    }

    // 터치 친화 상세 정보 하단 시트 모달 닫기
    const closeInfoSheetBtn = document.getElementById('btn-close-info-sheet');
    const confirmInfoSheetBtn = document.getElementById('btn-confirm-info-sheet');
    const infoSheetBackdrop = document.getElementById('info-sheet-modal');
    if (closeInfoSheetBtn) closeInfoSheetBtn.addEventListener('click', PTE.UI.closeInfoSheet);
    if (confirmInfoSheetBtn) confirmInfoSheetBtn.addEventListener('click', PTE.UI.closeInfoSheet);
    if (infoSheetBackdrop) {
      infoSheetBackdrop.addEventListener('click', function (ev) {
        if (ev.target === infoSheetBackdrop) PTE.UI.closeInfoSheet();
      });
    }

    // 초반 10초 요약 카드 & 가이드 미션 도움말 모달 닫기
    const closeHelpBtn = document.getElementById('btn-close-help-modal');
    const helpBackdrop = document.getElementById('help-onboarding-modal');
    if (closeHelpBtn) {
      closeHelpBtn.addEventListener('click', function () { finalizeHelpModalClose(); });
    }
    if (helpBackdrop) {
      helpBackdrop.addEventListener('click', function (ev) {
        if (ev.target === helpBackdrop) finalizeHelpModalClose();
      });
    }

    // 대장간 자동정리 보호 필터 설정 모달 닫기
    const closeSalvageFilterBtn = document.getElementById('btn-close-salvage-filter');
    const confirmSalvageFilterBtn = document.getElementById('btn-confirm-salvage-filter');
    const salvageFilterBackdrop = document.getElementById('salvage-filter-modal');
    if (closeSalvageFilterBtn) closeSalvageFilterBtn.addEventListener('click', PTE.UI.closeSalvageFilterModal);
    if (confirmSalvageFilterBtn) {
      confirmSalvageFilterBtn.addEventListener('click', function () {
        PTE.UI.closeSalvageFilterModal();
        PTE.UI.showToast('✓ 자동정리 보호 필터 설정이 저장되었습니다.');
      });
    }
    if (salvageFilterBackdrop) {
      salvageFilterBackdrop.addEventListener('click', function (ev) {
        if (ev.target === salvageFilterBackdrop) PTE.UI.closeSalvageFilterModal();
      });
    }

    // 인벤토리 일괄 분해 확인 모달 버튼
    const closeSalvageConfirmBtn = document.getElementById('btn-close-salvage-confirm');
    const cancelSalvageConfirmBtn = document.getElementById('btn-cancel-salvage-confirm');
    const execSalvageConfirmBtn = document.getElementById('btn-execute-salvage-confirm');
    const salvageBackdrop = document.getElementById('salvage-confirm-modal');
    if (closeSalvageConfirmBtn) closeSalvageConfirmBtn.addEventListener('click', PTE.UI.closeSalvageConfirmModal);
    if (cancelSalvageConfirmBtn) cancelSalvageConfirmBtn.addEventListener('click', PTE.UI.closeSalvageConfirmModal);
    if (salvageBackdrop) {
      salvageBackdrop.addEventListener('click', function (ev) {
        if (ev.target === salvageBackdrop) PTE.UI.closeSalvageConfirmModal();
      });
    }
    if (execSalvageConfirmBtn) {
      execSalvageConfirmBtn.addEventListener('click', async function () {
        if (actionInFlight || resetSyncInProgress) return;
        actionInFlight = true;
        try {
          settleMyNow();
          const mode = PTE.UI.uiState.pendingSalvageMode || 'non_protected';
          const res = PTE.Engine.executeBulkSalvage(gameState, mode);
          PTE.UI.closeSalvageConfirmModal();
          if (res && res.msg) PTE.UI.showToast(res.msg, !res.ok);
          renderAll();
          if (res && res.ok) await persistMyPlayer();
        } finally {
          actionInFlight = false;
        }
      });
    }

    // 하위 광물 판매 모달 닫기
    const closeOreSaleBtn = document.getElementById('btn-close-ore-sale');
    const confirmOreSaleBtn = document.getElementById('btn-confirm-ore-sale');
    const oreSaleBackdrop = document.getElementById('ore-sale-modal');
    if (closeOreSaleBtn) closeOreSaleBtn.addEventListener('click', PTE.UI.closeOreSaleModal);
    if (confirmOreSaleBtn) confirmOreSaleBtn.addEventListener('click', PTE.UI.closeOreSaleModal);
    if (oreSaleBackdrop) {
      oreSaleBackdrop.addEventListener('click', function (ev) {
        if (ev.target === oreSaleBackdrop) PTE.UI.closeOreSaleModal();
      });
    }

    // 대장간 연속 제작 결과 모달 닫기
    const closeBatchBtn = document.getElementById('btn-close-batch-modal');
    const confirmBatchBtn = document.getElementById('btn-confirm-batch-modal');
    const batchBackdrop = document.getElementById('craft-batch-modal');
    if (closeBatchBtn) closeBatchBtn.addEventListener('click', PTE.UI.closeCraftBatchModal);
    if (confirmBatchBtn) confirmBatchBtn.addEventListener('click', PTE.UI.closeCraftBatchModal);
    if (batchBackdrop) {
      batchBackdrop.addEventListener('click', function (ev) {
        if (ev.target === batchBackdrop) PTE.UI.closeCraftBatchModal();
      });
    }

    // 시즌 종료 정산 팝업 버튼
    const closeSeasonBtn = document.getElementById('btn-close-season-modal');
    const confirmSeasonBtn = document.getElementById('btn-confirm-season-modal');
    const openPreselectBtn = document.getElementById('btn-open-preselect-title');
    if (closeSeasonBtn) closeSeasonBtn.addEventListener('click', PTE.UI.closeSeasonEndModal);
    if (confirmSeasonBtn) confirmSeasonBtn.addEventListener('click', PTE.UI.closeSeasonEndModal);
    if (openPreselectBtn) {
      openPreselectBtn.addEventListener('click', function () {
        PTE.UI.closeSeasonEndModal();
        PTE.UI.openTitleSelectModal(gameState);
      });
    }

    // 중복 칭호 선택 팝업 저장
    const closeTitleBtn = document.getElementById('btn-close-title-modal');
    const confirmTitleBtn = document.getElementById('btn-confirm-title-choice');
    if (closeTitleBtn) closeTitleBtn.addEventListener('click', PTE.UI.closeTitleSelectModal);
    if (confirmTitleBtn) {
      confirmTitleBtn.addEventListener('click', async function () {
        const chosenId = PTE.UI.uiState.selectedTitleBuffId;
        if (!chosenId || actionInFlight || resetSyncInProgress) return;
        actionInFlight = true;
        try {
          let res = null;
          if (gameState.season.status === 'offseason') {
            res = PTE.Engine.preselectNextSeasonTitle(gameState, chosenId);
          } else if (gameState.season.needsLoginTitleChoice) {
            res = PTE.Engine.confirmLoginTitleChoice(gameState, chosenId);
          }
          if (res) {
            PTE.UI.showToast(res.msg, !res.ok);
            if (res.ok) {
              PTE.UI.closeTitleSelectModal();
              renderAll();
              await persistMyPlayer();
            }
          }
        } finally {
          actionInFlight = false;
        }
      });
    }

    // 전투 애니메이션 컨트롤 (스킵 / 2배속)
    const skipBtn = document.getElementById('btn-anim-skip');
    const animSpeedBtn = document.getElementById('btn-anim-speed');
    if (skipBtn) {
      skipBtn.addEventListener('click', function () {
        PTE.UI.skipBattleAnimation();
      });
    }
    if (animSpeedBtn) {
      animSpeedBtn.addEventListener('click', async function () {
        const res = PTE.Engine.toggleBattleAnimSpeed(gameState);
        PTE.UI.updateAnimSpeedButton(gameState);
        PTE.UI.showToast('전투 연출 속도: ' + res.speed + '배속');
        if (!gameState.isSpectator && PTE.Engine.getMyLord(gameState)) {
          await persistMyPlayer();
        }
      });
    }

    // 방장 테스트 치트 패널 접기/펼치기
    const toggleBtn = document.getElementById('btn-toggle-test-panel');
    const panel = document.getElementById('balance-test-panel');
    const arrow = document.getElementById('test-panel-arrow');
    if (toggleBtn && panel) {
      toggleBtn.addEventListener('click', function () {
        const isCollapsed = panel.classList.toggle('collapsed');
        if (arrow) arrow.textContent = isCollapsed ? '▼' : '▲';
      });
    }

    // 전투 리포트 모달 닫기
    const closeBtn = document.getElementById('btn-close-modal');
    const confirmBtn = document.getElementById('btn-confirm-modal');
    const backdrop = document.getElementById('battle-modal');
    if (closeBtn) closeBtn.addEventListener('click', PTE.UI.closeBattleModal);
    if (confirmBtn) confirmBtn.addEventListener('click', PTE.UI.closeBattleModal);
    if (backdrop) {
      backdrop.addEventListener('click', function (ev) {
        if (ev.target === backdrop) PTE.UI.closeBattleModal();
      });
    }
  }

  // ========================
  // 5. 로컬 표시용 루프 (Firestore 쓰기 0회 · 정규 시즌 경계 자동 감지)
  // ========================

  function startLoop() {
    if (loopStarted) return;
    loopStarted = true;
    lastTickMs = Date.now();

    global.setInterval(function () {
      if (!gameState || !gameState.worldLoaded || resetSyncInProgress) return;
      const now = Date.now();
      const realDelta = Math.min(2.0, (now - lastTickMs) / 1000);
      lastTickMs = now;

      const tickRes = PTE.Engine.tickLocalDisplay(gameState, now);
      PTE.UI.renderHud(gameState);

      if (tickRes.grantedCharges > 0) {
        PTE.UI.showToast('🎺 오전 08:00 KST — 병력 충전권 +' + tickRes.grantedCharges + '회가 지급되었습니다!');
      }

      // 정규 시즌 금 23:00 정산·주말 정비 / 월 08:00 개막 자동 트리거 (쿨다운 방어)
      if (!actionInFlight && now >= seasonTxCooldownUntil) {
        if (tickRes.needsSeasonSettle) {
          seasonTxCooldownUntil = now + 12000;
          PTE.Firebase.settleSeasonTransaction(false);
        } else if (tickRes.needsSeasonLaunch) {
          seasonTxCooldownUntil = now + 12000;
          PTE.Firebase.launchNextSeasonTransaction(false);
        }
      }

      uiRefreshAccumSec += realDelta;
      if (uiRefreshAccumSec >= 1.5) {
        uiRefreshAccumSec = 0;
        const tab = PTE.UI.uiState.activeTab;
        if (tab === 'map' || tab === 'mine') {
          PTE.UI.renderActiveTab(gameState);
        } else if (tab === 'defense') {
          PTE.UI.patchDefenseLiveMetrics(gameState);
        } else if (tab === 'forge' && (PTE.UI.uiState.forgeSubTab === 'relic' || PTE.UI.uiState.forgeSubTab === 'siege')) {
          const activeEl = document.activeElement;
          if (!activeEl || activeEl.tagName !== 'SELECT') {
            PTE.UI.renderActiveTab(gameState);
          }
        }
      }
    }, 250);
  }

  // ========================
  // 6. Auth 상태 연동 & 부트스트랩
  // ========================

  async function handleAuthUserChange(user) {
    lastSeenResetNonce = null;
    lastSeenResetToken = null;
    lastSeenSeasonNumber = null;
    resetSyncInProgress = false;
    resetToastShownForToken = null;
    lastShownSettlementSeason = null;
    initialOfflineToastShown = false;
    onboardingAutoOpenedForUid = null;

    if (!user) {
      PTE.Firebase.stopWorldSync();
      gameState = PTE.State.createClientState();
      gameState.authReady = true;
      PTE.getState = function () { return gameState; };
      PTE.UI.hideLoading();
      PTE.UI.closeSetupModal();
      PTE.UI.closeHostAdminModal();
      PTE.UI.closeHostResetConfirmModal();
      renderAll();
      PTE.UI.openAuthModal('login');
      return;
    }

    PTE.UI.closeAuthModal();
    PTE.UI.showLoading('대륙 데이터를 불러오는 중...');

    gameState = PTE.State.createClientState();
    gameState.authReady = true;
    gameState.myUid = user.uid;
    gameState.myUsername = user.username || '';
    gameState.playerProfile.uid = user.uid;
    gameState.playerProfile.username = user.username || '';
    PTE.getState = function () { return gameState; };

    // 최초 개설 시 meta/season, world/map, world/logs 자동 초기화
    const initRes = await PTE.Firebase.ensureWorldInitialized(user.uid);
    if (!initRes.ok) {
      PTE.UI.hideLoading();
      PTE.UI.showToast(initRes.msg, true);
    }

    PTE.Firebase.startWorldSync({
      onMeta: applyMetaSnapshot,
      onMap: applyMapSnapshot,
      onLogs: applyLogsSnapshot,
      onPlayers: applyPlayersSnapshot,
      onReady: onWorldSyncReady,
      onError: function (src, msg) {
        PTE.UI.hideLoading();
        PTE.UI.showToast('[' + src + '] ' + msg, true);
      }
    });

    startLoop();
  }

  function boot() {
    if (booted || !PTE.Firebase) return;
    booted = true;
    gameState = PTE.State.createClientState();
    PTE.getState = function () { return gameState; };
    bindStaticControls();
    PTE.UI.showLoading('계정 인증 상태를 확인하는 중...');
    PTE.Firebase.initAuthListener(handleAuthUserChange);
  }

  PTE.Main = { boot: boot };

  function tryBoot() {
    if (PTE.Firebase) {
      boot();
    } else {
      global.addEventListener('pte-firebase-ready', boot, { once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', tryBoot);
  } else {
    tryBoot();
  }
})(window);
