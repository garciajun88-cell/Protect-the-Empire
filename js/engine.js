/**
 * Protect the Empire - Core Game Engine (v5)
 * 순수 게임 로직 계층 (DOM 참조 0%, 서버/클라이언트 어디서나 실행 가능)
 * - 8티어 광석(구리~오리하르콘) · 160층 광산 · 승급 조건(골드+이전 광산 20층)
 * - KST 매일 오전 08:00 충전권 일괄 지급 (최대 일일 지급량 × 2배 보관, 오프라인 정산)
 * - 3카테고리 16종 연구 (행군 보급, 정찰망, 상성 전술, 전리품 약탈, 방패 반격, 중갑 돌격, 속사, 분해 환급, 장인술, 성벽 보호막)
 */
(function (global) {
  'use strict';

  const PTE = (global.PTE = global.PTE || {});

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function randInt(min, max) {
    return Math.floor(randRange(min, max + 1));
  }

  function cloneTroops(t) {
    return { infantry: t.infantry || 0, cavalry: t.cavalry || 0, archer: t.archer || 0 };
  }

  function getTotalTroops(troops) {
    return (troops.infantry || 0) + (troops.cavalry || 0) + (troops.archer || 0);
  }

  function distributeTroops(total, ratio) {
    const rInf = Math.max(0, Number(ratio.infantry) || 0);
    const rCav = Math.max(0, Number(ratio.cavalry) || 0);
    const rArc = Math.max(0, Number(ratio.archer) || 0);
    const sum = rInf + rCav + rArc || 100;

    const inf = Math.floor((total * rInf) / sum);
    const cav = Math.floor((total * rCav) / sum);
    const arc = Math.max(0, total - inf - cav);
    return { infantry: inf, cavalry: cav, archer: arc };
  }

  function addChronicle(state, type, text, customNowMs) {
    const nowMs = typeof customNowMs === 'number' ? customNowMs : Date.now();
    const entry = {
      id: 'evt_' + nowMs + '_' + Math.floor(Math.random() * 10000),
      time: Math.floor(state.season ? (state.season.elapsedSeconds || 0) : 0),
      createdAtMs: nowMs,
      type: type,
      text: text
    };
    if (!Array.isArray(state.chronicle)) state.chronicle = [];
    state.chronicle.unshift(entry);
    if (state.chronicle.length > 30) {
      state.chronicle.length = 30;
    }
    return entry;
  }

  // ========================
  // 0. 멀티플레이 플레이어 조회 · 가상/실제 KST 시계 · 빈 본성 · 칭호 헬퍼
  // ========================

  function getMyLordId(state) {
    return state && state.myUid ? state.myUid : null;
  }

  function getMyLord(state) {
    if (!state || !state.myUid || !state.lords) return null;
    return state.lords[state.myUid] || null;
  }

  function getEmptyCapitals(state) {
    const list = [];
    PTE.Config.CAPITAL_SLOTS.forEach(function (slot) {
      const rt = state && state.castles ? state.castles[slot.capitalId] : null;
      if (!rt || !rt.ownerId) {
        list.push(slot);
      }
    });
    return list;
  }

  function getOccupiedCapitalsCount(state) {
    return PTE.Config.CAPITAL_SLOTS.length - getEmptyCapitals(state).length;
  }

  function isEmptyCapital(state, castleId) {
    const cfg = getCastleConfig(castleId);
    if (!cfg || cfg.type !== 'capital') return false;
    const rt = state && state.castles ? state.castles[castleId] : null;
    return !rt || !rt.ownerId;
  }

  function getVirtualNowMs(state, wallNowMs) {
    return typeof wallNowMs === 'number' ? wallNowMs : Date.now();
  }

  function getSeasonDurationSec(state) {
    const defaultDur = PTE.Config.SEASON_CONFIG.durationSeconds;
    if (!state || !state.season || state.season.isPreseason) return defaultDur;
    if (typeof state.season.startMs === 'number' && typeof state.season.endMs === 'number' && state.season.endMs > state.season.startMs) {
      return Math.max(1, Math.floor((state.season.endMs - state.season.startMs) / 1000));
    }
    return defaultDur;
  }

  function getSeasonElapsedSec(state, wallNowMs) {
    if (!state || !state.season) return 0;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    if (state.season.isPreseason) {
      return Math.max(0, Math.floor((nowMs - (state.season.startMs || nowMs)) / 1000));
    }
    const durSec = getSeasonDurationSec(state);
    if (state.season.status === 'offseason') {
      return durSec;
    }
    return clamp(
      Math.floor((nowMs - (state.season.startMs || nowMs)) / 1000),
      0,
      durSec
    );
  }

  function getCurrentKstLabel(state, wallNowMs) {
    return PTE.Config.formatKstDateTime(getVirtualNowMs(state, wallNowMs));
  }

  function getSecondsUntilNextDaily08Kst(state, wallNowMs) {
    const vNow = getVirtualNowMs(state, wallNowMs);
    const next08 = PTE.Config.getNextDaily08KstMs(vNow);
    return Math.max(0, Math.floor((next08 - vNow) / 1000));
  }

  function isPrevChampion(state, lordId) {
    return !!(state && state.season && state.season.prevChampionId && state.season.prevChampionId === lordId);
  }

  function getLordActiveTitleBuff(lord) {
    if (!lord || !lord.activeTitleBuffId) return null;
    const id = PTE.State.normalizeBuffId(lord.activeTitleBuffId);
    return id ? (PTE.Config.TITLE_BUFF_OPTIONS[id] || null) : null;
  }

  function formatLordLabel(state, lord, includeKingdom) {
    if (!lord) return '중립';
    const crown = isPrevChampion(state, lord.id) ? '👑 ' : '';
    if (includeKingdom && lord.kingdomName) {
      return crown + '[' + lord.kingdomName + '] ' + (lord.name || '영주');
    }
    return crown + (lord.name || '영주');
  }

  function validateSetupNames(kingdomNameRaw, playerNameRaw) {
    const kingdomName = String(kingdomNameRaw || '').trim().slice(0, 16);
    const playerName = String(playerNameRaw || '').trim().slice(0, 14);
    if (kingdomName.length < 1) {
      return { ok: false, msg: '나라(세력/본성) 이름을 입력해 주세요.' };
    }
    if (playerName.length < 1) {
      return { ok: false, msg: '플레이어(영주) 이름을 입력해 주세요.' };
    }
    return { ok: true, kingdomName: kingdomName, playerName: playerName };
  }

  function setBattleAnimEnabled(state, enabled) {
    if (!state.settings) state.settings = PTE.State.normalizeSettings({});
    state.settings.showBattleAnim = !!enabled;
    const me = getMyLord(state);
    if (me) {
      me.settings = PTE.State.normalizeSettings(state.settings);
    }
    PTE.State.saveLocalPrefs(state.settings);
    return {
      ok: true,
      msg: '전투 애니메이션: ' + (state.settings.showBattleAnim ? 'ON (연출 보기)' : 'OFF (즉시 결과)')
    };
  }

  function toggleBattleAnimSpeed(state) {
    if (!state.settings) state.settings = PTE.State.normalizeSettings({});
    state.settings.battleAnimSpeed = state.settings.battleAnimSpeed === 2 ? 1 : 2;
    const me = getMyLord(state);
    if (me) {
      me.settings = PTE.State.normalizeSettings(state.settings);
    }
    PTE.State.saveLocalPrefs(state.settings);
    return { ok: true, speed: state.settings.battleAnimSpeed };
  }

  function getCastleConfig(castleId) {
    return PTE.Config.CASTLES_MAP.find(function (c) { return c.id === castleId; }) || null;
  }

  function getCastleName(state, castleId) {
    const rt = state && state.castles ? state.castles[castleId] : null;
    if (rt && rt.customName) return rt.customName;
    const cfg = getCastleConfig(castleId);
    if (cfg && cfg.type === 'capital' && (!rt || !rt.ownerId)) {
      return cfg.name; // 예: 남부 빈 본성
    }
    return cfg ? cfg.name : castleId;
  }

  // ========================
  // 1. 주간 스케줄 타이머 & 타임스탬프 기반 시즌 점수 · 보호막 · 정찰망
  // ========================

  function getSeasonRemainingSeconds(state, wallNowMs) {
    if (!state || !state.season || state.season.status !== 'active' || state.season.isPreseason) return 0;
    const vNow = getVirtualNowMs(state, wallNowMs);
    return Math.max(0, Math.floor((state.season.endMs - vNow) / 1000));
  }

  function getOffseasonRemainingSeconds(state, wallNowMs) {
    if (!state || !state.season || state.season.isPreseason || state.season.status !== 'offseason') return 0;
    const vNow = getVirtualNowMs(state, wallNowMs);
    return Math.max(0, Math.floor((state.season.nextStartMs - vNow) / 1000));
  }

  function isFinalDayDoubleScore(state, wallNowMs) {
    if (!state || !state.season || state.season.isPreseason || state.season.status !== 'active') return false;
    const rem = getSeasonRemainingSeconds(state, wallNowMs);
    return rem > 0 && rem <= PTE.Config.SEASON_CONFIG.doubleScoreLastSeconds;
  }

  function computeWeightedScoreHours(t0, t1, isPreseason, customDurationSec) {
    if (isPreseason) {
      const a = Math.max(0, t0);
      const b = Math.max(0, t1);
      if (b <= a) return 0;
      return (b - a) / 3600;
    }
    const sc = PTE.Config.SEASON_CONFIG;
    const dur = typeof customDurationSec === 'number' && customDurationSec > 0 ? customDurationSec : sc.durationSeconds;
    const a = clamp(t0, 0, dur);
    const b = clamp(t1, 0, dur);
    if (b <= a) return 0;

    const dblStart = Math.max(0, dur - sc.doubleScoreLastSeconds);
    const normalSec = Math.max(0, Math.min(b, dblStart) - Math.min(a, dblStart));
    const doubleSec = Math.max(0, Math.max(b, dblStart) - Math.max(a, dblStart));
    return (normalSec + doubleSec * 2) / 3600;
  }

  function bankCastleScore(state, castleId, atSec) {
    const cfg = getCastleConfig(castleId);
    const rt = state.castles[castleId];
    if (!cfg || !rt) return;

    const isPre = !!(state.season && state.season.isPreseason);
    const durSec = getSeasonDurationSec(state);
    const rawSec = typeof atSec === 'number' ? atSec : state.season.elapsedSeconds;
    const nowSec = isPre ? Math.max(0, rawSec) : clamp(rawSec, 0, durSec);
    const ratePerHour = PTE.Config.SEASON_CONFIG.territoryScorePerHour[cfg.type] || 0;
    const syncedAt = typeof rt.scoreSyncedAtSec === 'number' ? rt.scoreSyncedAtSec : 0;

    if (rt.ownerId && state.lords[rt.ownerId] && ratePerHour > 0 && nowSec > syncedAt) {
      const wHours = computeWeightedScoreHours(syncedAt, nowSec, isPre, durSec);
      state.lords[rt.ownerId].territoryScoreBanked =
        (state.lords[rt.ownerId].territoryScoreBanked || 0) + wHours * ratePerHour;
    }
    rt.scoreSyncedAtSec = nowSec;
  }

  function bankAllCastlesScore(state, atSec) {
    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      bankCastleScore(state, cfg.id, atSec);
    });
  }

  function getLordTerritoryScore(state, lordId, atSec) {
    const lord = state.lords[lordId];
    if (!lord) return 0;
    const isPre = !!(state.season && state.season.isPreseason);
    const durSec = getSeasonDurationSec(state);
    const rawSec = typeof atSec === 'number' ? atSec : state.season.elapsedSeconds;
    const nowSec = isPre ? Math.max(0, rawSec) : clamp(rawSec, 0, durSec);
    let total = lord.territoryScoreBanked || 0;

    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      if (!rt || rt.ownerId !== lordId) return;
      const ratePerHour = PTE.Config.SEASON_CONFIG.territoryScorePerHour[cfg.type] || 0;
      if (ratePerHour <= 0) return;
      const syncedAt = typeof rt.scoreSyncedAtSec === 'number' ? rt.scoreSyncedAtSec : 0;
      if (nowSec > syncedAt) {
        total += computeWeightedScoreHours(syncedAt, nowSec, isPre, durSec) * ratePerHour;
      }
    });
    return total;
  }

  function getLordMineScore(lord) {
    if (!lord || !lord.mineCleared) return 0;
    const ms = PTE.Config.SEASON_CONFIG.mineScorePerStage;
    let sum = 0;
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      sum += (lord.mineCleared[mId] || 0) * (ms[mId] || 0);
    });
    return sum;
  }

  function getLordMineTotalCleared(lord) {
    if (!lord || !lord.mineCleared) return 0;
    let sum = 0;
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      sum += (lord.mineCleared[mId] || 0);
    });
    return sum;
  }

  function getLordSeasonScores(state, lordId, atSec) {
    const lord = state.lords[lordId];
    const territoryScore = Math.floor(getLordTerritoryScore(state, lordId, atSec));
    const mineScore = getLordMineScore(lord);
    return {
      territoryScore: territoryScore,
      mineScore: mineScore,
      totalScore: territoryScore + mineScore
    };
  }

  function getChallengerBuffRemainingSec(state, castleId) {
    const rt = state.castles[castleId];
    if (!rt || !rt.challengerBuff) return 0;
    if (rt.ownerId !== rt.challengerBuff.challengerId) return 0;
    return Math.max(0, rt.challengerBuff.expiresAtSec - state.season.elapsedSeconds);
  }

  function isChallengerBuffActive(state, castleId) {
    return getChallengerBuffRemainingSec(state, castleId) > 0;
  }

  function getLordOwnedGrandCastleCount(state, lordId) {
    if (!state || !state.castles || !lordId) return 0;
    let cnt = 0;
    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      if (cfg.type !== 'grand') return;
      const rt = state.castles[cfg.id];
      if (rt && rt.ownerId === lordId) cnt++;
    });
    return cnt;
  }

  function getAntiEmpireRaidInfo(state, targetLordId, castleId) {
    const cfg = PTE.Config.ANTI_EMPIRE_RAID_CONFIG;
    if (!state || !targetLordId || !cfg) {
      return { active: false, grandCount: 0, stage: 0, label: '', name: '반제국 연합 레이드', shieldReductionPct: 0, attackerStatBuffPct: 0, bountyGold: 0 };
    }
    const grandCount = getLordOwnedGrandCastleCount(state, targetLordId);
    if (grandCount < 2) {
      return { active: false, grandCount: grandCount, stage: 0, label: '', name: cfg.name, shieldReductionPct: 0, attackerStatBuffPct: 0, bountyGold: 0 };
    }
    const tierKey = Math.min(4, grandCount);
    const tier = cfg.tiers[tierKey] || cfg.tiers[2];
    const targetLord = state.lords ? state.lords[targetLordId] : null;
    const castleCfg = castleId ? getCastleConfig(castleId) : null;
    let bountyGold = 0;
    if (castleCfg && PTE.Config.CASTLE_TYPES[castleCfg.type]) {
      const hourlyBaseTax = PTE.Config.CASTLE_TYPES[castleCfg.type].taxPerTick * (3600 / PTE.Config.TAX_TICK_SECONDS);
      const defTier = targetLord ? getHighestUnlockedForgeTier(targetLord) : 0;
      const tierMult = 1 + defTier * (cfg.defenderTierBountyStep || 0.45);
      bountyGold = Math.round(hourlyBaseTax * tier.bountyTaxHours * tierMult);
    }
    return {
      active: true,
      grandCount: grandCount,
      stage: tier.stage,
      label: tier.label,
      name: cfg.name,
      shieldReductionPct: tier.shieldReductionPct,
      attackerStatBuffPct: tier.attackerStatBuffPct,
      bountyTaxHours: tier.bountyTaxHours,
      bountyGold: bountyGold
    };
  }

  function isCastleAdjacentToLord(state, lordId, castleId) {
    if (!state || !lordId || !castleId || !state.castles) return false;
    const targetCfg = getCastleConfig(castleId);
    if (!targetCfg || !Array.isArray(targetCfg.neighbors)) return false;
    for (let i = 0; i < targetCfg.neighbors.length; i++) {
      const nId = targetCfg.neighbors[i];
      const nRt = state.castles[nId];
      if (nRt && nRt.ownerId === lordId) {
        return true;
      }
    }
    return false;
  }

  function getAttackableCastleIds(state, lordId) {
    const out = [];
    if (!state || !lordId || !state.castles) return out;
    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) return;
      const rt = state.castles[cfg.id];
      if (!rt || rt.ownerId === lordId) return;
      if (isCastleAdjacentToLord(state, lordId, cfg.id)) {
        out.push(cfg.id);
      }
    });
    return out;
  }

  function getCastleShieldDurationSec(lord, castleOrId, state) {
    const lv = (lord && lord.research && lord.research.fortressWall) || 0;
    const cfg = typeof castleOrId === 'string' ? getCastleConfig(castleOrId) : castleOrId;
    const cType = cfg && cfg.type === 'grand' ? 'grand' : 'small';
    const sc = PTE.Config.SEASON_CONFIG.shieldConfig || {
      small: { baseMinutes: 20, perResearchLvMinutes: 4 },
      grand: { baseMinutes: 30, perResearchLvMinutes: 6 }
    };
    const spec = sc[cType] || sc.small;
    let totalSec = (spec.baseMinutes + lv * spec.perResearchLvMinutes) * 60;

    // 중앙 황실 성채 2개 이상 보유 시 신규 점령 보호시간 단계별 감소
    if (state && lord && lord.id) {
      const raid = getAntiEmpireRaidInfo(state, lord.id, cfg ? cfg.id : null);
      if (raid.active && raid.shieldReductionPct > 0) {
        totalSec = Math.max(60, Math.round(totalSec * (1 - raid.shieldReductionPct / 100)));
      }
    }
    return totalSec;
  }

  function getCastleShieldRemainingSec(state, castleId) {
    const rt = state.castles[castleId];
    if (!rt || !rt.ownerId || !rt.shieldExpiresAtSec) return 0;
    let effectiveExpires = rt.shieldExpiresAtSec;
    const cfg = getCastleConfig(castleId);
    const owner = state.lords ? state.lords[rt.ownerId] : null;
    if (cfg && owner && typeof rt.lastCapturedAt === 'number' && rt.lastCapturedAt > 0) {
      // 구버전 캐시 클라이언트가 4시간 보호막 등을 기록하더라도 현재 규칙의 최대 허용 보호시간으로 상한 보정
      const maxAllowedSec = getCastleShieldDurationSec(owner, cfg, state);
      effectiveExpires = Math.min(effectiveExpires, rt.lastCapturedAt + maxAllowedSec);
    }
    return Math.max(0, effectiveExpires - state.season.elapsedSeconds);
  }

  function isCastleShielded(state, castleId) {
    return getCastleShieldRemainingSec(state, castleId) > 0;
  }

  // ========================
  // 2. 자원 / 충전권(매일 08:00 KST, 최대 2배 보관) / 연구 보정 조회
  // ========================

  function getLordMaxTroops(lord) {
    return PTE.Config.BARRACKS_CONFIG.maxTroopsAt(lord.barracksLevel);
  }

  // ========================
  // 2-1. 수비 병력 총량(150% 규칙) · 성별 상한(80%/100%) · 타임스탬프 충원
  // ========================

  function getLordGarrisonTotalRatio(lord) {
    const gCfg = PTE.Config.GARRISON_CONFIG;
    const lv = (lord && lord.research && lord.research.garrisonCapacity) || 0;
    return +(gCfg.baseTotalRatio + lv * gCfg.researchBonusRatioPerLv).toFixed(2);
  }

  function getLordMaxGarrisonPool(lord) {
    return Math.floor(getLordMaxTroops(lord) * getLordGarrisonTotalRatio(lord));
  }

  function getCastleGarrisonCap(lord, castleOrId) {
    const cfg = typeof castleOrId === 'string' ? getCastleConfig(castleOrId) : castleOrId;
    if (!lord || !cfg) return 0;
    if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) return 0;
    const ratio = PTE.Config.GARRISON_CONFIG.castleCapRatio[cfg.type] || 0.80;
    return Math.floor(getLordMaxTroops(lord) * ratio);
  }

  function getCastleRecoveryRatePerHour(lord, castleOrId) {
    const cfg = typeof castleOrId === 'string' ? getCastleConfig(castleOrId) : castleOrId;
    if (!lord || !cfg) return 0;
    const castleCap = getCastleGarrisonCap(lord, cfg);
    if (castleCap <= 0) return 0;
    const mult = getDefenseRecoveryMultiplier(lord);
    const raw = castleCap * PTE.Config.GARRISON_CONFIG.baseRecoveryFractionPerHour * mult;
    return +Math.max(PTE.Config.GARRISON_CONFIG.minRecoveryPerHour, raw).toFixed(1);
  }

  function getLordOwnedCaptureableCastles(state, lordId) {
    const list = [];
    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) return;
      const rt = state.castles[cfg.id];
      if (rt && rt.ownerId === lordId) {
        list.push(cfg);
      }
    });
    return list;
  }

  function ensureCastleGarrisonObject(state, castleId) {
    const rt = state.castles[castleId];
    if (!rt) return null;
    if (!rt.garrison || !rt.garrison.target || !rt.garrison.current) {
      rt.garrison = PTE.State.createEmptyGarrison(state.season ? state.season.elapsedSeconds : 0);
    }
    if (!rt.garrison.currentExact) {
      rt.garrison.currentExact = cloneTroops(rt.garrison.current);
    }
    if (typeof rt.garrison.lastRecoveredAtSec !== 'number') {
      rt.garrison.lastRecoveredAtSec = state.season ? state.season.elapsedSeconds : 0;
    }
    return rt.garrison;
  }

  function recoverCastleGarrison(state, castleId, targetSec) {
    const cfg = getCastleConfig(castleId);
    const rt = state.castles[castleId];
    if (!cfg || !rt || !rt.ownerId || !PTE.Config.CASTLE_TYPES[cfg.type].captureable) return;
    const owner = state.lords[rt.ownerId];
    if (!owner) return;

    const g = ensureCastleGarrisonObject(state, castleId);
    const nowSec = typeof targetSec === 'number' ? targetSec : state.season.elapsedSeconds;
    const prevSec = typeof g.lastRecoveredAtSec === 'number' ? g.lastRecoveredAtSec : nowSec;
    const dtSec = Math.max(0, nowSec - prevSec);
    g.lastRecoveredAtSec = nowSec;

    // 목표치 초과 방지 클램프
    let targetSum = 0;
    let totalNeed = 0;
    const need = { infantry: 0, cavalry: 0, archer: 0 };
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      g.target[u] = Math.max(0, Math.round(g.target[u] || 0));
      g.currentExact[u] = clamp(Number(g.currentExact[u]) || 0, 0, g.target[u]);
      targetSum += g.target[u];
      need[u] = Math.max(0, g.target[u] - g.currentExact[u]);
      totalNeed += need[u];
    });

    if (dtSec > 0 && totalNeed > 0) {
      const ratePerHour = getCastleRecoveryRatePerHour(owner, cfg);
      const totalGain = (ratePerHour / 3600) * dtSec;
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        if (need[u] > 0) {
          const share = totalGain * (need[u] / totalNeed);
          g.currentExact[u] = Math.min(g.target[u], g.currentExact[u] + share);
        }
      });
    }

    let curSum = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      g.current[u] = Math.min(g.target[u], Math.floor(g.currentExact[u] + 1e-6));
      curSum += g.current[u];
    });
    rt.garrisonReadiness = targetSum > 0 ? clamp(curSum / targetSum, 0, 1) : 1.0;
  }

  function getLordGarrisonSummary(state, lordId) {
    const lord = state.lords[lordId];
    if (!lord) {
      return { totalLimit: 0, totalRatioPct: 150, totalTarget: 0, totalCurrent: 0, remainingPool: 0, ownedCastles: [] };
    }
    const owned = getLordOwnedCaptureableCastles(state, lordId);
    const totalRatio = getLordGarrisonTotalRatio(lord);
    const totalLimit = getLordMaxGarrisonPool(lord);
    let totalTarget = 0;
    let totalCurrent = 0;

    owned.forEach(function (cfg) {
      recoverCastleGarrison(state, cfg.id, state.season.elapsedSeconds);
      const g = ensureCastleGarrisonObject(state, cfg.id);
      totalTarget += getTotalTroops(g.target);
      totalCurrent += getTotalTroops(g.current);
    });

    return {
      totalLimit: totalLimit,
      totalRatioPct: Math.round(totalRatio * 100),
      totalTarget: totalTarget,
      totalCurrent: totalCurrent,
      remainingPool: Math.max(0, totalLimit - totalTarget),
      ownedCastles: owned
    };
  }

  /**
   * 점령지 수비 편성 저장:
   * - 목표치를 줄이면 현재 주둔 병력도 즉시 맞춰짐
   * - 목표치를 늘리거나 병종을 변경하면 새로 추가된 분량은 즉시 채워지지 않고 타임스탬프 기반 시간당 회복 속도로 서서히 충원
   */
  function setCastleGarrison(state, lordId, castleId, newTarget) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;

    const lord = state.lords[lordId];
    const cfg = getCastleConfig(castleId);
    const rt = state.castles[castleId];
    if (!lord || !cfg || !rt) return { ok: false, msg: '대상 성 정보를 찾을 수 없습니다.' };
    if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) {
      return { ok: false, msg: '본성은 수비 편성 대상이 아닙니다.' };
    }
    if (rt.ownerId !== lordId) {
      return { ok: false, msg: '아군이 점령 중인 성만 수비 편성할 수 있습니다.' };
    }

    recoverCastleGarrison(state, castleId, state.season.elapsedSeconds);
    const g = ensureCastleGarrisonObject(state, castleId);

    const nextT = {
      infantry: Math.max(0, Math.round(Number(newTarget && newTarget.infantry) || 0)),
      cavalry: Math.max(0, Math.round(Number(newTarget && newTarget.cavalry) || 0)),
      archer: Math.max(0, Math.round(Number(newTarget && newTarget.archer) || 0))
    };
    const nextSum = getTotalTroops(nextT);
    const castleCap = getCastleGarrisonCap(lord, cfg);

    if (nextSum > castleCap) {
      return {
        ok: false,
        msg: '성별 주둔 상한(' + castleCap + '명)을 초과할 수 없습니다! (입력 합계: ' + nextSum + '명)'
      };
    }

    // 다른 점령지 목표 병력 합계 계산 (전체 150%+ 한도 검증)
    const totalLimit = getLordMaxGarrisonPool(lord);
    let otherTargetSum = 0;
    getLordOwnedCaptureableCastles(state, lordId).forEach(function (otherCfg) {
      if (otherCfg.id === castleId) return;
      const og = ensureCastleGarrisonObject(state, otherCfg.id);
      otherTargetSum += getTotalTroops(og.target);
    });

    if (otherTargetSum + nextSum > totalLimit) {
      const maxAllowedHere = Math.max(0, totalLimit - otherTargetSum);
      return {
        ok: false,
        msg: '전체 수비 총량 한도(' + totalLimit + '명)를 초과합니다! 이 성에 배치 가능한 최대 인원은 ' + maxAllowedHere + '명입니다.'
      };
    }

    let curSum = 0;
    let needsRecovery = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      g.target[u] = nextT[u];
      // 목표 감소 시 즉시 맞춤, 목표 증가/병종 교체 시 신규 분량은 즉시 채우지 않음
      g.currentExact[u] = Math.min(g.currentExact[u], nextT[u]);
      g.current[u] = Math.min(nextT[u], Math.floor(g.currentExact[u] + 1e-6));
      curSum += g.current[u];
      needsRecovery += Math.max(0, nextT[u] - g.current[u]);
    });
    g.lastRecoveredAtSec = state.season.elapsedSeconds;
    rt.garrisonReadiness = nextSum > 0 ? clamp(curSum / nextSum, 0, 1) : 1.0;

    if (nextSum >= 1) {
      const tut = syncTutorialForSeason(state, lord);
      tut.garrisonSavedOnce = true;
    }

    const rateHr = getCastleRecoveryRatePerHour(lord, cfg);
    const extraNote = needsRecovery > 0
      ? ' (신규/변경분 ' + needsRecovery + '명은 시간당 +' + rateHr + '명 속도로 서서히 충원됩니다)'
      : '';

    return {
      ok: true,
      garrison: {
        target: cloneTroops(g.target),
        current: cloneTroops(g.current),
        currentExact: cloneTroops(g.currentExact),
        lastRecoveredAtSec: g.lastRecoveredAtSec
      },
      msg: '[' + getCastleName(state, castleId) + '] 수비 편성 저장 완료! 목표 ' + nextSum + '명 / 현재 ' + curSum + '명' + extraNote
    };
  }

  /**
   * 점령지 전체 수비 편성 일괄 저장 (원자적 트랜잭션용):
   * - 줄이는 성을 먼저 저장해야 하는 순서 제약을 없애고 모든 점령지 초안을 한 번에 검증·저장
   */
  function setAllCastleGarrisons(state, lordId, targetMap) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;

    const lord = state.lords[lordId];
    if (!lord) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };

    const owned = getLordOwnedCaptureableCastles(state, lordId);
    if (owned.length === 0) {
      return { ok: false, msg: '수비 편성할 점령지가 없습니다.' };
    }

    const nowSec = state.season.elapsedSeconds;
    const totalLimit = getLordMaxGarrisonPool(lord);
    const parsedByCastle = {};
    let grandTotal = 0;

    for (let i = 0; i < owned.length; i++) {
      const cfg = owned[i];
      recoverCastleGarrison(state, cfg.id, nowSec);
      const g = ensureCastleGarrisonObject(state, cfg.id);
      const src = targetMap && targetMap[cfg.id] ? targetMap[cfg.id] : g.target;
      const nextT = {
        infantry: Math.max(0, Math.round(Number(src && src.infantry) || 0)),
        cavalry: Math.max(0, Math.round(Number(src && src.cavalry) || 0)),
        archer: Math.max(0, Math.round(Number(src && src.archer) || 0))
      };
      const nextSum = getTotalTroops(nextT);
      const castleCap = getCastleGarrisonCap(lord, cfg);
      if (nextSum > castleCap) {
        return {
          ok: false,
          msg: '[' + getCastleName(state, cfg.id) + '] 성별 주둔 상한(' + castleCap + '명)을 초과할 수 없습니다! (입력 합계: ' + nextSum + '명)'
        };
      }
      parsedByCastle[cfg.id] = nextT;
      grandTotal += nextSum;
    }

    if (grandTotal > totalLimit) {
      return {
        ok: false,
        msg: '전체 수비 총량 한도(' + totalLimit + '명)를 초과합니다! (전체 입력 합계: ' + grandTotal + '명)'
      };
    }

    const savedGarrisons = {};
    let totalCurrent = 0;
    let totalNeedsRecovery = 0;
    let changedCount = 0;

    owned.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      const g = ensureCastleGarrisonObject(state, cfg.id);
      const nextT = parsedByCastle[cfg.id];
      const wasDiff =
        g.target.infantry !== nextT.infantry ||
        g.target.cavalry !== nextT.cavalry ||
        g.target.archer !== nextT.archer;
      if (wasDiff) changedCount++;

      let curSum = 0;
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        g.target[u] = nextT[u];
        g.currentExact[u] = Math.min(g.currentExact[u], nextT[u]);
        g.current[u] = Math.min(nextT[u], Math.floor(g.currentExact[u] + 1e-6));
        curSum += g.current[u];
        totalNeedsRecovery += Math.max(0, nextT[u] - g.current[u]);
      });
      g.lastRecoveredAtSec = nowSec;
      const nextSum = getTotalTroops(nextT);
      rt.garrisonReadiness = nextSum > 0 ? clamp(curSum / nextSum, 0, 1) : 1.0;
      totalCurrent += curSum;

      savedGarrisons[cfg.id] = {
        target: cloneTroops(g.target),
        current: cloneTroops(g.current),
        currentExact: cloneTroops(g.currentExact),
        lastRecoveredAtSec: g.lastRecoveredAtSec
      };
    });

    if (grandTotal >= 1) {
      const tut = syncTutorialForSeason(state, lord);
      tut.garrisonSavedOnce = true;
    }

    const extraNote = totalNeedsRecovery > 0
      ? ' (신규/변경분 ' + totalNeedsRecovery + '명은 시간당 충원 속도로 서서히 충원됩니다)'
      : '';

    return {
      ok: true,
      garrisons: savedGarrisons,
      totalTarget: grandTotal,
      totalCurrent: totalCurrent,
      changedCount: changedCount,
      msg: '전체 점령지(' + owned.length + '곳) 수비 편성 일괄 저장 완료! 총 목표 ' + grandTotal + '명 / 현재 ' + totalCurrent + '명' + extraNote
    };
  }

  function initCapturedCastleGarrison(state, lordId, castleId, initialFillFraction) {
    const lord = state.lords[lordId];
    const cfg = getCastleConfig(castleId);
    const rt = state.castles[castleId];
    if (!lord || !cfg || !rt) return;

    const nowSec = state.season.elapsedSeconds;
    const totalLimit = getLordMaxGarrisonPool(lord);
    let otherSum = 0;
    getLordOwnedCaptureableCastles(state, lordId).forEach(function (otherCfg) {
      if (otherCfg.id === castleId) return;
      const og = ensureCastleGarrisonObject(state, otherCfg.id);
      otherSum += getTotalTroops(og.target);
    });

    const castleCap = getCastleGarrisonCap(lord, cfg);
    const remainPool = Math.max(0, totalLimit - otherSum);
    const autoTargetTotal = Math.min(castleCap, remainPool);
    const targetTriplet = distributeTroops(autoTargetTotal, lord.formationRatio);
    const fillFrac = typeof initialFillFraction === 'number' ? clamp(initialFillFraction, 0, 1) : 0.25;

    const curExact = {
      infantry: Math.floor(targetTriplet.infantry * fillFrac),
      cavalry: Math.floor(targetTriplet.cavalry * fillFrac),
      archer: Math.floor(targetTriplet.archer * fillFrac)
    };

    rt.garrison = {
      target: targetTriplet,
      current: cloneTroops(curExact),
      currentExact: cloneTroops(curExact),
      lastRecoveredAtSec: nowSec
    };
    rt.garrisonReadiness = autoTargetTotal > 0 ? clamp(getTotalTroops(curExact) / autoTargetTotal, 0, 1) : 1.0;
  }

  function getLordDailyChargeGrant(lord) {
    const bonus = (lord.research.dailyCharges || 0) * PTE.Config.RESEARCH_CONFIG.dailyCharges.bonusPerLevel;
    return PTE.Config.BARRACKS_CONFIG.baseDailyCharges + bonus;
  }

  function getLordMaxStoredCharges(lord) {
    return getLordDailyChargeGrant(lord) * PTE.Config.BARRACKS_CONFIG.dailyChargeCapMultiplier;
  }

  function getLordCastles(state, lordId) {
    const list = [];
    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      const runtime = state.castles[cfg.id];
      if (runtime && runtime.ownerId === lordId) {
        list.push(cfg);
      }
    });
    return list;
  }

  function getSeasonBalancePatch(state) {
    const raw = state && state.season ? state.season.balancePatch : null;
    if (PTE.State && typeof PTE.State.normalizeBalancePatch === 'function') {
      return PTE.State.normalizeBalancePatch(raw);
    }
    return {
      seasonNumber: (state && state.season && state.season.number) || 1,
      miningPct: (raw && Number(raw.miningPct)) || 0,
      taxPct: (raw && Number(raw.taxPct)) || 0,
      weaponStatPct: (raw && Number(raw.weaponStatPct)) || 0,
      researchCostPct: (raw && Number(raw.researchCostPct)) || 0,
      relocatedCapitals: !!(raw && raw.relocatedCapitals),
      appliedAtMs: (raw && raw.appliedAtMs) || null
    };
  }

  function formatSeasonBalancePatchSummary(patch) {
    const p = patch || {};
    const parts = [];
    function fmtSigned(label, v, unit) {
      if (!v) return;
      parts.push(label + ' ' + (v > 0 ? '+' + v : String(v)) + (unit || '%'));
    }
    const ub = p.unitStatBonus || {};
    fmtSigned('🛡️보병', ub.infantry || 0, '%');
    fmtSigned('🐎기병', ub.cavalry || 0, '%');
    fmtSigned('🏹궁병', ub.archer || 0, '%');
    fmtSigned('⛏️채굴량', p.miningPct || 0, '%');
    fmtSigned('👑세금', p.taxPct || 0, '%');
    fmtSigned('⚒️제작 부옵확률', p.craftSubOptShiftPct || 0, '%p');
    fmtSigned('✨제작 고Lv보정', p.craftHighLvBias || 0, '%');
    fmtSigned('⚔️무기 스탯', p.weaponStatPct || 0, '%');
    fmtSigned('📚연구 비용', p.researchCostPct || 0, '%');
    return parts.length > 0 ? parts.join(' · ') : '표준 밸런스 (변동 없음)';
  }

  /**
   * 주말 자동 정비: 전 시즌 실데이터를 분석해 다음 시즌 밸런스 패치를 자동 생성
   * - 병종 편성 비율/상위권 편중 분석 -> 비주류 병종 상향 · 과편중 병종 조정
   * - 평균 광산 층수 분석 -> 광물 채굴량 조절
   * - 제작 횟수/점수 격차 분석 -> 제작 부가옵션 확률 및 고레벨 보정 조절
   * - 연구/세금 격차 분석 -> 세금·연구 비용 소폭 조정
   */
  function generateSeasonBalancePatch(seasonNumber, nowMs, state, rankings) {
    const nextSeasonNum = Math.max(1, Math.floor(seasonNumber || 1));
    const lordsList = state && state.lords
      ? Object.keys(state.lords).map(function (id) { return state.lords[id]; }).filter(function (l) { return !!(l && l.capitalId); })
      : [];
    const rankList = Array.isArray(rankings) ? rankings : [];

    const unitStatBonus = { infantry: 0, cavalry: 0, archer: 0 };
    let miningPct = 0;
    let taxPct = 0;
    let weaponStatPct = 0;
    let researchCostPct = 0;
    let craftSubOptShiftPct = 0;
    let craftHighLvBias = 0;
    const reasons = [];

    if (lordsList.length > 0) {
      // 1) 병종 사용률 분석 (전체 평균 + 1위 주력 편중)
      const ratioSum = { infantry: 0, cavalry: 0, archer: 0 };
      let totalMine = 0;
      let totalCraft = 0;
      let totalResLv = 0;

      lordsList.forEach(function (l) {
        const fr = l.formationRatio || { infantry: 34, cavalry: 33, archer: 33 };
        ratioSum.infantry += Number(fr.infantry) || 0;
        ratioSum.cavalry += Number(fr.cavalry) || 0;
        ratioSum.archer += Number(fr.archer) || 0;
        totalMine += getLordMineTotalCleared(l);
        totalCraft += (l.stats && l.stats.itemsCrafted) || 0;
        PTE.Config.RESEARCH_ORDER.forEach(function (rId) {
          totalResLv += (l.research && l.research[rId]) || 0;
        });
      });

      const n = lordsList.length;
      const avgRatio = {
        infantry: ratioSum.infantry / n,
        cavalry: ratioSum.cavalry / n,
        archer: ratioSum.archer / n
      };
      const avgMine = totalMine / n;
      const avgCraft = totalCraft / n;
      const avgResLv = totalResLv / n;

      // 1위 vs 중하위권 격차 분석
      let scoreGapRatio = 1.0;
      if (rankList.length >= 2) {
        const topScore = Math.max(1, Number(rankList[0].totalScore) || 1);
        const rest = rankList.slice(1);
        const restAvg = rest.reduce(function (acc, r) { return acc + (Number(r.totalScore) || 0); }, 0) / Math.max(1, rest.length);
        scoreGapRatio = topScore / Math.max(1, restAvg);
      }

      // 1위 주력 병종 편중 체크
      const topLord = rankList[0] && state.lords[rankList[0].lordId] ? state.lords[rankList[0].lordId] : null;
      const topRatio = topLord && topLord.formationRatio ? topLord.formationRatio : null;

      const sortedUnits = PTE.Config.UNIT_ORDER.slice().sort(function (a, b) {
        return avgRatio[b] - avgRatio[a];
      });
      const mostUnit = sortedUnits[0];
      const leastUnit = sortedUnits[2];
      const topDominantUnit = topRatio
        ? PTE.Config.UNIT_ORDER.find(function (u) { return (Number(topRatio[u]) || 0) >= 55; })
        : null;

      if (topDominantUnit || avgRatio[mostUnit] >= 42) {
        const nerfUnit = topDominantUnit || mostUnit;
        const counterUnit = PTE.Config.UNIT_TYPES[nerfUnit].counteredBy;
        unitStatBonus[nerfUnit] = -4;
        unitStatBonus[counterUnit] = 6;
        if (leastUnit !== counterUnit && leastUnit !== nerfUnit && avgRatio[leastUnit] <= 28) {
          unitStatBonus[leastUnit] = 4;
        }
        const dominantPct = topDominantUnit ? Math.round(topRatio[topDominantUnit]) : Math.round(avgRatio[mostUnit]);
        reasons.push(
          '⚔️ 병종 메타 분석: ' + PTE.Config.UNIT_TYPES[nerfUnit].name + ' 편중(' +
          (topDominantUnit ? '1위 ' + dominantPct + '%' : '평균 ' + dominantPct + '%') +
          ') 감지 → ' + PTE.Config.UNIT_TYPES[counterUnit].name + ' 상향(+6%) · ' +
          PTE.Config.UNIT_TYPES[nerfUnit].name + ' 조정(-4%)' +
          (unitStatBonus[leastUnit] > 0 && leastUnit !== counterUnit ? ' · ' + PTE.Config.UNIT_TYPES[leastUnit].name + ' 지원(+4%)' : '')
        );
      } else {
        // 균형 메타일 경우 비주류/로테이션 병종 소폭 상향으로 신선한 시즌 메타 유도
        const boostUnit = (avgRatio[mostUnit] - avgRatio[leastUnit] >= 5)
          ? leastUnit
          : PTE.Config.UNIT_ORDER[nextSeasonNum % 3];
        unitStatBonus[boostUnit] = 5;
        reasons.push(
          '⚔️ 병종 메타 순환: 3병종 균형 편성 → 시즌 특화로 ' +
          PTE.Config.UNIT_TYPES[boostUnit].name + ' 능력치 +5% 상향'
        );
      }

      // 2) 광물 채굴량 조절 (평균 광산 돌파 층수 기준)
      if (avgMine < 80) {
        miningPct = 8;
        reasons.push('⛏️ 광산 성장 분석: 평균 도달 ' + Math.round(avgMine) + '층(성장 완만) → 모든 광물 채굴량 +8% 상향');
      } else if (avgMine < 115) {
        miningPct = 4;
        reasons.push('⛏️ 광산 성장 분석: 평균 도달 ' + Math.round(avgMine) + '층 → 광물 채굴량 +4% 소폭 상향');
      } else if (avgMine >= 140) {
        miningPct = -4;
        reasons.push('⛏️ 광산 성장 분석: 평균 도달 ' + Math.round(avgMine) + '층(초고속 돌파) → 광물 채굴량 -4% 속도 조절');
      } else {
        miningPct = 2;
        reasons.push('⛏️ 광산 성장 분석: 평균 도달 ' + Math.round(avgMine) + '층(적정 페이스) → 광물 채굴량 +2% 유지');
      }

      // 3) 제작 결과물 확률 조절 (부가옵션 등장 확률 + 고레벨 가중치)
      if (scoreGapRatio >= 2.2 || avgCraft < 600) {
        craftSubOptShiftPct = 6;
        craftHighLvBias = 5;
        reasons.push(
          '⚒️ 대장간 제작 분석: ' +
          (scoreGapRatio >= 2.2 ? '상하위 점수 격차 ' + scoreGapRatio.toFixed(1) + '배' : '평균 제작 ' + Math.round(avgCraft) + '회') +
          ' → 제작 부가옵션 확률 +6%p · 고레벨 등장 보정 +5% 상향'
        );
      } else if (avgCraft >= 2200 && scoreGapRatio < 1.5) {
        craftSubOptShiftPct = -2;
        craftHighLvBias = 0;
        reasons.push('⚒️ 대장간 제작 분석: 평균 제작 ' + Math.round(avgCraft) + '회(제작 활성) → 부가옵션 확률 -2%p 미세 조정');
      } else {
        craftSubOptShiftPct = 3;
        craftHighLvBias = 2;
        reasons.push('⚒️ 대장간 제작 분석: 장비 파밍 재미 강화 → 부가옵션 확률 +3%p · 고레벨 보정 +2%');
      }

      // 4) 세금 & 연구 비용 조절 (중하위권 성장 지원)
      if (scoreGapRatio >= 2.2 || avgResLv < 55) {
        researchCostPct = -6;
        taxPct = 4;
        reasons.push('📚 경제/연구 분석: 후발 주자 추격 지원 → 연구 비용 -6% 할인 · 세금 +4%');
      } else if (avgResLv >= 85) {
        taxPct = -2;
        weaponStatPct = 2;
      }
    } else {
      const rotUnit = PTE.Config.UNIT_ORDER[nextSeasonNum % 3];
      unitStatBonus[rotUnit] = 5;
      miningPct = 4;
      craftSubOptShiftPct = 3;
      reasons.push('⚙️ 기본 주말 정비: ' + PTE.Config.UNIT_TYPES[rotUnit].name + ' +5% · 채굴량 +4% · 제작 부가옵션 +3%p');
    }

    const patchObj = {
      seasonNumber: nextSeasonNum,
      miningPct: miningPct,
      taxPct: taxPct,
      weaponStatPct: weaponStatPct,
      researchCostPct: researchCostPct,
      unitStatBonus: unitStatBonus,
      craftSubOptShiftPct: craftSubOptShiftPct,
      craftHighLvBias: craftHighLvBias,
      analysisSummary: '',
      analysisReasons: reasons,
      relocatedCapitals: true,
      appliedAtMs: typeof nowMs === 'number' ? nowMs : Date.now()
    };
    patchObj.analysisSummary = formatSeasonBalancePatchSummary(patchObj);
    return patchObj;
  }

  /**
   * 4개 황실 성채 권역별 본성 짝(Pair) 정의
   * - 같은 권역의 2개 본성은 동일한 황실 성채 1개를 두고 초반 라이벌 경쟁을 펼침
   */
  const CAPITAL_REGION_PAIRS = [
    { grandId: 'grand_0', regionName: '남부 황실령', capIds: ['cap_0', 'cap_1'] },
    { grandId: 'grand_1', regionName: '서부 황실령', capIds: ['cap_2', 'cap_3'] },
    { grandId: 'grand_2', regionName: '북부 황실령', capIds: ['cap_4', 'cap_5'] },
    { grandId: 'grand_3', regionName: '동부 황실령', capIds: ['cap_6', 'cap_7'] }
  ];

  /**
   * 순위 기반 전략적 본성 매칭 그룹 생성:
   * - 1등은 항상 2등과 같은 황실 성채 권역(라이벌 자리)에 배치
   * - 빈 자리(8 - N)는 최하위 순위 플레이어부터 우선적으로 옆자리(라이벌 자리)를 비워 단독 황실령 배정
   */
  function buildRankedCapitalGroups(lordsMap, rankings) {
    const activeUids = Object.keys(lordsMap || {}).filter(function (uid) {
      return !!(lordsMap[uid] && lordsMap[uid].capitalId);
    });
    const orderedUids = [];
    if (Array.isArray(rankings) && rankings.length > 0) {
      rankings.forEach(function (r) {
        const id = r && (r.lordId || (r.lord && r.lord.id));
        if (id && activeUids.indexOf(id) !== -1 && orderedUids.indexOf(id) === -1) {
          orderedUids.push(id);
        }
      });
    }
    activeUids.forEach(function (uid) {
      if (orderedUids.indexOf(uid) === -1) orderedUids.push(uid);
    });

    const n = orderedUids.length;
    const groups = []; // 각 원소: { kind: 'rival_top'|'rival_mid'|'solo_underdog', members: [uid, ...], ranks: [1, ...] }
    if (n === 0) return { orderedUids: orderedUids, groups: groups };
    if (n === 1) {
      groups.push({ kind: 'solo_underdog', members: [orderedUids[0]], ranks: [1] });
      return { orderedUids: orderedUids, groups: groups };
    }

    // 1등과 2등은 항상 같은 황실 성채 권역에 붙임
    groups.push({ kind: 'rival_top', members: [orderedUids[0], orderedUids[1]], ranks: [1, 2] });

    const rem = n - 2;
    // 남은 3개 권역(6자리)에 rem명 배치:
    // rem <= 3이면 남은 전원 단독 권역(옆자리 비움), rem > 3이면 상위 (rem-3)*2명만 짝짓고 최하위 (6-rem)명 단독 배정
    const pairedCount = rem > 3 ? (rem - 3) * 2 : 0;
    let idx = 2;
    for (let p = 0; p < pairedCount; p += 2) {
      if (idx + 1 < n) {
        groups.push({
          kind: 'rival_mid',
          members: [orderedUids[idx], orderedUids[idx + 1]],
          ranks: [idx + 1, idx + 2]
        });
        idx += 2;
      }
    }
    while (idx < n) {
      groups.push({
        kind: 'solo_underdog',
        members: [orderedUids[idx]],
        ranks: [idx + 1]
      });
      idx += 1;
    }

    return { orderedUids: orderedUids, groups: groups };
  }

  function buildSeatingPreviewFromRankings(lordsMap, rankings) {
    const plan = buildRankedCapitalGroups(lordsMap, rankings);
    const items = plan.groups.map(function (g) {
      const names = g.members.map(function (uid, i) {
        const l = lordsMap[uid];
        const label = l ? ('[' + (l.kingdomName || '') + '] ' + (l.name || '영주')) : uid;
        return g.ranks[i] + '위 ' + label;
      });
      return {
        kind: g.kind,
        ranks: g.ranks,
        labels: names,
        isSolo: g.members.length === 1
      };
    });
    return items;
  }

  /**
   * 주말 정비: 순위 기반 전략적 본성 재배치
   * - 1등과 2등은 항상 같은 황실 성채 권역(라이벌 짝)으로 배치
   * - 하위 순위 플레이어는 옆자리(라이벌 자리)를 비워 단독 권역 배려
   * - 4개 권역(남/서/북/동) 방위 및 좌/우 슬롯은 직전 시즌 본성과 최대한 겹치지 않게 무작위 셔플
   */
  function assignShuffledCapitals(lordsMap, rankings) {
    const plan = buildRankedCapitalGroups(lordsMap, rankings);
    const groups = plan.groups;
    const assignment = {};
    if (groups.length === 0) return assignment;

    function shuffleCopy(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
      }
      return a;
    }

    let bestMapping = null;
    let bestSameCount = Infinity;

    for (let tries = 0; tries < 30; tries++) {
      const shuffledRegions = shuffleCopy(CAPITAL_REGION_PAIRS);
      const candMap = {};
      let sameCount = 0;

      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const grp = groups[gIdx];
        const region = shuffledRegions[gIdx];
        if (!region) continue;
        const slotIds = shuffleCopy(region.capIds);

        for (let mIdx = 0; mIdx < grp.members.length; mIdx++) {
          const uid = grp.members[mIdx];
          const chosenCapId = slotIds[mIdx];
          const slotObj = PTE.State.getCapitalSlotById(chosenCapId);
          candMap[uid] = slotObj;
          if (lordsMap[uid] && lordsMap[uid].capitalId === chosenCapId) {
            sameCount++;
          }
        }
      }

      if (sameCount < bestSameCount) {
        bestSameCount = sameCount;
        bestMapping = candMap;
        if (sameCount === 0) break;
      }
    }

    return bestMapping || assignment;
  }

  function getResearchCost(state, researchId, currentLevel) {
    const cfg = PTE.Config.RESEARCH_CONFIG[researchId];
    if (!cfg) return 0;
    const base = cfg.costAt(currentLevel || 0);
    const patch = getSeasonBalancePatch(state);
    return Math.max(100, Math.round(base * (1 + (patch.researchCostPct || 0) / 100)));
  }

  function getTaxMultiplier(lord, state) {
    const lv = lord.research.taxIncome || 0;
    const researchPct = lv * PTE.Config.RESEARCH_CONFIG.taxIncome.bonusPerLevel;
    const buff = getLordActiveTitleBuff(lord);
    const titlePct = buff ? (buff.taxBonusPct || 0) : 0;
    const patch = getSeasonBalancePatch(state);
    const seasonMult = 1 + (patch.taxPct || 0) / 100;
    return (1 + (researchPct + titlePct) / 100) * seasonMult;
  }

  function getLordRelicBonuses(lord) {
    const out = {
      regenPct: 0,
      expeditionTimeReductionPct: 0,
      siegeAtkPct: 0,
      plunderGoldBonusPct: 0,
      defenseHpPct: 0,
      defenseRecoveryBonusPct: 0,
      craftSubOptShiftPct: 0,
      craftMinLvBonus: 0,
      refineSuccessBonusPct: 0,
      counterBonusPct: 0,
      critRatePct: 0,
      miningBonusPct: 0,
      marchSupplyBonusPct: 0
    };
    if (!lord || !lord.relics || !Array.isArray(lord.relics.equipped)) return out;
    const items = PTE.Config.RELICS_CONFIG ? PTE.Config.RELICS_CONFIG.items : {};
    lord.relics.equipped.forEach(function (rId) {
      const cfg = items[rId];
      if (!cfg || !cfg.effects) return;
      Object.keys(cfg.effects).forEach(function (k) {
        if (typeof out[k] === 'number') {
          out[k] += Number(cfg.effects[k]) || 0;
        }
      });
    });
    return out;
  }

  function getMiningMultiplier(lord, state) {
    const lv = lord.research.miningYield || 0;
    const researchPct = lv * PTE.Config.RESEARCH_CONFIG.miningYield.bonusPerLevel;
    const buff = getLordActiveTitleBuff(lord);
    const titlePct = buff ? (buff.miningBonusPct || 0) : 0;
    const relicPct = getLordRelicBonuses(lord).miningBonusPct || 0;
    const patch = getSeasonBalancePatch(state);
    const seasonMult = 1 + (patch.miningPct || 0) / 100;
    return (1 + (researchPct + titlePct + relicPct) / 100) * seasonMult;
  }

  function getDefenseRecoveryMultiplier(lord) {
    const resPct = (lord.research.garrisonRecovery || 0) * PTE.Config.RESEARCH_CONFIG.garrisonRecovery.bonusPerLevel;
    const buff = getLordActiveTitleBuff(lord);
    const titlePct = buff ? (buff.defenseRecoveryBonusPct || 0) : 0;
    const relicPct = getLordRelicBonuses(lord).defenseRecoveryBonusPct || 0;
    return 1 + (resPct + titlePct + relicPct) / 100;
  }

  function getLordCounterBonus(lord) {
    const lv = (lord && lord.research && lord.research.counterTactics) || 0;
    const relicPct = getLordRelicBonuses(lord).counterBonusPct || 0;
    return PTE.Config.COMBAT_RULES.counterBonus + lv * 0.03 + relicPct / 100; // 0.30 -> 최대 0.45 (+유물)
  }

  function getSalvageRefundRate(lord) {
    const lv = (lord && lord.research && lord.research.salvageRefund) || 0;
    return +(0.10 + lv * 0.06).toFixed(2); // 기본 10% + 연구 Lv당 +6%p (최대 40%)
  }

  function getHighestUnlockedForgeTier(lord) {
    let highest = 0;
    if (!lord || !lord.forgeStages) return 0;
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      if ((lord.forgeStages[mId] || 0) >= 1) {
        highest = Math.max(highest, PTE.Config.MINERALS[mId].tier);
      }
    });
    return highest;
  }

  function getCraftLevelBonus(lord) {
    const buff = getLordActiveTitleBuff(lord);
    return buff ? (buff.craftLevelBonus || 0) : 0;
  }

  function getCraftOreCost(lord, mineralId) {
    const base = PTE.Config.MINERALS[mineralId].craftOreCost;
    const discountPct = (lord.research.craftDiscount || 0) * PTE.Config.RESEARCH_CONFIG.craftDiscount.bonusPerLevel;
    return Math.max(1, Math.round(base * (1 - discountPct / 100)));
  }

  function getTaxIncomePerTick(state, lordId) {
    const lord = state.lords[lordId];
    if (!lord) return 0;
    const owned = getLordCastles(state, lordId);
    let base = 0;
    owned.forEach(function (cfg) {
      let cTax = PTE.Config.CASTLE_TYPES[cfg.type].taxPerTick;
      if (isChallengerBuffActive(state, cfg.id)) {
        cTax *= PTE.Config.SEASON_CONFIG.challengerTaxMultiplier;
      }
      base += cTax;
    });
    return Math.round(base * getTaxMultiplier(lord, state));
  }

  function getTaxIncomePerMin(state, lordId) {
    if (state.season && !state.season.isPreseason && state.season.status === 'offseason') return 0;
    return Math.round(getTaxIncomePerTick(state, lordId) * (60 / PTE.Config.TAX_TICK_SECONDS));
  }

  function settleTaxesForInterval(state, tStart, tEnd) {
    if (tEnd <= tStart) return;
    const tickSec = PTE.Config.TAX_TICK_SECONDS;
    const chalMult = PTE.Config.SEASON_CONFIG.challengerTaxMultiplier;

    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      if (!rt || !rt.ownerId) return;
      const lord = state.lords[rt.ownerId];
      if (!lord) return;

      const basePerSec = PTE.Config.CASTLE_TYPES[cfg.type].taxPerTick / tickSec;
      const mult = getTaxMultiplier(lord, state);
      const totalSec = tEnd - tStart;

      let buffOverlap = 0;
      if (rt.challengerBuff && rt.challengerBuff.challengerId === lord.id) {
        const bStart = rt.challengerBuff.startedAtSec;
        const bEnd = rt.challengerBuff.expiresAtSec;
        buffOverlap = Math.max(0, Math.min(tEnd, bEnd) - Math.max(tStart, bStart));
      }
      const normalSec = Math.max(0, totalSec - buffOverlap);
      const earned = basePerSec * mult * (normalSec + buffOverlap * chalMult);
      lord.gold += earned;

      if (rt.challengerBuff && tEnd >= rt.challengerBuff.expiresAtSec) {
        rt.challengerBuff = null;
      }
    });
  }

  function getMiningRatesPerMin(lord, state) {
    const mult = getMiningMultiplier(lord, state);
    const rates = {};
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      const cleared = (lord.mineCleared && lord.mineCleared[mId]) || 0;
      rates[mId] = +(cleared * PTE.Config.MINERALS[mId].miningBasePerMin * mult).toFixed(2);
    });
    return rates;
  }

  function getNextMineGlobalStage(lord) {
    for (let i = 0; i < PTE.Config.MINERAL_ORDER.length; i++) {
      const mId = PTE.Config.MINERAL_ORDER[i];
      const cleared = (lord.mineCleared && lord.mineCleared[mId]) || 0;
      if (cleared < 20) return i * 20 + cleared + 1;
    }
    return PTE.Config.MINE_STAGES.length + 1; // 161 (전체 완료)
  }

  // ========================
  // 3. 방어력 % 감소 공식 & 8티어 장비 생성 / 병종 특화 스탯 계산
  // ========================

  function computeDefenseReduction(def, attackerAtk, customMaxCap) {
    const rules = PTE.Config.COMBAT_RULES;
    const cap = typeof customMaxCap === 'number' ? customMaxCap : rules.maxDefReduction;
    const d = Math.max(0, Number(def) || 0);
    const a = Math.max(1, Number(attackerAtk) || 1);
    const raw = d / (d + a * rules.defAtkFactor);
    return Math.min(cap, raw);
  }

  function getTierLevelMultiplier(mineralId, level) {
    const tierBase = PTE.Config.MINERALS[mineralId].tierBase;
    const lv = clamp(level, 1, 101);
    const lvScale = 1 + ((lv - 1) / 99) * 0.65;
    return tierBase * lvScale;
  }

  function computeItemMainStats(mineralId, unitId, slotId, level) {
    const slot = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === slotId; });
    const mineral = PTE.Config.MINERALS[mineralId];
    const mult = getTierLevelMultiplier(mineralId, level);

    if (slot.category === 'attack') {
      return { atk: Math.max(1, Math.round(10 * slot.weight * mult)) };
    }
    if (slot.category === 'defense') {
      return { hp: Math.max(5, Math.round(28 * slot.weight * mult)) };
    }
    if (unitId === 'infantry') {
      const block = +(clamp(6 + mineral.tier * 5.2 + (level / 100) * 6, 4, 50)).toFixed(1);
      return { blockRate: block, hp: Math.max(5, Math.round(18 * mult)) };
    }
    if (unitId === 'cavalry') {
      return { def: Math.max(8, Math.round(28 * mult)) };
    }
    const spd = +(5 + mineral.tier * 6 + (level / 100) * 8).toFixed(1);
    return { atkSpeed: spd, atk: Math.max(1, Math.round(6 * mult)) };
  }

  function getEffectiveItemMainStats(item) {
    if (!item) return {};
    if (item.mineral && PTE.Config.MINERALS[item.mineral] && item.unitId && item.slotId) {
      return computeItemMainStats(item.mineral, item.unitId, item.slotId, item.level || 1);
    }
    return item.mainStats || {};
  }

  function applyRaidBuffToAllUnitStats(statsMap, buffPct) {
    const pct = Number(buffPct) || 0;
    if (pct <= 0 || !statsMap) return statsMap;
    const mult = 1 + pct / 100;
    const out = {};
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const s = Object.assign({}, statsMap[u]);
      s.atk = Math.max(1, Math.round(s.atk * mult));
      s.hp = Math.max(1, Math.round(s.hp * mult));
      s.def = Math.max(1, Math.round(s.def * mult));
      const refAtk = Math.max(s.atk, 22);
      const defCapFrac = (s.defReductionCap || PTE.Config.COMBAT_RULES.caps.defReduction) / 100;
      s.estDefReductionPct = +(computeDefenseReduction(s.def, refAtk, defCapFrac) * 100).toFixed(1);
      s.unitPower = computeUnitPowerFromStats(s);
      out[u] = s;
    });
    return out;
  }

  function applySiegeCombatModifiers(statsMap, mods) {
    if (!statsMap || !mods) return statsMap;
    const atkPct = Number(mods.atkPct) || 0;
    const hpPct = Number(mods.hpPct) || 0;
    const defPct = Number(mods.defPct) || 0;
    if (atkPct === 0 && hpPct === 0 && defPct === 0) return statsMap;
    const atkMult = Math.max(0.5, 1 + atkPct / 100);
    const hpMult = Math.max(0.5, 1 + hpPct / 100);
    const defMult = Math.max(0.5, 1 + defPct / 100);
    const out = {};
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      const s = Object.assign({}, statsMap[u]);
      s.atk = Math.max(1, Math.round(s.atk * atkMult));
      s.hp = Math.max(5, Math.round(s.hp * hpMult));
      s.def = Math.max(1, Math.round(s.def * defMult));
      const refAtk = Math.max(s.atk, 22);
      const defCapFrac = (s.defReductionCap || PTE.Config.COMBAT_RULES.caps.defReduction) / 100;
      s.estDefReductionPct = +(computeDefenseReduction(s.def, refAtk, defCapFrac) * 100).toFixed(1);
      s.unitPower = computeUnitPowerFromStats(s);
      out[u] = s;
    });
    return out;
  }

  function rollSubOptionCount(stageNum, masteryLv, seasonPatch, extraShiftPct) {
    const base = PTE.Config.FORGE_STAGES[stageNum].subOptProbs;
    const m = masteryLv || 0;
    const patchShift = (((seasonPatch && Number(seasonPatch.craftSubOptShiftPct)) || 0) + (Number(extraShiftPct) || 0)) / 100;
    let p0 = base[0];
    let p1 = base[1];
    let p2 = base[2];

    if (m > 0 && stageNum >= 2) {
      const shiftFrom0 = Math.min(p0, m * 0.04); // +4%p/Lv
      p0 -= shiftFrom0;
      if (stageNum >= 4) {
        const shiftTo2 = Math.min(p1, m * 0.03) + shiftFrom0 * 0.5;
        p1 = p1 + shiftFrom0 * 0.5 - Math.min(p1, m * 0.03);
        p2 += shiftTo2;
      } else {
        p1 += shiftFrom0;
      }
    }

    // 주말 자동 밸런스 패치: 제작 부가옵션 등장 확률 보정
    if (patchShift !== 0 && stageNum >= 2) {
      if (patchShift > 0) {
        const from0 = Math.min(p0, patchShift);
        p0 -= from0;
        if (stageNum >= 4) {
          const extraTo2 = Math.min(p1, patchShift * 0.6);
          p1 = p1 + from0 * 0.4 - extraTo2;
          p2 += from0 * 0.6 + extraTo2;
        } else {
          p1 += from0;
        }
      } else {
        const reduce = Math.abs(patchShift);
        if (stageNum >= 4) {
          const from2 = Math.min(p2, reduce);
          p2 -= from2;
          p1 += from2;
        } else {
          const from1 = Math.min(p1, reduce);
          p1 -= from1;
          p0 += from1;
        }
      }
    }

    const r = Math.random();
    if (r < p0) return 0;
    if (r < p0 + p1) return 1;
    return 2;
  }

  function rollSubOptions(stageNum, level, masteryLv, seasonPatch, extraShiftPct) {
    const count = rollSubOptionCount(stageNum, masteryLv, seasonPatch, extraShiftPct);
    if (count === 0) return [];
    const pool = PTE.Config.SUB_OPTION_KEYS.slice();
    const chosen = [];
    const lvFactor = clamp((level - 1) / 99, 0, 1.03);

    for (let i = 0; i < count; i++) {
      const idx = randInt(0, pool.length - 1);
      const key = pool.splice(idx, 1)[0];
      const def = PTE.Config.SUB_OPTIONS[key];
      const baseRatio = 0.25 + lvFactor * 0.65 + (masteryLv || 0) * 0.015 + randRange(-0.15, 0.18);
      const val = clamp(def.min + (def.max - def.min) * clamp(baseRatio, 0, 1), def.min, def.max);
      chosen.push({
        key: key,
        value: +val.toFixed(1)
      });
    }
    return chosen;
  }

  function generateEquipmentItem(mineralId, stageNum, unitId, slotId, bonusLevel, masteryLv, seasonPatch, relicCraftBonus) {
    const st = PTE.Config.FORGE_STAGES[stageNum];
    const mLv = masteryLv || 0;
    const rMinLv = (relicCraftBonus && Number(relicCraftBonus.craftMinLvBonus)) || 0;
    const rShiftPct = (relicCraftBonus && Number(relicCraftBonus.craftSubOptShiftPct)) || 0;
    const effMin = Math.min(st.maxLv, st.minLv + mLv * 2 + rMinLv);
    // 장인술 레벨 + 시즌 밸런스 패치에 따라 고레벨 구간 등장 확률 보정
    let u = Math.random();
    const highBiasPct = (seasonPatch && Number(seasonPatch.craftHighLvBias)) || 0;
    const exp = clamp(1 - mLv * 0.08 - highBiasPct * 0.015, 0.48, 1.15);
    if (exp !== 1) {
      u = Math.pow(u, exp);
    }
    const baseLv = Math.floor(effMin + u * (st.maxLv - effMin + 1));
    const level = Math.min(st.maxLv, baseLv) + (bonusLevel || 0);
    const isMasterwork = level > 100;
    const mainStats = computeItemMainStats(mineralId, unitId, slotId, level);
    const subOptions = rollSubOptions(stageNum, level, mLv, seasonPatch, rShiftPct);
    const slotCfg = PTE.Config.EQUIP_SLOTS.find(function (s) { return s.id === slotId; });
    const unitCfg = PTE.Config.UNIT_TYPES[unitId];
    const mineralCfg = PTE.Config.MINERALS[mineralId];
    const slotLabel = slotId === 'sub' ? unitCfg.subSlotName : slotCfg.name;

    return {
      id: 'eq_' + Date.now() + '_' + Math.floor(Math.random() * 100000),
      mineral: mineralId,
      stage: stageNum,
      unitId: unitId,
      slotId: slotId,
      name: (isMasterwork ? '[명품] ' : '') + mineralCfg.name + ' ' + slotLabel,
      level: level,
      isMasterwork: isMasterwork,
      locked: false,
      mainStats: mainStats,
      subOptions: subOptions
    };
  }

  function computeUnitPowerFromStats(st) {
    const caps = PTE.Config.COMBAT_RULES.caps;
    const critR = Math.min(st.critRate, caps.critRate) / 100;
    const critMult = 1 + critR * (0.5 + st.critDamage / 100);
    const dblMult = 1 + Math.min(st.doubleAttack, caps.doubleAttack) / 100;
    const chargeMult = 1 + (st.firstChargeBonusPct || 0) * 0.004;
    const retalMult = 1 + (st.counterAttackPct || 0) * (st.blockRate / 100) * 0.006;
    const dps = st.atk * st.atkSpeed * critMult * dblMult * chargeMult * retalMult;

    const defCapFrac = (st.defReductionCap || caps.defReduction) / 100;
    const defRed = computeDefenseReduction(st.def, Math.max(st.atk, 22), defCapFrac);
    const defEhpMult = 1 / Math.max(0.35, 1 - defRed);
    const evaMult = 1 / Math.max(0.45, 1 - Math.min(st.evasion, caps.evasion) / 100);
    const blkCap = st.blockCap || caps.blockRate;
    const blkMult = 1 / Math.max(0.45, 1 - (Math.min(st.blockRate, blkCap) / 100) * 0.5);
    const sustainMult = 1 + (st.regenPct * 0.035) + (st.lifestealPct * 0.025);
    const ehp = st.hp * defEhpMult * evaMult * blkMult * sustainMult;

    return Math.round(Math.sqrt(dps * ehp) * 1.05);
  }

  function computeUnitStats(lord, unitId, overrideItem, state) {
    const base = PTE.Config.UNIT_TYPES[unitId];
    const equipSet = lord.equipment[unitId] || {};
    const research = lord.research || {};
    const seasonPatch = getSeasonBalancePatch(state);
    const weaponStatMult = 1 + (seasonPatch.weaponStatPct || 0) / 100;

    const infShieldLv = unitId === 'infantry' ? (research.infantryShield || 0) : 0;
    const cavArmorLv = unitId === 'cavalry' ? (research.cavalryArmor || 0) : 0;
    const arcRapidLv = unitId === 'archer' ? (research.archerRapid || 0) : 0;

    let flatAtk = base.baseAtk;
    let flatDef = base.baseDef;
    let flatHp = base.baseHp;
    let atkSpeedPct = arcRapidLv * 4; // 궁병 속사 숙련 +4%/Lv
    let rawBlock = infShieldLv * 1.5; // 보병 방패 숙련 +1.5%p/Lv

    const relicBonuses = getLordRelicBonuses(lord);
    const subs = {
      critRate: relicBonuses.critRatePct || 0,
      critDamage: 0,
      doubleAttack: arcRapidLv * 1, // 궁병 속사 숙련 더블공격 +1%p/Lv (상한 40% 유지)
      evasion: 0,
      atkPct: 0,
      hpPct: 0,
      regenPct: relicBonuses.regenPct || 0,
      lifestealPct: 0
    };

    PTE.Config.EQUIP_SLOTS.forEach(function (slot) {
      let item = equipSet[slot.id];
      if (overrideItem && overrideItem.unitId === unitId && overrideItem.slotId === slot.id) {
        item = overrideItem;
      }
      if (!item) return;
      const ms = getEffectiveItemMainStats(item);

      if (ms.atk) {
        const atkMult = slot.category === 'attack' ? weaponStatMult : 1;
        flatAtk += ms.atk * atkMult;
      }
      if (ms.def) {
        // 기병 마갑 방어력 효율 +8%/Lv (중갑 기마술)
        const defMult = (unitId === 'cavalry' && slot.id === 'sub') ? (1 + cavArmorLv * 0.08) : 1;
        flatDef += ms.def * defMult;
      }
      if (ms.hp) flatHp += ms.hp;
      if (ms.atkSpeed) atkSpeedPct += ms.atkSpeed;
      if (ms.blockRate) rawBlock += ms.blockRate;

      if (item.subOptions) {
        item.subOptions.forEach(function (opt) {
          if (typeof subs[opt.key] === 'number') {
            subs[opt.key] += opt.value;
          }
        });
      }
    });

    const caps = PTE.Config.COMBAT_RULES.caps;
    const blockCap = caps.blockRate + infShieldLv; // 기본 50% -> 최대 55%
    const defReductionCap = +(caps.defReduction + cavArmorLv * 0.6).toFixed(1); // 기본 60% -> 최대 63%
    const counterAttackPct = infShieldLv > 0 ? 15 + (infShieldLv - 1) * 5 : 0; // 15% ~ 35%
    const firstChargeBonusPct = cavArmorLv * 6; // 6% ~ 30%

    const unitMetaPct = (seasonPatch && seasonPatch.unitStatBonus && Number(seasonPatch.unitStatBonus[unitId])) || 0;
    const unitMetaMult = Math.max(0.5, 1 + unitMetaPct / 100);
    const finalAtk = Math.max(1, Math.round(flatAtk * (1 + subs.atkPct / 100) * unitMetaMult));
    const finalHp = Math.max(5, Math.round(flatHp * (1 + subs.hpPct / 100) * unitMetaMult));
    const finalDef = Math.max(1, Math.round(flatDef * unitMetaMult));
    const finalAtkSpeed = +(base.baseSpd * (1 + atkSpeedPct / 100)).toFixed(2);
    const refAtk = Math.max(finalAtk, 22);
    const rawDefRedPct = +((finalDef / (finalDef + refAtk * PTE.Config.COMBAT_RULES.defAtkFactor)) * 100).toFixed(1);
    const estDefReductionPct = +(computeDefenseReduction(finalDef, refAtk, defReductionCap / 100) * 100).toFixed(1);

    const stats = {
      unitId: unitId,
      atk: finalAtk,
      def: finalDef,
      hp: finalHp,
      refAtkForDef: refAtk,
      estDefReductionPct: estDefReductionPct,
      defReductionCap: defReductionCap,
      atkSpeed: finalAtkSpeed,
      atkSpeedPct: +atkSpeedPct.toFixed(1),
      blockRate: +Math.min(rawBlock, blockCap).toFixed(1),
      blockCap: blockCap,
      counterAttackPct: counterAttackPct,
      firstChargeBonusPct: firstChargeBonusPct,
      critRate: +Math.min(subs.critRate, caps.critRate).toFixed(1),
      critDamage: +subs.critDamage.toFixed(1),
      doubleAttack: +Math.min(subs.doubleAttack, caps.doubleAttack).toFixed(1),
      evasion: +Math.min(subs.evasion, caps.evasion).toFixed(1),
      atkPct: +subs.atkPct.toFixed(1),
      hpPct: +subs.hpPct.toFixed(1),
      regenPct: +subs.regenPct.toFixed(1),
      lifestealPct: +subs.lifestealPct.toFixed(1),
      raw: {
        blockRate: +rawBlock.toFixed(1),
        critRate: +subs.critRate.toFixed(1),
        doubleAttack: +subs.doubleAttack.toFixed(1),
        evasion: +subs.evasion.toFixed(1),
        defReductionPct: rawDefRedPct
      }
    };
    stats.unitPower = computeUnitPowerFromStats(stats);
    return stats;
  }

  function computeAllUnitStats(lord, state) {
    return {
      infantry: computeUnitStats(lord, 'infantry', null, state),
      cavalry: computeUnitStats(lord, 'cavalry', null, state),
      archer: computeUnitStats(lord, 'archer', null, state)
    };
  }

  function computeArmyPower(lord, useMaxTroops, state) {
    const stats = computeAllUnitStats(lord, state);
    const troops = useMaxTroops
      ? distributeTroops(getLordMaxTroops(lord), lord.formationRatio)
      : lord.troops;
    let total = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      total += (troops[u] || 0) * stats[u].unitPower;
    });
    return Math.round(total);
  }

  function buildSyntheticUnitStats(mineralId, equipLevel, subOptPower, equipRatio) {
    const out = {};
    const p = subOptPower || 0;
    const eqScale = typeof equipRatio === 'number' ? equipRatio : 1.0;
    PTE.Config.UNIT_ORDER.forEach(function (unitId) {
      const base = PTE.Config.UNIT_TYPES[unitId];
      let flatAtk = base.baseAtk;
      let flatDef = base.baseDef;
      let flatHp = base.baseHp;
      let atkSpeedPct = 0;
      let blockRate = 0;

      PTE.Config.EQUIP_SLOTS.forEach(function (slot) {
        const ms = computeItemMainStats(mineralId, unitId, slot.id, equipLevel);
        if (ms.atk) flatAtk += ms.atk * eqScale;
        if (ms.def) flatDef += ms.def * eqScale;
        if (ms.hp) flatHp += ms.hp * eqScale;
        if (ms.atkSpeed) atkSpeedPct += ms.atkSpeed * eqScale;
        if (ms.blockRate) blockRate += ms.blockRate * eqScale;
      });

      const caps = PTE.Config.COMBAT_RULES.caps;
      const atkPct = p * 35;
      const hpPct = p * 35;
      const finalAtk = Math.round(flatAtk * (1 + atkPct / 100));
      const finalDef = Math.round(flatDef);
      const st = {
        unitId: unitId,
        atk: finalAtk,
        def: finalDef,
        hp: Math.round(flatHp * (1 + hpPct / 100)),
        estDefReductionPct: +(computeDefenseReduction(finalDef, Math.max(finalAtk, 22)) * 100).toFixed(1),
        defReductionCap: caps.defReduction,
        atkSpeed: +(base.baseSpd * (1 + atkSpeedPct / 100)).toFixed(2),
        atkSpeedPct: +atkSpeedPct.toFixed(1),
        blockRate: +Math.min(blockRate, caps.blockRate).toFixed(1),
        blockCap: caps.blockRate,
        counterAttackPct: 0,
        firstChargeBonusPct: 0,
        critRate: +Math.min(p * 30, caps.critRate).toFixed(1),
        critDamage: +(p * 55).toFixed(1),
        doubleAttack: +Math.min(p * 18, caps.doubleAttack).toFixed(1),
        evasion: +Math.min(p * 18, caps.evasion).toFixed(1),
        atkPct: +atkPct.toFixed(1),
        hpPct: +hpPct.toFixed(1),
        regenPct: +(p * 4).toFixed(1),
        lifestealPct: +(p * 10).toFixed(1)
      };
      st.unitPower = computeUnitPowerFromStats(st);
      out[unitId] = st;
    });
    return out;
  }

  // ========================
  // 4. 턴제 전투 시뮬레이션 엔진 (상성 전술 · 방패 반격 · 기병 돌격 반영)
  // ========================

  function simulateBattle(attackerSide, defenderSide, recordEvents) {
    const rules = PTE.Config.COMBAT_RULES;
    const atkCounterBonus = typeof attackerSide.counterBonus === 'number' ? attackerSide.counterBonus : rules.counterBonus;
    const defCounterBonus = typeof defenderSide.counterBonus === 'number' ? defenderSide.counterBonus : rules.counterBonus;

    function initSquads(side, sideKey, cBonus) {
      const squads = {};
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        const cnt = Math.max(0, Math.round(side.troops[u] || 0));
        const st = side.stats[u];
        const maxHp = cnt * st.hp;
        const startHp = side.currentHp && typeof side.currentHp[u] === 'number'
          ? Math.min(maxHp, Math.max(0, Math.round(side.currentHp[u])))
          : maxHp;
        const aliveCnt = startHp > 0 ? Math.min(cnt, Math.ceil(startHp / st.hp)) : 0;
        squads[u] = {
          sideKey: sideKey,
          unitId: u,
          unitName: PTE.Config.UNIT_TYPES[u].name,
          initialCount: cnt,
          count: aliveCnt,
          unitHp: st.hp,
          maxHp: maxHp,
          hp: startHp,
          stats: st,
          counterBonus: cBonus,
          hasAttacked: false
        };
      });
      return squads;
    }

    const atkSquads = initSquads(attackerSide, 'atk', atkCounterBonus);
    const defSquads = initSquads(defenderSide, 'def', defCounterBonus);

    function snapshotGroup(group) {
      const snap = {};
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        snap[u] = {
          count: group[u].count,
          initialCount: group[u].initialCount,
          hp: group[u].hp,
          maxHp: group[u].maxHp
        };
      });
      return snap;
    }

    const initialSnapshot = recordEvents ? {
      atk: snapshotGroup(atkSquads),
      def: snapshotGroup(defSquads)
    } : null;

    function sideAlive(squads) {
      return PTE.Config.UNIT_ORDER.some(function (u) { return squads[u].count > 0; });
    }

    function pickTarget(attackerSquad, enemySquads) {
      const counterId = PTE.Config.UNIT_TYPES[attackerSquad.unitId].counters;
      if (enemySquads[counterId].count > 0) return enemySquads[counterId];
      for (let i = 0; i < PTE.Config.UNIT_ORDER.length; i++) {
        const u = PTE.Config.UNIT_ORDER[i];
        if (enemySquads[u].count > 0) return enemySquads[u];
      }
      return null;
    }

    const highlights = {
      atkCrits: 0,
      atkDoubles: 0,
      atkCounters: 0,
      atkBlocks: 0,
      atkEvades: 0,
      atkRetaliations: 0,
      atkCharges: 0,
      defBlocks: 0,
      defEvades: 0
    };
    const log = [];
    const events = recordEvents ? [] : null;
    let turn = 0;

    while (turn < rules.maxTurns && sideAlive(atkSquads) && sideAlive(defSquads)) {
      turn++;
      const actors = [];
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        if (atkSquads[u].count > 0) actors.push(atkSquads[u]);
        if (defSquads[u].count > 0) actors.push(defSquads[u]);
      });

      actors.sort(function (a, b) {
        if (b.stats.atkSpeed !== a.stats.atkSpeed) return b.stats.atkSpeed - a.stats.atkSpeed;
        return Math.random() - 0.5;
      });

      const turnNotes = [];

      for (let i = 0; i < actors.length; i++) {
        const actor = actors[i];
        if (actor.count <= 0) continue;

        const enemySquads = actor.sideKey === 'atk' ? defSquads : atkSquads;
        const target = pickTarget(actor, enemySquads);
        if (!target) break;

        const isCounter = PTE.Config.UNIT_TYPES[actor.unitId].counters === target.unitId;
        const isCharge = !actor.hasAttacked && actor.unitId === 'cavalry' && (actor.stats.firstChargeBonusPct || 0) > 0;
        actor.hasAttacked = true;

        const isDouble = Math.random() * 100 < actor.stats.doubleAttack;
        const strikes = isDouble ? 2 : 1;

        if (actor.sideKey === 'atk') {
          if (isCounter) highlights.atkCounters++;
          if (isDouble) highlights.atkDoubles++;
          if (isCharge) highlights.atkCharges++;
        }

        let totalDamageDealt = 0;
        let totalRetalDamage = 0;
        let evadedAll = true;
        let hadCrit = false;
        let hadBlock = false;
        const targetDefCap = (target.stats.defReductionCap || rules.caps.defReduction) / 100;
        const defReduction = computeDefenseReduction(target.stats.def, actor.stats.atk, targetDefCap);

        for (let s = 0; s < strikes; s++) {
          if (target.count <= 0 || actor.count <= 0) break;

          if (Math.random() * 100 < target.stats.evasion) {
            if (target.sideKey === 'atk') highlights.atkEvades++;
            else highlights.defEvades++;
            continue;
          }
          evadedAll = false;

          let dmg = actor.count * actor.stats.atk * (0.65 + actor.stats.atkSpeed * 0.35);
          if (isCounter) {
            dmg *= (1 + actor.counterBonus);
          }
          // 기병 특화 [중갑 기마술]: 전투 시작 첫 타격 돌격 피해 보너스
          if (isCharge && s === 0) {
            dmg *= (1 + actor.stats.firstChargeBonusPct / 100);
          }

          if (Math.random() * 100 < actor.stats.critRate) {
            dmg *= (rules.baseCritMultiplier + actor.stats.critDamage / 100);
            hadCrit = true;
            if (actor.sideKey === 'atk') highlights.atkCrits++;
          }

          dmg *= (1 - defReduction);

          let struckBlock = false;
          if (target.stats.blockRate > 0 && Math.random() * 100 < target.stats.blockRate) {
            dmg *= rules.blockDamageFactor;
            hadBlock = true;
            struckBlock = true;
            if (target.sideKey === 'atk') highlights.atkBlocks++;
            else highlights.defBlocks++;
          }

          dmg = Math.max(1, Math.round(dmg * randRange(0.94, 1.06)));

          target.hp = Math.max(0, target.hp - dmg);
          target.count = target.hp > 0 ? Math.ceil(target.hp / target.unitHp) : 0;
          totalDamageDealt += dmg;

          // 보병 특화 [방패 숙련]: 블럭 발동 시 공격자에게 반격 피해 (공격력의 15~35%)
          if (struckBlock && target.count > 0 && (target.stats.counterAttackPct || 0) > 0) {
            const actorDefCap = (actor.stats.defReductionCap || rules.caps.defReduction) / 100;
            const actorDefRed = computeDefenseReduction(actor.stats.def, target.stats.atk, actorDefCap);
            const retal = Math.max(
              1,
              Math.round(target.count * target.stats.atk * (target.stats.counterAttackPct / 100) * (1 - actorDefRed))
            );
            actor.hp = Math.max(0, actor.hp - retal);
            actor.count = actor.hp > 0 ? Math.ceil(actor.hp / actor.unitHp) : 0;
            totalRetalDamage += retal;
            if (target.sideKey === 'atk') highlights.atkRetaliations++;
          }
        }

        let lifestealHeal = 0;
        if (totalDamageDealt > 0 && actor.stats.lifestealPct > 0 && actor.count > 0) {
          lifestealHeal = Math.round(totalDamageDealt * (actor.stats.lifestealPct / 100));
          actor.hp = Math.min(actor.maxHp, actor.hp + lifestealHeal);
          actor.count = Math.min(actor.initialCount, Math.ceil(actor.hp / actor.unitHp));
        }

        if (recordEvents) {
          events.push({
            turn: turn,
            side: actor.sideKey,
            actorUnit: actor.unitId,
            targetUnit: target.unitId,
            damage: totalDamageDealt,
            evaded: evadedAll,
            crit: hadCrit,
            block: hadBlock,
            double: isDouble,
            counter: isCounter,
            counterBonusPct: Math.round(actor.counterBonus * 100),
            charge: isCharge,
            chargeBonusPct: isCharge ? actor.stats.firstChargeBonusPct : 0,
            retaliation: totalRetalDamage,
            lifesteal: lifestealHeal,
            defReductionPct: Math.round(defReduction * 100),
            targetHpAfter: target.hp,
            targetMaxHp: target.maxHp,
            targetCountAfter: target.count,
            actorHpAfter: actor.hp,
            actorMaxHp: actor.maxHp,
            actorCountAfter: actor.count
          });
        }

        if (turn <= 8) {
          const sideTag = actor.sideKey === 'atk' ? '[' + attackerSide.name + ']' : '[' + defenderSide.name + ']';
          const tags = [];
          if (isCharge) tags.push('돌격!+' + actor.stats.firstChargeBonusPct + '%');
          if (isCounter) tags.push('상성+' + Math.round(actor.counterBonus * 100) + '%');
          if (isDouble) tags.push('더블');
          if (hadCrit) tags.push('치명타');
          if (hadBlock) tags.push('블럭');
          if (totalRetalDamage > 0) tags.push('반격!-' + totalRetalDamage.toLocaleString());
          if (defReduction >= 0.15) tags.push('방어-' + Math.round(defReduction * 100) + '%');
          if (lifestealHeal > 0) tags.push('흡혈+' + lifestealHeal);

          if (evadedAll) {
            turnNotes.push(sideTag + ' ' + actor.unitName + ' 공격 → ' + target.unitName + ' 회피!');
          } else {
            turnNotes.push(
              sideTag + ' ' + actor.unitName + ' → ' + target.unitName + ' ' +
              totalDamageDealt.toLocaleString() + ' 피해' +
              (tags.length ? ' (' + tags.join('/') + ')' : '')
            );
          }
        }
      }

      [atkSquads, defSquads].forEach(function (group) {
        PTE.Config.UNIT_ORDER.forEach(function (u) {
          const sq = group[u];
          if (sq.count > 0 && sq.stats.regenPct > 0) {
            const regen = Math.round(sq.maxHp * (sq.stats.regenPct / 100));
            sq.hp = Math.min(sq.maxHp, sq.hp + regen);
            sq.count = Math.min(sq.initialCount, Math.ceil(sq.hp / sq.unitHp));
          }
        });
      });

      if (turn <= 8 && turnNotes.length > 0) {
        log.push({ turn: turn, entries: turnNotes });
      }
    }

    const atkRemain = {
      infantry: atkSquads.infantry.count,
      cavalry: atkSquads.cavalry.count,
      archer: atkSquads.archer.count
    };
    const atkRemainHp = {
      infantry: atkSquads.infantry.hp,
      cavalry: atkSquads.cavalry.hp,
      archer: atkSquads.archer.hp
    };
    const defRemain = {
      infantry: defSquads.infantry.count,
      cavalry: defSquads.cavalry.count,
      archer: defSquads.archer.count
    };

    const atkTotalRem = getTotalTroops(atkRemain);
    const defTotalRem = getTotalTroops(defRemain);

    let won = false;
    if (atkTotalRem > 0 && defTotalRem === 0) {
      won = true;
    } else if (atkTotalRem > 0 && defTotalRem > 0) {
      const atkPctRem = atkTotalRem / Math.max(1, getTotalTroops(attackerSide.troops));
      const defPctRem = defTotalRem / Math.max(1, getTotalTroops(defenderSide.troops));
      won = atkPctRem > defPctRem;
    }

    return {
      won: won,
      turns: turn,
      attackerName: attackerSide.name,
      defenderName: defenderSide.name,
      attackerInitial: cloneTroops(attackerSide.troops),
      attackerRemaining: atkRemain,
      attackerRemainingHp: atkRemainHp,
      defenderInitial: cloneTroops(defenderSide.troops),
      defenderRemaining: defRemain,
      highlights: highlights,
      log: log,
      initialSnapshot: initialSnapshot,
      events: events
    };
  }

  // ========================
  // 5. 훈련소 / 연구소 / 대장간 액션
  // ========================

  function ensureActiveSeason(state) {
    if (state.isSpectator) {
      return { ok: false, msg: '관전 모드에서는 게임 행동을 수행할 수 없습니다.' };
    }
    if (!state.season.isPreseason && state.season.status !== 'active') {
      if (state.season.number === 1 && !state.season.pendingSettlement) {
        return { ok: false, msg: '제1시즌 개막 대기(오프시즌) 중입니다. 월요일 08:00(KST) 정식 개막을 기다려 주세요.' };
      }
      return { ok: false, msg: '현재 주말 정비기간(금 23:00 ~ 월 08:00 오프시즌)입니다. 월요일 08:00 새 시즌 개막을 기다려 주세요.' };
    }
    return null;
  }

  function upgradeBarracks(state, lordId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    if (!lord) return { ok: false, msg: '영주를 찾을 수 없습니다.' };
    if (lord.barracksLevel >= PTE.Config.BARRACKS_CONFIG.maxLevel) {
      return { ok: false, msg: '훈련소가 이미 최대 레벨입니다.' };
    }
    const cost = PTE.Config.BARRACKS_CONFIG.upgradeCost(lord.barracksLevel);
    if (lord.gold < cost) {
      return { ok: false, msg: '골드가 부족합니다. (' + cost.toLocaleString() + ' 골드 필요)' };
    }
    const wasFull = getTotalTroops(lord.troops) === getLordMaxTroops(lord);
    lord.gold -= cost;
    lord.barracksLevel += 1;

    if (wasFull) {
      lord.troops = distributeTroops(getLordMaxTroops(lord), lord.formationRatio);
    }
    return {
      ok: true,
      msg: '훈련소 Lv.' + lord.barracksLevel + ' 달성! (최대 병력 ' + getLordMaxTroops(lord) + '명)'
    };
  }

  function setFormationRatio(state, lordId, ratio) {
    const lord = state.lords[lordId];
    if (!lord) return { ok: false, msg: '영주 오류' };

    const inf = Math.max(0, Math.round(Number(ratio.infantry) || 0));
    const cav = Math.max(0, Math.round(Number(ratio.cavalry) || 0));
    const arc = Math.max(0, Math.round(Number(ratio.archer) || 0));
    const sum = inf + cav + arc;
    if (sum <= 0) return { ok: false, msg: '최소 1개 병종 이상을 편성해야 합니다.' };

    const nInf = Math.round((inf / sum) * 100);
    const nCav = Math.round((cav / sum) * 100);
    const nArc = Math.max(0, 100 - nInf - nCav);

    lord.formationRatio = { infantry: nInf, cavalry: nCav, archer: nArc };

    const curTotal = getTotalTroops(lord.troops);
    if (curTotal > 0) {
      lord.troops = distributeTroops(curTotal, lord.formationRatio);
    }
    return { ok: true, msg: '병력 편성이 적용되었습니다.' };
  }

  function rechargeTroops(state, lordId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    if (!lord) return { ok: false, msg: '영주 오류' };
    const maxT = getLordMaxTroops(lord);
    const curT = getTotalTroops(lord.troops);
    if (curT >= maxT) {
      return { ok: false, msg: '이미 최대 병력 상태입니다.' };
    }
    if (lord.dailyCharges <= 0) {
      return { ok: false, msg: '보유한 병력 충전권이 없습니다. 매일 오전 08:00(KST) 일괄 지급됩니다.' };
    }
    lord.dailyCharges -= 1;
    lord.troops = distributeTroops(maxT, lord.formationRatio);
    return {
      ok: true,
      msg: '병력을 최대치(' + maxT + '명)로 재충원했습니다. (남은 충전권: ' + lord.dailyCharges + '회)'
    };
  }

  function upgradeResearch(state, lordId, researchId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    const cfg = PTE.Config.RESEARCH_CONFIG[researchId];
    if (!lord || !cfg) return { ok: false, msg: '연구 항목 오류' };

    const curLv = lord.research[researchId] || 0;
    if (curLv >= cfg.maxLevel) {
      return { ok: false, msg: '이미 최대 단계에 도달한 연구입니다.' };
    }
    const cost = getResearchCost(state, researchId, curLv);
    if (lord.gold < cost) {
      return { ok: false, msg: '골드가 부족합니다. (' + cost.toLocaleString() + ' 골드 필요)' };
    }
    lord.gold -= cost;
    lord.research[researchId] = curLv + 1;

    if (researchId === 'dailyCharges') {
      const cap = getLordMaxStoredCharges(lord);
      lord.dailyCharges = Math.min(cap, lord.dailyCharges + 1);
    }

    return { ok: true, msg: cfg.name + ' Lv.' + (curLv + 1) + ' 연구 완료!' };
  }

  function upgradeForge(state, lordId, mineralId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    const mCfg = PTE.Config.MINERALS[mineralId];
    if (!lord || !mCfg) return { ok: false, msg: '광물 오류' };

    const curStage = lord.forgeStages[mineralId] || 0;
    if (curStage <= 0) return { ok: false, msg: '아직 해금되지 않은 광물 대장간입니다.' };
    if (curStage >= 5) return { ok: false, msg: '이미 5단계 최대치입니다. 다음 광물로 승급하세요.' };

    const cost = mCfg.forgeUpgradeCosts[curStage];
    if (lord.gold < cost) {
      return { ok: false, msg: '골드가 부족합니다. (' + cost.toLocaleString() + ' 골드 필요)' };
    }
    lord.gold -= cost;
    lord.forgeStages[mineralId] = curStage + 1;
    return { ok: true, msg: mCfg.name + ' 대장간 ' + (curStage + 1) + '단계 업그레이드 완료!' };
  }

  /**
   * 대장간 승급: 골드 비용 + 이전 광석 광산 20단계 돌파 완료 필수
   */
  function promoteForge(state, lordId, mineralId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    const mCfg = PTE.Config.MINERALS[mineralId];
    if (!lord || !mCfg || !mCfg.nextMineral) {
      return { ok: false, msg: '승급 가능한 다음 광물이 없습니다.' };
    }
    if ((lord.forgeStages[mineralId] || 0) < 5) {
      return { ok: false, msg: mCfg.name + ' 대장간 5단계를 먼저 달성해야 합니다.' };
    }
    if ((lord.mineCleared[mineralId] || 0) < 20) {
      return {
        ok: false,
        msg: mCfg.name + ' 광산 20단계를 먼저 돌파해야 ' + PTE.Config.MINERALS[mCfg.nextMineral].name + ' 대장간으로 승급할 수 있습니다! (현재 ' + (lord.mineCleared[mineralId] || 0) + '/20)'
      };
    }
    const nextId = mCfg.nextMineral;
    if ((lord.forgeStages[nextId] || 0) >= 1) {
      return { ok: false, msg: '이미 다음 광물 대장간이 해금되어 있습니다.' };
    }
    const cost = mCfg.promoteToNextCost;
    if (lord.gold < cost) {
      return { ok: false, msg: '승급 골드가 부족합니다. (' + cost.toLocaleString() + ' 골드 필요)' };
    }
    lord.gold -= cost;
    lord.forgeStages[nextId] = 1;
    return {
      ok: true,
      msg: PTE.Config.MINERALS[nextId].name + ' 대장간 1단계로 승급했습니다!'
    };
  }

  function getAutoSalvageSettings(state) {
    if (!state.settings) state.settings = PTE.State.normalizeSettings({});
    if (!state.settings.autoSalvage) {
      state.settings.autoSalvage = PTE.State.createDefaultAutoSalvage();
    }
    return state.settings.autoSalvage;
  }

  function syncSettingsToMyLord(state) {
    const me = getMyLord(state);
    if (me) {
      me.settings = PTE.State.normalizeSettings(state.settings);
    }
    PTE.State.saveLocalPrefs(state.settings);
  }

  function setAutoSalvageEnabled(state, enabled) {
    const cfg = getAutoSalvageSettings(state);
    cfg.enabled = !!enabled;
    syncSettingsToMyLord(state);
    return { ok: true, enabled: cfg.enabled, msg: '제작 시 하위 장비 자동 정리: ' + (cfg.enabled ? 'ON' : 'OFF') };
  }

  function setProtectTwoSubOptions(state, enabled) {
    const cfg = getAutoSalvageSettings(state);
    cfg.protectTwoSubOptions = !!enabled;
    syncSettingsToMyLord(state);
    return { ok: true, enabled: cfg.protectTwoSubOptions };
  }

  function toggleProtectedSubOption(state, subKey) {
    if (!PTE.Config.SUB_OPTIONS[subKey]) return { ok: false, msg: '알 수 없는 부가옵션입니다.' };
    const cfg = getAutoSalvageSettings(state);
    cfg.protectedSubOptions[subKey] = !cfg.protectedSubOptions[subKey];
    syncSettingsToMyLord(state);
    return { ok: true, key: subKey, enabled: cfg.protectedSubOptions[subKey] };
  }

  function computeItemBaseScore(item) {
    if (!item) return 0;
    const ms = getEffectiveItemMainStats(item);
    const atkScore = (ms.atk || 0) * 10;
    const hpScore = (ms.hp || 0) * 2.5;
    const defScore = (ms.def || 0) * 8;
    const blockScore = (ms.blockRate || 0) * 12;
    const spdScore = (ms.atkSpeed || 0) * 10;
    return Math.round(atkScore + hpScore + defScore + blockScore + spdScore);
  }

  function getItemProtectionReasons(item, autoSalvageCfg) {
    const reasons = [];
    if (!item || !autoSalvageCfg) return reasons;
    const subs = Array.isArray(item.subOptions) ? item.subOptions : [];
    if (autoSalvageCfg.protectTwoSubOptions && subs.length >= 2) {
      reasons.push('부가옵션 2줄');
    }
    if (autoSalvageCfg.protectedSubOptions) {
      subs.forEach(function (opt) {
        if (autoSalvageCfg.protectedSubOptions[opt.key] && PTE.Config.SUB_OPTIONS[opt.key]) {
          reasons.push(PTE.Config.SUB_OPTIONS[opt.key].name);
        }
      });
    }
    return reasons;
  }

  function evaluateItemAgainstEquipped(lord, item, autoSalvageCfg) {
    const equipped = lord && lord.equipment && lord.equipment[item.unitId]
      ? lord.equipment[item.unitId][item.slotId]
      : null;
    const itemBaseScore = computeItemBaseScore(item);
    const equippedBaseScore = equipped ? computeItemBaseScore(equipped) : 0;
    const isInferior = !!equipped && itemBaseScore < equippedBaseScore;
    const isSuperior = !equipped || itemBaseScore > equippedBaseScore;
    const protectionReasons = getItemProtectionReasons(item, autoSalvageCfg);
    const isProtected = isInferior && protectionReasons.length > 0;
    const shouldAutoSalvage = !!(autoSalvageCfg && autoSalvageCfg.enabled && isInferior && protectionReasons.length === 0);

    const curUnitPower = computeUnitStats(lord, item.unitId).unitPower;
    const nextUnitPower = computeUnitStats(lord, item.unitId, item).unitPower;

    return {
      equipped: equipped,
      itemBaseScore: itemBaseScore,
      equippedBaseScore: equippedBaseScore,
      baseScoreDiff: itemBaseScore - equippedBaseScore,
      unitPowerDelta: nextUnitPower - curUnitPower,
      isInferior: isInferior,
      isSuperior: isSuperior,
      isProtected: isProtected,
      protectionReasons: protectionReasons,
      shouldAutoSalvage: shouldAutoSalvage
    };
  }

  function craftEquipment(state, lordId, mineralId, unitId, slotId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const targetId = lordId || getMyLordId(state);
    const lord = state.lords[targetId];
    if (!lord) return { ok: false, msg: '영주를 찾을 수 없습니다.' };
    const stageNum = lord.forgeStages[mineralId] || 0;
    if (stageNum < 1) {
      return { ok: false, msg: '해당 광물 대장간이 아직 해금되지 않았습니다.' };
    }
    const oreCost = getCraftOreCost(lord, mineralId);
    if ((lord.ores[mineralId] || 0) < oreCost) {
      return {
        ok: false,
        msg: PTE.Config.MINERALS[mineralId].name + ' 광석이 부족합니다. (' + oreCost + '개 필요)'
      };
    }

    lord.ores[mineralId] -= oreCost;
    lord.stats.itemsCrafted += 1;
    const bonusLv = getCraftLevelBonus(lord);
    const masteryLv = (lord.research && lord.research.forgeMastery) || 0;
    const seasonPatch = getSeasonBalancePatch(state);
    const relicBonus = getLordRelicBonuses(lord);
    const item = generateEquipmentItem(mineralId, stageNum, unitId, slotId, bonusLv, masteryLv, seasonPatch, relicBonus);

    if (!Array.isArray(lord.inventory)) lord.inventory = [];
    const autoCfg = getAutoSalvageSettings(state);
    const evalInfo = evaluateItemAgainstEquipped(lord, item, autoCfg);

    if (evalInfo.shouldAutoSalvage) {
      const rate = getSalvageRefundRate(lord);
      const refund = Math.max(1, Math.round(oreCost * rate));
      lord.ores[mineralId] = (lord.ores[mineralId] || 0) + refund;
      return {
        ok: true,
        item: item,
        oreCost: oreCost,
        autoSalvaged: true,
        refundOre: refund,
        refundPct: Math.round(rate * 100),
        evalInfo: evalInfo,
        msg: '♻️ 하위 장비 자동 정리: ' + item.name + ' (Lv.' + item.level + ') 분해 → ' +
          PTE.Config.MINERALS[mineralId].name + ' 광석 +' + refund + '개 환급 (' + Math.round(rate * 100) + '%)'
      };
    }

    // 기존 pendingCraft가 있었다면 유실 방지를 위해 인벤토리에 보관
    if (state.pendingCraft) {
      lord.inventory.unshift(state.pendingCraft);
    }
    state.pendingCraft = item;
    lord.pendingCraft = item;
    const protectNotice = evalInfo.isProtected
      ? ' [🛡️ 보호됨: ' + evalInfo.protectionReasons.join(', ') + ']'
      : '';
    return {
      ok: true,
      item: item,
      oreCost: oreCost,
      autoSalvaged: false,
      evalInfo: evalInfo,
      msg: item.name + ' (Lv.' + item.level + ') 제작 완료!' + protectNotice
    };
  }

  function craftEquipmentBatch(state, lordId, mineralId, unitId, slotId, requestedCount) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const targetId = lordId || getMyLordId(state);
    const lord = state.lords[targetId];
    if (!lord) return { ok: false, msg: '영주 오류' };

    const stageNum = lord.forgeStages[mineralId] || 0;
    if (stageNum < 1) {
      return { ok: false, msg: '해당 광물 대장간이 아직 해금되지 않았습니다.' };
    }
    const oreCost = getCraftOreCost(lord, mineralId);
    const haveOre = Math.floor(lord.ores[mineralId] || 0);
    const affordable = Math.floor(haveOre / oreCost);
    if (affordable <= 0) {
      return {
        ok: false,
        msg: PTE.Config.MINERALS[mineralId].name + ' 광석이 부족합니다. (1회 제작 ' + oreCost + '개 필요)'
      };
    }

    const req = Math.max(1, Math.min(50, requestedCount || 10));
    const count = Math.min(req, affordable);
    const autoCfg = getAutoSalvageSettings(state);
    const bonusLv = getCraftLevelBonus(lord);
    const masteryLv = (lord.research && lord.research.forgeMastery) || 0;
    const seasonPatch = getSeasonBalancePatch(state);
    const relicBonus = getLordRelicBonuses(lord);
    const refundRate = getSalvageRefundRate(lord);
    if (!Array.isArray(lord.inventory)) lord.inventory = [];

    const keptEntries = [];
    let salvagedCount = 0;
    let totalRefundOre = 0;
    const totalOreSpent = count * oreCost;

    for (let i = 0; i < count; i++) {
      lord.ores[mineralId] -= oreCost;
      lord.stats.itemsCrafted += 1;
      const item = generateEquipmentItem(mineralId, stageNum, unitId, slotId, bonusLv, masteryLv, seasonPatch, relicBonus);
      const evalInfo = evaluateItemAgainstEquipped(lord, item, autoCfg);

      if (evalInfo.shouldAutoSalvage) {
        const refund = Math.max(1, Math.round(oreCost * refundRate));
        lord.ores[mineralId] = (lord.ores[mineralId] || 0) + refund;
        salvagedCount += 1;
        totalRefundOre += refund;
      } else {
        lord.inventory.unshift(item);
        keptEntries.push({
          item: item,
          evalInfo: evalInfo
        });
      }
    }

    // 상위 장비 → 동급 → 보호 보관 순으로 정렬
    keptEntries.sort(function (a, b) {
      const rankA = a.evalInfo.isSuperior ? 3 : (!a.evalInfo.isInferior ? 2 : (a.evalInfo.isProtected ? 1 : 0));
      const rankB = b.evalInfo.isSuperior ? 3 : (!b.evalInfo.isInferior ? 2 : (b.evalInfo.isProtected ? 1 : 0));
      if (rankB !== rankA) return rankB - rankA;
      if (b.evalInfo.itemBaseScore !== a.evalInfo.itemBaseScore) {
        return b.evalInfo.itemBaseScore - a.evalInfo.itemBaseScore;
      }
      return (b.item.subOptions ? b.item.subOptions.length : 0) - (a.item.subOptions ? a.item.subOptions.length : 0);
    });

    const mName = PTE.Config.MINERALS[mineralId].name;
    const batchReport = {
      mineralId: mineralId,
      mineralName: mName,
      unitId: unitId,
      slotId: slotId,
      requestedCount: req,
      craftedCount: count,
      oreSpent: totalOreSpent,
      keptEntries: keptEntries,
      salvagedCount: salvagedCount,
      totalRefundOre: totalRefundOre,
      refundPct: Math.round(refundRate * 100),
      autoSalvageEnabled: !!autoCfg.enabled
    };

    const msg = mName + ' 장비 ' + count + '회 연속 제작 완료! (보관 ' + keptEntries.length + '개 · 자동 정리 ' + salvagedCount + '개' +
      (totalRefundOre > 0 ? ' / 광석 +' + totalRefundOre + '개 환급' : '') + ')';

    return { ok: true, batchReport: batchReport, msg: msg };
  }

  function storePendingCraftToInventory(state) {
    const player = getMyLord(state);
    if (!player) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };
    const item = state.pendingCraft || player.pendingCraft;
    if (!item) return { ok: false, msg: '보관할 제작 장비가 없습니다.' };
    if (!Array.isArray(player.inventory)) player.inventory = [];
    player.inventory.unshift(item);
    state.pendingCraft = null;
    player.pendingCraft = null;
    return { ok: true, msg: item.name + ' (Lv.' + item.level + ')을(를) 인벤토리에 보관했습니다.' };
  }

  function equipInventoryItem(state, itemId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const player = getMyLord(state);
    if (!player || !Array.isArray(player.inventory)) return { ok: false, msg: '인벤토리가 비어 있습니다.' };

    const idx = player.inventory.findIndex(function (it) { return it.id === itemId; });
    if (idx === -1) return { ok: false, msg: '해당 장비를 인벤토리에서 찾을 수 없습니다.' };

    const item = player.inventory.splice(idx, 1)[0];
    const oldItem = player.equipment[item.unitId][item.slotId];
    player.equipment[item.unitId][item.slotId] = item;

    if (oldItem) {
      const autoCfg = getAutoSalvageSettings(state);
      const oldEval = evaluateItemAgainstEquipped(player, oldItem, autoCfg);
      if (oldEval.shouldAutoSalvage) {
        const rate = getSalvageRefundRate(player);
        const refund = Math.max(1, Math.round(getCraftOreCost(player, oldItem.mineral) * rate));
        player.ores[oldItem.mineral] = (player.ores[oldItem.mineral] || 0) + refund;
        return {
          ok: true,
          msg: item.name + ' (Lv.' + item.level + ') 장착 완료! 기존 장비 자동 분해 → ' +
            PTE.Config.MINERALS[oldItem.mineral].name + ' +' + refund + '개 환급'
        };
      }
      // 보호 옵션이 있거나 자동 정리 OFF면 기존 장착 장비를 안전하게 인벤토리에 보관
      player.inventory.unshift(oldItem);
      return {
        ok: true,
        msg: item.name + ' (Lv.' + item.level + ') 장착 완료! 기존 장비는 인벤토리에 안전 보관되었습니다.'
      };
    }

    return { ok: true, msg: item.name + ' (Lv.' + item.level + ') 장착 완료!' };
  }

  function salvageInventoryItem(state, itemId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const player = getMyLord(state);
    if (!player || !Array.isArray(player.inventory)) return { ok: false, msg: '인벤토리가 비어 있습니다.' };

    const idx = player.inventory.findIndex(function (it) { return it.id === itemId; });
    if (idx === -1) return { ok: false, msg: '해당 장비를 인벤토리에서 찾을 수 없습니다.' };

    const item = player.inventory[idx];
    if (item.locked) {
      return { ok: false, msg: '🔒 잠금(🔒) 상태인 장비는 분해할 수 없습니다. 잠금 해제 후 다시 시도하세요.' };
    }
    player.inventory.splice(idx, 1);
    const rate = getSalvageRefundRate(player);
    const refund = Math.max(1, Math.round(getCraftOreCost(player, item.mineral) * rate));
    player.ores[item.mineral] = (player.ores[item.mineral] || 0) + refund;

    return {
      ok: true,
      refundOre: refund,
      mineralId: item.mineral,
      msg: item.name + ' 분해 → ' + PTE.Config.MINERALS[item.mineral].name + ' 광석 +' + refund + '개 환급 (' + Math.round(rate * 100) + '%)'
    };
  }

  function toggleInventoryItemLock(state, itemId) {
    const player = getMyLord(state);
    if (!player || !Array.isArray(player.inventory)) return { ok: false, msg: '인벤토리가 비어 있습니다.' };
    const item = player.inventory.find(function (it) { return it.id === itemId; });
    if (!item) return { ok: false, msg: '해당 장비를 인벤토리에서 찾을 수 없습니다.' };
    item.locked = !item.locked;
    return {
      ok: true,
      locked: item.locked,
      msg: item.locked
        ? '🔒 ' + item.name + ' (Lv.' + item.level + ') 잠금 설정 완료 (일괄 분해 제외)'
        : '🔓 ' + item.name + ' (Lv.' + item.level + ') 잠금 해제 완료'
    };
  }

  /**
   * 인벤토리 일괄 분해 미리보기
   */
  function previewBulkSalvage(state, mode) {
    const player = getMyLord(state);
    if (!player) {
      return { mode: 'non_protected', totalInventoryCount: 0, targetCount: 0, lockedSkippedCount: 0, protectedSkippedCount: 0, keptCount: 0, refundByMineral: {}, totalRefundOre: 0, refundPct: 10, highestForgeTier: 0, highestForgeMineralName: '구리' };
    }
    const inv = Array.isArray(player.inventory) ? player.inventory : [];
    const autoCfg = getAutoSalvageSettings(state);
    const rate = getSalvageRefundRate(player);
    const highestTier = getHighestUnlockedForgeTier(player);
    const highestMineralId = PTE.Config.MINERAL_ORDER[highestTier] || 'copper';
    const useMode = mode === 'lower_tier' ? 'lower_tier' : 'non_protected';

    const refundByMineral = {};
    let targetCount = 0;
    let lockedSkippedCount = 0;
    let protectedSkippedCount = 0;
    let totalRefundOre = 0;

    inv.forEach(function (item) {
      if (item.locked) {
        lockedSkippedCount += 1;
        return;
      }
      const mCfg = PTE.Config.MINERALS[item.mineral];
      const itemTier = mCfg ? mCfg.tier : 0;

      if (useMode === 'lower_tier') {
        if (itemTier < highestTier) {
          const refund = Math.max(1, Math.round(getCraftOreCost(player, item.mineral) * rate));
          refundByMineral[item.mineral] = (refundByMineral[item.mineral] || 0) + refund;
          totalRefundOre += refund;
          targetCount += 1;
        }
        return;
      }

      const reasons = getItemProtectionReasons(item, autoCfg);
      if (reasons.length > 0) {
        protectedSkippedCount += 1;
        return;
      }
      const refund = Math.max(1, Math.round(getCraftOreCost(player, item.mineral) * rate));
      refundByMineral[item.mineral] = (refundByMineral[item.mineral] || 0) + refund;
      totalRefundOre += refund;
      targetCount += 1;
    });

    return {
      mode: useMode,
      totalInventoryCount: inv.length,
      targetCount: targetCount,
      lockedSkippedCount: lockedSkippedCount,
      protectedSkippedCount: protectedSkippedCount,
      keptCount: inv.length - targetCount,
      refundByMineral: refundByMineral,
      totalRefundOre: totalRefundOre,
      refundPct: Math.round(rate * 100),
      highestForgeTier: highestTier,
      highestForgeMineralName: PTE.Config.MINERALS[highestMineralId].name
    };
  }

  function executeBulkSalvage(state, mode) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;

    const player = getMyLord(state);
    if (!player) return { ok: false, msg: '영주 오류' };
    const inv = Array.isArray(player.inventory) ? player.inventory : [];
    const preview = previewBulkSalvage(state, mode);
    if (preview.targetCount <= 0) {
      return {
        ok: false,
        preview: preview,
        msg: preview.mode === 'lower_tier'
          ? '분해할 하위 티어 장비가 없습니다. (잠금 장비 제외)'
          : '분해할 대상 장비가 없습니다. (잠금 및 보호 필터 장비 제외)'
      };
    }

    const autoCfg = getAutoSalvageSettings(state);
    const highestTier = preview.highestForgeTier;
    const remaining = [];

    inv.forEach(function (item) {
      if (item.locked) {
        remaining.push(item);
        return;
      }
      const mCfg = PTE.Config.MINERALS[item.mineral];
      const itemTier = mCfg ? mCfg.tier : 0;

      if (preview.mode === 'lower_tier') {
        if (itemTier >= highestTier) remaining.push(item);
        return;
      }
      const reasons = getItemProtectionReasons(item, autoCfg);
      if (reasons.length > 0) {
        remaining.push(item);
      }
    });

    player.inventory = remaining;

    Object.keys(preview.refundByMineral).forEach(function (mId) {
      player.ores[mId] = (player.ores[mId] || 0) + preview.refundByMineral[mId];
    });

    const refundParts = PTE.Config.MINERAL_ORDER
      .filter(function (mId) { return preview.refundByMineral[mId] > 0; })
      .map(function (mId) { return PTE.Config.MINERALS[mId].name + ' +' + preview.refundByMineral[mId]; });

    const label = preview.mode === 'lower_tier' ? '하위 티어 장비 일괄 분해' : '보호 외 일괄 분해';
    return {
      ok: true,
      preview: preview,
      msg: '♻️ ' + label + ' 완료! (' + preview.targetCount + '개 분해 → ' + refundParts.join(', ') + ' 환급 · ' + preview.refundPct + '%)'
    };
  }

  function cleanInventoryInferior(state) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const player = getMyLord(state);
    if (!player || !Array.isArray(player.inventory) || player.inventory.length === 0) {
      return { ok: false, msg: '인벤토리에 정리할 장비가 없습니다.' };
    }

    const autoCfg = getAutoSalvageSettings(state);
    const rate = getSalvageRefundRate(player);
    const remaining = [];
    const refundByMineral = {};
    let salvagedCount = 0;
    let protectedKeptCount = 0;
    let totalRefundOre = 0;

    player.inventory.forEach(function (item) {
      if (item.locked) {
        protectedKeptCount += 1;
        remaining.push(item);
        return;
      }
      const evalInfo = evaluateItemAgainstEquipped(player, item, autoCfg);
      if (evalInfo.isInferior && evalInfo.protectionReasons.length === 0) {
        const refund = Math.max(1, Math.round(getCraftOreCost(player, item.mineral) * rate));
        player.ores[item.mineral] = (player.ores[item.mineral] || 0) + refund;
        refundByMineral[item.mineral] = (refundByMineral[item.mineral] || 0) + refund;
        totalRefundOre += refund;
        salvagedCount += 1;
      } else {
        if (evalInfo.isProtected) protectedKeptCount += 1;
        remaining.push(item);
      }
    });

    player.inventory = remaining;

    if (salvagedCount === 0) {
      const pMsg = protectedKeptCount > 0
        ? ' (잠금/보호 필터로 안전 보관 중인 장비 ' + protectedKeptCount + '개)'
        : '';
      return {
        ok: true,
        salvagedCount: 0,
        protectedKeptCount: protectedKeptCount,
        keptCount: remaining.length,
        refundByMineral: refundByMineral,
        totalRefundOre: 0,
        refundPct: Math.round(rate * 100),
        msg: '정리할 하위 장비가 없습니다.' + pMsg
      };
    }

    const refundParts = Object.keys(refundByMineral).map(function (mId) {
      return PTE.Config.MINERALS[mId].name + ' +' + refundByMineral[mId];
    });
    return {
      ok: true,
      salvagedCount: salvagedCount,
      protectedKeptCount: protectedKeptCount,
      keptCount: remaining.length,
      refundByMineral: refundByMineral,
      totalRefundOre: totalRefundOre,
      refundPct: Math.round(rate * 100),
      msg: '🧹 하위 장비 ' + salvagedCount + '개 일괄 정리 완료! 환급: ' + refundParts.join(', ') +
        (protectedKeptCount > 0 ? ' (잠금/보호 유지 ' + protectedKeptCount + '개)' : '')
    };
  }

  // ========================
  // 5-2. 불필요한 하위 광물 금화(골드) 판매
  // ========================

  function getOreSaleOverview(state, lordId) {
    const lord = state.lords[lordId || getMyLordId(state)];
    if (!lord) {
      return { highestForgeTier: 0, highestForgeMineralId: 'copper', highestForgeMineralName: '구리', rows: [], totalSellableOres: 0, totalSellableGold: 0, sellableMineralCount: 0 };
    }
    const highestTier = getHighestUnlockedForgeTier(lord);
    const highestMineralId = PTE.Config.MINERAL_ORDER[highestTier] || 'copper';
    const rows = [];
    let totalSellableOres = 0;
    let totalSellableGold = 0;
    let sellableMineralCount = 0;

    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      const mCfg = PTE.Config.MINERALS[mId];
      const owned = Math.floor(lord.ores[mId] || 0);
      const price = mCfg.sellGoldPerOre;
      const isSellable = mCfg.tier < highestTier && typeof price === 'number' && price > 0;
      const allGold = isSellable && owned > 0 ? Math.max(1, Math.round(owned * price)) : 0;
      const halfQty = owned >= 2 ? Math.floor(owned / 2) : (owned === 1 ? 1 : 0);
      const halfGold = isSellable && halfQty > 0 ? Math.max(1, Math.round(halfQty * price)) : 0;
      const lockReason = isSellable
        ? null
        : (mCfg.tier === highestTier ? '현재 대장간 티어 (실수 방지 잠금)' : '미해금 상위 티어');

      if (isSellable) {
        sellableMineralCount += 1;
        totalSellableOres += owned;
        totalSellableGold += allGold;
      }

      rows.push({
        mineralId: mId,
        mineralCfg: mCfg,
        owned: owned,
        pricePerOre: price,
        isSellable: isSellable,
        lockReason: lockReason,
        halfQty: halfQty,
        halfGold: halfGold,
        allGold: allGold
      });
    });

    return {
      highestForgeTier: highestTier,
      highestForgeMineralId: highestMineralId,
      highestForgeMineralName: PTE.Config.MINERALS[highestMineralId].name,
      rows: rows,
      totalSellableOres: totalSellableOres,
      totalSellableGold: totalSellableGold,
      sellableMineralCount: sellableMineralCount
    };
  }

  function sellLowerTierOre(state, lordId, mineralId, fraction) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    const mCfg = PTE.Config.MINERALS[mineralId];
    if (!lord || !mCfg) return { ok: false, msg: '광물 정보를 찾을 수 없습니다.' };

    const highestTier = getHighestUnlockedForgeTier(lord);
    if (mCfg.tier >= highestTier || typeof mCfg.sellGoldPerOre !== 'number') {
      return {
        ok: false,
        msg: '🔒 현재 진행 중이거나 상위 티어 광물(' + mCfg.name + ')은 실수 방지를 위해 판매할 수 없습니다!'
      };
    }

    const owned = Math.floor(lord.ores[mineralId] || 0);
    if (owned <= 0) {
      return { ok: false, msg: '판매할 ' + mCfg.name + ' 광석이 없습니다.' };
    }

    const frac = typeof fraction === 'number' ? clamp(fraction, 0.01, 1.0) : 1.0;
    const qty = frac < 1.0 ? (owned >= 2 ? Math.floor(owned * frac) : 1) : owned;
    const goldEarned = Math.max(1, Math.round(qty * mCfg.sellGoldPerOre));

    lord.ores[mineralId] = Math.max(0, (lord.ores[mineralId] || 0) - qty);
    lord.gold += goldEarned;

    return {
      ok: true,
      mineralId: mineralId,
      qtySold: qty,
      goldEarned: goldEarned,
      msg: '💰 ' + mCfg.name + ' 광석 ' + qty.toLocaleString() + '개 판매 완료 → +' + goldEarned.toLocaleString() + ' 골드 획득!'
    };
  }

  function sellAllLowerTierOres(state, lordId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    if (!lord) return { ok: false, msg: '영주 오류' };

    const overview = getOreSaleOverview(state, lord.id);
    if (overview.sellableMineralCount === 0) {
      return { ok: false, msg: '현재 대장간(' + overview.highestForgeMineralName + ')보다 낮은 판매 가능 하위 광물이 없습니다.' };
    }
    if (overview.totalSellableOres <= 0) {
      return { ok: false, msg: '판매할 수 있는 하위 광석 보유량이 없습니다.' };
    }

    let totalQty = 0;
    let totalGold = 0;
    const soldDetails = [];

    overview.rows.forEach(function (row) {
      if (!row.isSellable || row.owned <= 0) return;
      const qty = row.owned;
      const earned = Math.max(1, Math.round(qty * row.pricePerOre));
      lord.ores[row.mineralId] = Math.max(0, (lord.ores[row.mineralId] || 0) - qty);
      lord.gold += earned;
      totalQty += qty;
      totalGold += earned;
      soldDetails.push(row.mineralCfg.name + ' ' + qty.toLocaleString() + '개');
    });

    return {
      ok: true,
      totalQtySold: totalQty,
      totalGoldEarned: totalGold,
      soldDetails: soldDetails,
      msg: '💰 하위 광물 일괄 판매 완료! (' + soldDetails.join(', ') + ') → +' + totalGold.toLocaleString() + ' 골드 획득!'
    };
  }

  // ========================
  // 5-3. 하위 광물 정련(레어 재료 · 천장) · 시간제 탐험 · 제국 유물 · 부옵 재련 · 공성 공방
  // ========================

  function ensureExtendedLordFields(lord, nowMs) {
    if (!lord) return;
    if (!lord.rareMaterials) lord.rareMaterials = PTE.State.createEmptyRareMaterials();
    if (!lord.refinePity) lord.refinePity = PTE.State.createEmptyRefinePity();
    if (!lord.relics) lord.relics = PTE.State.createEmptyRelics();
    if (!Array.isArray(lord.relics.blueprints)) lord.relics.blueprints = [];
    if (!Array.isArray(lord.relics.owned)) lord.relics.owned = [];
    if (!Array.isArray(lord.relics.equipped)) lord.relics.equipped = [];
    if (!lord.expedition) lord.expedition = PTE.State.createEmptyExpedition();
    lord.siegeWorkshop = PTE.State.normalizeSiegeWorkshop(lord.siegeWorkshop, nowMs);
  }

  function getLowerTierMineralIds(lord) {
    const highestTier = getHighestUnlockedForgeTier(lord);
    return PTE.Config.MINERAL_ORDER.filter(function (mId) {
      return PTE.Config.MINERALS[mId].tier < highestTier;
    });
  }

  function getRareMaterialForMineral(mineralId) {
    const order = PTE.Config.RARE_MATERIAL_ORDER;
    for (let i = 0; i < order.length; i++) {
      const rm = PTE.Config.RARE_MATERIALS[order[i]];
      if (rm.sourceMinerals.indexOf(mineralId) !== -1) return rm;
    }
    return null;
  }

  /**
   * 하위 광물 통합 정련 → 레어 재료 획득 (해당 레어 재료의 모든 하위 광물을 동시 소모 · 실패 시 천장 게이지 누적 · 최대 100회 연속)
   */
  function refineLowerOreToMaterial(state, lordId, materialOrMineralId, tryCountRaw) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    if (!lord) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };
    ensureExtendedLordFields(lord, Date.now());

    const rm = PTE.Config.RARE_MATERIALS[materialOrMineralId] || getRareMaterialForMineral(materialOrMineralId);
    if (!rm) return { ok: false, msg: '레어 재료 정보를 찾을 수 없습니다.' };

    const highestTier = getHighestUnlockedForgeTier(lord);
    const lockedMins = rm.sourceMinerals.filter(function (mId) {
      return PTE.Config.MINERALS[mId].tier >= highestTier;
    });
    if (lockedMins.length > 0) {
      const needTierIdx = Math.max.apply(null, rm.sourceMinerals.map(function (mId) { return PTE.Config.MINERALS[mId].tier; })) + 1;
      const needMinName = PTE.Config.MINERALS[PTE.Config.MINERAL_ORDER[needTierIdx]]
        ? PTE.Config.MINERALS[PTE.Config.MINERAL_ORDER[needTierIdx]].name
        : '상위';
      return {
        ok: false,
        msg: '🔒 ' + rm.name + ' 정련은 ' + needMinName + ' 대장간 해금 후 하위 광물(' +
          rm.sourceMinerals.map(function (mId) { return PTE.Config.MINERALS[mId].name; }).join('+') +
          ')이 모두 확보되어야 가능합니다.'
      };
    }

    const reqCount = Math.max(1, Math.min(100, Math.floor(Number(tryCountRaw) || 1)));
    const orePerTry = rm.orePerTry;
    let affordable = Infinity;
    const lacking = [];
    rm.sourceMinerals.forEach(function (mId) {
      const have = Math.floor(lord.ores[mId] || 0);
      const can = Math.floor(have / orePerTry);
      if (can < affordable) affordable = can;
      if (have < orePerTry) {
        lacking.push(PTE.Config.MINERALS[mId].name + ' ' + have.toLocaleString() + '/' + orePerTry.toLocaleString());
      }
    });
    if (!isFinite(affordable) || affordable <= 0) {
      return { ok: false, msg: '하위 광석이 부족합니다: ' + lacking.join(', ') };
    }

    const runs = Math.min(reqCount, affordable);
    const relicBonus = getLordRelicBonuses(lord);
    const effRate = clamp(rm.baseSuccessRate + (relicBonus.refineSuccessBonusPct || 0) / 100, 0.05, 0.95);

    let gained = 0;
    let pityHits = 0;
    const spentPerMineral = runs * orePerTry;

    rm.sourceMinerals.forEach(function (mId) {
      lord.ores[mId] = Math.max(0, (lord.ores[mId] || 0) - spentPerMineral);
    });

    for (let i = 0; i < runs; i++) {
      const curPity = lord.refinePity[rm.id] || 0;
      if (curPity >= 100) {
        gained += 1;
        pityHits += 1;
        lord.rareMaterials[rm.id] = (lord.rareMaterials[rm.id] || 0) + 1;
        lord.refinePity[rm.id] = 0;
      } else if (Math.random() < effRate) {
        gained += 1;
        lord.rareMaterials[rm.id] = (lord.rareMaterials[rm.id] || 0) + 1;
        lord.refinePity[rm.id] = 0;
      } else {
        lord.refinePity[rm.id] = Math.min(100, curPity + rm.pityPerFail);
      }
    }

    const endPity = lord.refinePity[rm.id] || 0;
    const oreNames = rm.sourceMinerals.map(function (mId) { return PTE.Config.MINERALS[mId].name; }).join('+');
    const msg = gained > 0
      ? '✨ [' + oreNames + ' 각 ' + spentPerMineral.toLocaleString() + '개] ' + runs + '회 정련 → ' + rm.icon + ' ' + rm.name + ' +' + gained + '개 획득!' +
        (pityHits > 0 ? ' (천장 확정 ' + pityHits + '회 포함)' : '') + ' · 현재 천장 ' + endPity + '%'
      : '⚒️ [' + oreNames + ' 각 ' + spentPerMineral.toLocaleString() + '개] ' + runs + '회 정련 실패 — ' + rm.name + ' 천장 게이지 ' + endPity + '% 누적' +
        (endPity >= 100 ? ' (다음 정련 100% 확정!)' : '');

    return {
      ok: true,
      materialId: rm.id,
      runs: runs,
      spentPerMineral: spentPerMineral,
      gained: gained,
      pityHits: pityHits,
      pityPct: endPity,
      msg: msg
    };
  }

  /**
   * 시간제 탐험 원정 파견 (하위 광물 보급품 선택 지참 시 설계도 발견 확률 상승 · 철인의 동상 장착 시 시간 -20%)
   */
  function startExpedition(state, lordId, zoneId, supplyMineralId, supplyTierLevel, wallNowMs) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const lord = state.lords[lordId || getMyLordId(state)];
    const zone = PTE.Config.EXPEDITION_CONFIG.zones[zoneId];
    if (!lord || !zone) return { ok: false, msg: '탐험 구역 정보를 찾을 수 없습니다.' };
    ensureExtendedLordFields(lord, nowMs);

    if (lord.expedition.active) {
      return { ok: false, msg: '이미 탐험 원정대가 파견 중입니다. 완료 후 보상을 수령하세요.' };
    }

    const tierLv = Math.max(0, Math.min(3, Math.floor(Number(supplyTierLevel) || 0)));
    const supplySpec = PTE.Config.EXPEDITION_CONFIG.oreSupplyTiers[tierLv] || PTE.Config.EXPEDITION_CONFIG.oreSupplyTiers[0];
    let usedMineral = null;
    let usedQty = 0;
    let bonusProbPct = 0;

    if (supplySpec.oreCost > 0) {
      const mCfg = PTE.Config.MINERALS[supplyMineralId];
      const highestTier = getHighestUnlockedForgeTier(lord);
      if (!mCfg || mCfg.tier >= highestTier) {
        return { ok: false, msg: '보급품은 현재 대장간보다 낮은 하위 광물만 지참할 수 있습니다.' };
      }
      if ((lord.ores[supplyMineralId] || 0) < supplySpec.oreCost) {
        return { ok: false, msg: mCfg.name + ' 광석이 부족합니다. (' + supplySpec.oreCost + '개 필요)' };
      }
      lord.ores[supplyMineralId] = Math.max(0, (lord.ores[supplyMineralId] || 0) - supplySpec.oreCost);
      usedMineral = supplyMineralId;
      usedQty = supplySpec.oreCost;
      bonusProbPct = supplySpec.bonusPct;
    }

    const relicBonus = getLordRelicBonuses(lord);
    const timeRedPct = clamp(relicBonus.expeditionTimeReductionPct || 0, 0, 60);
    const effDurationSec = Math.max(300, Math.round(zone.durationSec * (1 - timeRedPct / 100)));
    const totalProbPct = Math.min(PTE.Config.EXPEDITION_CONFIG.maxBlueprintProbPct, zone.baseBlueprintProbPct + bonusProbPct);

    lord.expedition.active = {
      zoneId: zone.id,
      startedAtMs: nowMs,
      endsAtMs: nowMs + effDurationSec * 1000,
      durationSec: effDurationSec,
      totalProbPct: totalProbPct,
      supplyMineral: usedMineral,
      supplyQty: usedQty
    };

    const durMin = Math.round(effDurationSec / 60);
    const durLabel = Math.floor(durMin / 60) + '시간' + (durMin % 60 > 0 ? ' ' + (durMin % 60) + '분' : '');
    return {
      ok: true,
      expedition: lord.expedition.active,
      msg: '🧭 [' + zone.name + '] 원정 파견 완료! (소요 ' + durLabel + (timeRedPct > 0 ? ' · 유물 -' + timeRedPct + '%' : '') + ' · 설계도 확률 ' + totalProbPct + '%)'
    };
  }

  /**
   * 완료된 탐험 원정 보상 수령 (설계도 발견 또는 탐사 진척도 천장 누적 · 전체 설계도 확보 시 레어 재료 보너스)
   */
  function claimExpedition(state, lordId, wallNowMs) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const lord = state.lords[lordId || getMyLordId(state)];
    if (!lord) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };
    ensureExtendedLordFields(lord, nowMs);

    const active = lord.expedition.active;
    if (!active) return { ok: false, msg: '진행 중인 탐험 원정이 없습니다.' };
    if (nowMs < active.endsAtMs) {
      const remMin = Math.ceil((active.endsAtMs - nowMs) / 60000);
      return { ok: false, msg: '아직 원정대가 귀환 중입니다. (약 ' + remMin + '분 남음)' };
    }

    const zone = PTE.Config.EXPEDITION_CONFIG.zones[active.zoneId];
    const rewardGold = zone ? zone.rewardGold : 1200;
    lord.gold += rewardGold;
    lord.expedition.active = null;
    lord.expedition.completedCount = (lord.expedition.completedCount || 0) + 1;

    const missing = PTE.Config.RELICS_CONFIG.order.filter(function (rId) {
      return lord.relics.blueprints.indexOf(rId) === -1;
    });

    if (missing.length === 0) {
      // 모든 유물 설계도 보유 중이면 랜덤 레어 재료 1개 보너스
      const rmOrder = PTE.Config.RARE_MATERIAL_ORDER;
      const bonusMatId = rmOrder[Math.floor(Math.random() * rmOrder.length)];
      const bonusMat = PTE.Config.RARE_MATERIALS[bonusMatId];
      lord.rareMaterials[bonusMatId] = (lord.rareMaterials[bonusMatId] || 0) + 1;
      lord.expedition.progressPct = 0;
      return {
        ok: true,
        foundBlueprintId: null,
        bonusMaterialId: bonusMatId,
        rewardGold: rewardGold,
        msg: '🧭 원정 귀환! 모든 설계도를 보유 중이어서 ' + bonusMat.icon + ' ' + bonusMat.name + ' +1개 및 +' + rewardGold.toLocaleString() + 'G를 획득했습니다!'
      };
    }

    const failGain = zone ? zone.failProgressPct : 35;
    const nextProgress = (lord.expedition.progressPct || 0) + failGain;
    const guaranteedByPity = nextProgress >= 100;
    const rolledSuccess = Math.random() * 100 < (active.totalProbPct || 35);

    if (rolledSuccess || guaranteedByPity) {
      const pickedId = missing[Math.floor(Math.random() * missing.length)];
      const relicCfg = PTE.Config.RELICS_CONFIG.items[pickedId];
      lord.relics.blueprints.push(pickedId);
      lord.expedition.progressPct = 0;
      return {
        ok: true,
        foundBlueprintId: pickedId,
        guaranteedByPity: !rolledSuccess && guaranteedByPity,
        rewardGold: rewardGold,
        msg: '🎉 원정 대성공! ' + relicCfg.icon + ' [' + relicCfg.name + '] 설계도를 발견했습니다! (+' + rewardGold.toLocaleString() + 'G)'
      };
    }

    lord.expedition.progressPct = Math.min(100, nextProgress);
    return {
      ok: true,
      foundBlueprintId: null,
      progressPct: lord.expedition.progressPct,
      rewardGold: rewardGold,
      msg: '🧭 원정 귀환 (+' + rewardGold.toLocaleString() + 'G) — 설계도는 발견하지 못했으나 탐사 진척도가 ' + lord.expedition.progressPct + '%로 상승했습니다!'
    };
  }

  /**
   * 제국 유물 제작 (발견한 설계도 + 레어 재료 소모 · 시즌 한정)
   */
  function craftRelic(state, lordId, relicId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    const cfg = PTE.Config.RELICS_CONFIG.items[relicId];
    if (!lord || !cfg) return { ok: false, msg: '유물 정보를 찾을 수 없습니다.' };
    ensureExtendedLordFields(lord, Date.now());

    if (lord.relics.blueprints.indexOf(relicId) === -1) {
      return { ok: false, msg: '아직 [' + cfg.name + '] 설계도를 탐험으로 발견하지 못했습니다.' };
    }
    if (lord.relics.owned.indexOf(relicId) !== -1) {
      return { ok: false, msg: '이미 제작 완료한 유물입니다.' };
    }

    const missingParts = [];
    Object.keys(cfg.cost || {}).forEach(function (rmId) {
      const need = cfg.cost[rmId] || 0;
      const have = lord.rareMaterials[rmId] || 0;
      if (have < need) {
        missingParts.push(PTE.Config.RARE_MATERIALS[rmId].name + ' ' + have + '/' + need);
      }
    });
    if (missingParts.length > 0) {
      return { ok: false, msg: '레어 재료가 부족합니다: ' + missingParts.join(', ') };
    }

    Object.keys(cfg.cost || {}).forEach(function (rmId) {
      lord.rareMaterials[rmId] = Math.max(0, (lord.rareMaterials[rmId] || 0) - (cfg.cost[rmId] || 0));
    });
    lord.relics.owned.push(relicId);
    let autoEquipped = false;
    if (lord.relics.equipped.length < PTE.Config.RELICS_CONFIG.maxEquipped) {
      lord.relics.equipped.push(relicId);
      autoEquipped = true;
    }

    return {
      ok: true,
      relicId: relicId,
      autoEquipped: autoEquipped,
      msg: '🏛️ ' + cfg.icon + ' [' + cfg.name + '] 유물 제작 완료!' + (autoEquipped ? ' (자동 장착됨)' : '')
    };
  }

  /**
   * 제국 유물 장착 / 해제 토글 (최대 2슬롯)
   */
  function toggleEquipRelic(state, lordId, relicId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    const cfg = PTE.Config.RELICS_CONFIG.items[relicId];
    if (!lord || !cfg) return { ok: false, msg: '유물 정보를 찾을 수 없습니다.' };
    ensureExtendedLordFields(lord, Date.now());

    if (lord.relics.owned.indexOf(relicId) === -1) {
      return { ok: false, msg: '보유 중인 유물만 장착할 수 있습니다.' };
    }
    const idx = lord.relics.equipped.indexOf(relicId);
    if (idx !== -1) {
      lord.relics.equipped.splice(idx, 1);
      return { ok: true, equipped: false, msg: cfg.icon + ' [' + cfg.name + '] 장착을 해제했습니다.' };
    }
    if (lord.relics.equipped.length >= PTE.Config.RELICS_CONFIG.maxEquipped) {
      return { ok: false, msg: '유물은 최대 ' + PTE.Config.RELICS_CONFIG.maxEquipped + '개까지만 동시 장착할 수 있습니다. 기존 유물을 먼저 해제하세요.' };
    }
    lord.relics.equipped.push(relicId);
    return { ok: true, equipped: true, msg: '✨ ' + cfg.icon + ' [' + cfg.name + '] 유물을 장착했습니다!' };
  }

  /**
   * 종결 장비 부가옵션 재련 미리보기:
   * - 대상 장비 티어 미만의 모든 하위 광물을 함께 소모
   * - 전투 영향력 기반 가중치 × 현재 수치 진행도 보정 적용
   * - 최대 수치(SUB_OPTIONS[key].max) 절대 초과 불가
   */
  function getSubOptionRefinePreview(lord, item, subOptIndex) {
    if (!lord || !item || !Array.isArray(item.subOptions) || !item.subOptions[subOptIndex]) {
      return { ok: false, reason: '재련할 부가옵션이 없습니다.' };
    }
    const mCfg = PTE.Config.MINERALS[item.mineral];
    if (!mCfg || mCfg.tier <= 0) {
      return { ok: false, reason: '구리 장비는 하위 광물이 없어 부가옵션 재련이 불가합니다. (청동 장비 이상 가능)' };
    }

    const opt = item.subOptions[subOptIndex];
    const def = PTE.Config.SUB_OPTIONS[opt.key];
    const rCfg = PTE.Config.REFINE_SUBOPT_CONFIG;
    const spec = rCfg.optionSpecs[opt.key];
    if (!def || !spec) return { ok: false, reason: '알 수 없는 부가옵션입니다.' };

    const isMaxed = opt.value >= def.max - 1e-6;
    const nextValue = Math.min(def.max, +(opt.value + spec.step).toFixed(2));
    const actualGain = +(nextValue - opt.value).toFixed(2);
    const ratio = clamp((opt.value - def.min) / Math.max(0.1, def.max - def.min), 0, 1);
    const progressMult = 1 + ratio * 0.35; // 최대치에 가까워질수록 1.0x -> 1.35x
    const basePerMineral = rCfg.tierBasePerMineral[item.mineral] || 100;
    const qtyPerMineral = Math.max(10, Math.round(basePerMineral * spec.weight * progressMult));

    const lowerMinerals = PTE.Config.MINERAL_ORDER.filter(function (id) {
      return PTE.Config.MINERALS[id].tier < mCfg.tier;
    });

    const costs = {};
    let canAfford = !isMaxed;
    lowerMinerals.forEach(function (lmId) {
      costs[lmId] = qtyPerMineral;
      if (Math.floor(lord.ores[lmId] || 0) < qtyPerMineral) {
        canAfford = false;
      }
    });

    return {
      ok: true,
      key: opt.key,
      name: def.name,
      unit: def.unit,
      currentValue: opt.value,
      maxValue: def.max,
      nextValue: nextValue,
      actualGain: actualGain,
      isMaxed: isMaxed,
      weight: spec.weight,
      lowerMinerals: lowerMinerals,
      costs: costs,
      qtyPerMineral: qtyPerMineral,
      canAfford: canAfford
    };
  }

  /**
   * 종결 장비 부가옵션 재련 실행
   */
  function refineEquipmentSubOption(state, lordId, source, targetRef, subOptIndex) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId || getMyLordId(state)];
    if (!lord) return { ok: false, msg: '영주 정보를 찾을 수 없습니다.' };

    let item = null;
    if (source === 'equipped' && targetRef && targetRef.unitId && targetRef.slotId) {
      item = lord.equipment && lord.equipment[targetRef.unitId] ? lord.equipment[targetRef.unitId][targetRef.slotId] : null;
    } else if (source === 'inventory' && targetRef && targetRef.itemId) {
      item = (lord.inventory || []).find(function (it) { return it.id === targetRef.itemId; }) || null;
    }
    if (!item) return { ok: false, msg: '대상 장비를 찾을 수 없습니다.' };

    const preview = getSubOptionRefinePreview(lord, item, subOptIndex);
    if (!preview.ok) return { ok: false, msg: preview.reason };
    if (preview.isMaxed) return { ok: false, msg: '이미 최대 수치(' + preview.maxValue + preview.unit + ')에 도달한 옵션입니다!' };
    if (!preview.canAfford) {
      const lacks = preview.lowerMinerals
        .filter(function (lmId) { return Math.floor(lord.ores[lmId] || 0) < preview.costs[lmId]; })
        .map(function (lmId) { return PTE.Config.MINERALS[lmId].name + ' ' + Math.floor(lord.ores[lmId] || 0) + '/' + preview.costs[lmId]; });
      return { ok: false, msg: '하위 광물이 부족합니다: ' + lacks.join(', ') };
    }

    preview.lowerMinerals.forEach(function (lmId) {
      lord.ores[lmId] = Math.max(0, (lord.ores[lmId] || 0) - preview.costs[lmId]);
    });

    const opt = item.subOptions[subOptIndex];
    const beforeVal = opt.value;
    opt.value = preview.nextValue;

    return {
      ok: true,
      item: item,
      beforeValue: beforeVal,
      afterValue: opt.value,
      isMaxed: opt.value >= preview.maxValue - 1e-6,
      msg: '✨ [' + item.name + '] ' + preview.name + ' 재련 완료! ' +
        beforeVal + preview.unit + ' → ' + opt.value + preview.unit +
        (opt.value >= preview.maxValue - 1e-6 ? ' (MAX 달성!)' : '')
    };
  }

  /**
   * 공성 공방(투석기 30분 / 성벽 보강재 10분) 당일 만료 동기화
   */
  function syncSiegeWorkshopDaily(lord, wallNowMs) {
    if (!lord) return null;
    const nowMs = typeof wallNowMs === 'number' ? wallNowMs : Date.now();
    lord.siegeWorkshop = PTE.State.normalizeSiegeWorkshop(lord.siegeWorkshop, nowMs);
    return lord.siegeWorkshop;
  }

  function isCastleWallReinforced(state, castleId, wallNowMs) {
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const rt = state && state.castles ? state.castles[castleId] : null;
    if (!rt || !rt.ownerId || !rt.wallReinforcement) return false;
    const today = PTE.Config.getKstDateKey(nowMs);
    return rt.wallReinforcement.ownerId === rt.ownerId && rt.wallReinforcement.validDateKey === today;
  }

  function startSiegeWorkshopCraft(state, lordId, itemType, mineralId, wallNowMs) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const lord = state.lords[lordId || getMyLordId(state)];
    const cfg = PTE.Config.SIEGE_WORKSHOP_CONFIG[itemType];
    const mCfg = PTE.Config.MINERALS[mineralId];
    if (!lord || !cfg || !mCfg) return { ok: false, msg: '제작 정보를 찾을 수 없습니다.' };

    const ws = syncSiegeWorkshopDaily(lord, nowMs);
    const highestTier = getHighestUnlockedForgeTier(lord);
    if (mCfg.tier >= highestTier) {
      return { ok: false, msg: '🔒 현재 진행 중이거나 상위 티어 광물(' + mCfg.name + ')은 사용할 수 없습니다. 상위 대장간 해금 후 하위 광물로 제작하세요.' };
    }
    if (ws.crafting[itemType]) {
      return { ok: false, msg: cfg.name + ' 제작이 이미 진행 중입니다. 완료 후 수령하세요.' };
    }
    if ((ws.stock[itemType] || 0) >= cfg.maxDailyStock) {
      return { ok: false, msg: '오늘 보유 가능한 ' + cfg.name + ' 최대 수량(' + cfg.maxDailyStock + '개)에 도달했습니다.' };
    }
    if ((lord.ores[mineralId] || 0) < cfg.oreCost) {
      return { ok: false, msg: mCfg.name + ' 광석이 부족합니다. (' + cfg.oreCost + '개 필요)' };
    }

    const today = PTE.Config.getKstDateKey(nowMs);
    lord.ores[mineralId] = Math.max(0, (lord.ores[mineralId] || 0) - cfg.oreCost);
    ws.crafting[itemType] = {
      itemType: itemType,
      mineralId: mineralId,
      dateKey: today,
      startedAtMs: nowMs,
      endsAtMs: nowMs + cfg.craftDurationSec * 1000
    };

    const mins = Math.round(cfg.craftDurationSec / 60);
    return {
      ok: true,
      crafting: ws.crafting[itemType],
      msg: cfg.icon + ' ' + cfg.name + ' 제작 시작! (' + mCfg.name + ' ' + cfg.oreCost + '개 소모 · ' + mins + '분 소요 · 오늘 23:59까지 사용 가능)'
    };
  }

  function claimSiegeWorkshopCraft(state, lordId, itemType, wallNowMs) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const lord = state.lords[lordId || getMyLordId(state)];
    const cfg = PTE.Config.SIEGE_WORKSHOP_CONFIG[itemType];
    if (!lord || !cfg) return { ok: false, msg: '제작 정보를 찾을 수 없습니다.' };

    const ws = syncSiegeWorkshopDaily(lord, nowMs);
    const job = ws.crafting[itemType];
    if (!job) {
      return { ok: false, msg: '수령할 ' + cfg.name + ' 제작 건이 없습니다. (날짜가 지나 만료되었을 수 있습니다.)' };
    }
    if (nowMs < job.endsAtMs) {
      const remSec = Math.ceil((job.endsAtMs - nowMs) / 1000);
      return { ok: false, msg: '아직 제작 중입니다. (' + Math.ceil(remSec / 60) + '분 남음)' };
    }
    ws.crafting[itemType] = null;
    ws.stock[itemType] = Math.min(cfg.maxDailyStock, (ws.stock[itemType] || 0) + 1);

    return {
      ok: true,
      stock: ws.stock[itemType],
      msg: cfg.icon + ' ' + cfg.name + ' 1개 수령 완료! (당일 보유 ' + ws.stock[itemType] + '개 · 오늘 23:59까지 사용 가능)'
    };
  }

  function installWallReinforcement(state, lordId, castleId, wallNowMs) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const lord = state.lords[lordId || getMyLordId(state)];
    const cfg = getCastleConfig(castleId);
    const rt = state && state.castles ? state.castles[castleId] : null;
    if (!lord || !cfg || !rt) return { ok: false, msg: '대상 성 정보를 찾을 수 없습니다.' };
    if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) {
      return { ok: false, msg: '본성에는 성벽 보강재를 설치할 수 없습니다.' };
    }
    if (rt.ownerId !== lord.id) {
      return { ok: false, msg: '아군이 점령 중인 성에만 성벽 보강재를 설치할 수 있습니다.' };
    }
    if (isCastleWallReinforced(state, castleId, nowMs)) {
      return { ok: false, msg: '이미 오늘 성벽 보강재가 설치된 성입니다! (성당 1중첩)' };
    }
    const ws = syncSiegeWorkshopDaily(lord, nowMs);
    if ((ws.stock.wall_reinforce || 0) <= 0) {
      return { ok: false, msg: '당일 제작한 성벽 보강재가 없습니다! [대장간 → 공성 공방]에서 제작(10분)하세요.' };
    }

    const today = PTE.Config.getKstDateKey(nowMs);
    ws.stock.wall_reinforce -= 1;
    rt.wallReinforcement = {
      ownerId: lord.id,
      installedAtMs: nowMs,
      validDateKey: today
    };

    return {
      ok: true,
      wallReinforcement: rt.wallReinforcement,
      remainingStock: ws.stock.wall_reinforce,
      msg: '🧱 [' + getCastleName(state, castleId) + '] 성벽 보강재 설치 완료! (오늘 23:59까지 방어전 1회 발동: 체력 +55% · 방어력 +35% · 투석기 포격 방어)'
    };
  }

  function hasReadyWorkshopOrExpedition(lord, wallNowMs) {
    if (!lord) return false;
    const nowMs = typeof wallNowMs === 'number' ? wallNowMs : Date.now();
    if (lord.expedition && lord.expedition.active && nowMs >= lord.expedition.active.endsAtMs) {
      return true;
    }
    const ws = lord.siegeWorkshop;
    const today = PTE.Config.getKstDateKey(nowMs);
    if (ws && ws.dateKey === today && ws.crafting) {
      if (ws.crafting.catapult && nowMs >= ws.crafting.catapult.endsAtMs) return true;
      if (ws.crafting.wall_reinforce && nowMs >= ws.crafting.wall_reinforce.endsAtMs) return true;
    }
    return false;
  }

  function equipPendingCraft(state) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const player = getMyLord(state);
    if (!player) return { ok: false, msg: '영주 오류' };
    const item = state.pendingCraft || player.pendingCraft;
    if (!item) return { ok: false, msg: '장착할 제작 장비가 없습니다.' };
    const oldItem = player.equipment[item.unitId][item.slotId];
    player.equipment[item.unitId][item.slotId] = item;
    state.pendingCraft = null;
    player.pendingCraft = null;

    if (oldItem) {
      if (!Array.isArray(player.inventory)) player.inventory = [];
      const autoCfg = getAutoSalvageSettings(state);
      const oldEval = evaluateItemAgainstEquipped(player, oldItem, autoCfg);
      if (oldEval.shouldAutoSalvage) {
        const rate = getSalvageRefundRate(player);
        const refund = Math.max(1, Math.round(getCraftOreCost(player, oldItem.mineral) * rate));
        player.ores[oldItem.mineral] = (player.ores[oldItem.mineral] || 0) + refund;
        return {
          ok: true,
          msg: item.name + ' (Lv.' + item.level + ') 장착 완료! 기존 장비 자동 분해로 ' +
            PTE.Config.MINERALS[oldItem.mineral].name + ' 광석 +' + refund + '개 환급 (' + Math.round(rate * 100) + '%)'
        };
      }
      player.inventory.unshift(oldItem);
      return {
        ok: true,
        msg: item.name + ' (Lv.' + item.level + ') 장착 완료! 기존 장비는 인벤토리에 안전 보관되었습니다.'
      };
    }

    return { ok: true, msg: item.name + ' (Lv.' + item.level + ') 장착 완료!' };
  }

  function salvagePendingCraft(state) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const player = getMyLord(state);
    if (!player) return { ok: false, msg: '영주 오류' };
    const item = state.pendingCraft || player.pendingCraft;
    if (!item) return { ok: false, msg: '분해할 장비가 없습니다.' };
    const rate = getSalvageRefundRate(player);
    const refund = Math.max(1, Math.round(getCraftOreCost(player, item.mineral) * rate));
    player.ores[item.mineral] = (player.ores[item.mineral] || 0) + refund;
    state.pendingCraft = null;
    player.pendingCraft = null;
    return {
      ok: true,
      msg: '장비를 분해해 ' + PTE.Config.MINERALS[item.mineral].name + ' 광석 ' + refund + '개(' + Math.round(rate * 100) + '%)를 환급받았습니다.'
    };
  }

  // ========================
  // 6. 무한 광산 160층 연속 도전 (행군 보급술 체력 회복 반영)
  // ========================

  function challengeMine(state, lordId) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;
    const lord = state.lords[lordId];
    if (!lord) return { ok: false, msg: '영주 오류' };

    const startTroopsTotal = getTotalTroops(lord.troops);
    if (startTroopsTotal <= 0) {
      return {
        ok: false,
        msg: '보유 병력이 전멸 상태입니다! 훈련소에서 병력을 충전한 뒤 다시 도전하세요.'
      };
    }

    const maxGlobal = PTE.Config.MINE_STAGES.length; // 160
    const startGlobal = getNextMineGlobalStage(lord);
    if (startGlobal > maxGlobal) {
      return { ok: false, msg: '오리하르콘 20단계(160층)까지 모든 광산 섹터를 정복했습니다!' };
    }

    const playerStats = computeAllUnitStats(lord, state);
    const counterBonus = getLordCounterBonus(lord);
    const marchSupplyLv = (lord.research && lord.research.marchSupply) || 0;
    const relicMarchBonus = getLordRelicBonuses(lord).marchSupplyBonusPct || 0;
    const supplyHealPct = marchSupplyLv * 3 + relicMarchBonus; // 3% ~ 15% (+유물)

    const recordEvents = true;
    const atkLabel = formatLordLabel(state, lord, true);
    const initialRunTroops = cloneTroops(lord.troops);
    let currentTroops = cloneTroops(lord.troops);
    let currentHp = {
      infantry: currentTroops.infantry * playerStats.infantry.hp,
      cavalry: currentTroops.cavalry * playerStats.cavalry.hp,
      archer: currentTroops.archer * playerStats.archer.hp
    };
    const initialRunMaxHp = Object.assign({}, currentHp);

    const stageResults = [];
    let totalGoldEarned = 0;
    let clearedCount = 0;
    let stoppedAt = null;

    for (let g = startGlobal; g <= maxGlobal; g++) {
      const stageCfg = PTE.Config.MINE_STAGES[g - 1];
      const enemyTroops = distributeTroops(stageCfg.troops, stageCfg.ratio);
      const enemyStats = buildSyntheticUnitStats(
        stageCfg.equipTier,
        stageCfg.equipLevel,
        stageCfg.subOptPower,
        stageCfg.equipRatio
      );

      const res = simulateBattle(
        {
          name: atkLabel,
          troops: currentTroops,
          currentHp: currentHp,
          stats: playerStats,
          counterBonus: counterBonus
        },
        { name: stageCfg.name, troops: enemyTroops, stats: enemyStats },
        recordEvents
      );

      currentTroops = cloneTroops(res.attackerRemaining);
      currentHp = Object.assign({}, res.attackerRemainingHp);

      let supplyRecoveredTroops = 0;
      if (res.won) {
        clearedCount++;
        lord.mineCleared[stageCfg.mineral] = Math.max(
          lord.mineCleared[stageCfg.mineral] || 0,
          stageCfg.stage
        );
        lord.gold += stageCfg.firstClearGold;
        totalGoldEarned += stageCfg.firstClearGold;
        lord.stats.battlesWon += 1;

        // 행군 보급술: 단계 돌파 시 살아남은 병력 체력 3%~15% 회복
        if (supplyHealPct > 0 && getTotalTroops(currentTroops) > 0) {
          const beforeTotal = getTotalTroops(currentTroops);
          PTE.Config.UNIT_ORDER.forEach(function (u) {
            if (currentHp[u] > 0 && initialRunMaxHp[u] > 0) {
              const healAmt = Math.round(initialRunMaxHp[u] * (supplyHealPct / 100));
              currentHp[u] = Math.min(initialRunMaxHp[u], currentHp[u] + healAmt);
              currentTroops[u] = Math.min(initialRunTroops[u], Math.ceil(currentHp[u] / playerStats[u].hp));
            }
          });
          supplyRecoveredTroops = Math.max(0, getTotalTroops(currentTroops) - beforeTotal);
        }

        stageResults.push({
          stageCfg: stageCfg,
          result: res,
          supplyHealPct: supplyHealPct,
          supplyRecoveredTroops: supplyRecoveredTroops
        });

        if (getTotalTroops(currentTroops) <= 0) {
          stoppedAt = stageCfg.name + ' 돌파 직후 전멸';
          break;
        }
      } else {
        lord.stats.battlesLost += 1;
        stageResults.push({
          stageCfg: stageCfg,
          result: res,
          supplyHealPct: 0,
          supplyRecoveredTroops: 0
        });
        stoppedAt = stageCfg.name;
        break;
      }
    }

    lord.troops = currentTroops;

    const report = {
      kind: 'mine',
      title: '무한 광산 연속 토벌 결과',
      attackerLabel: atkLabel,
      startStageName: PTE.Config.MINE_STAGES[startGlobal - 1].name,
      clearedCount: clearedCount,
      totalGoldEarned: totalGoldEarned,
      stoppedAt: stoppedAt,
      remainingTroops: cloneTroops(currentTroops),
      stageResults: stageResults,
      newMiningRates: getMiningRatesPerMin(lord, state)
    };

    let logEntry = null;
    state.lastReport = report;
    if (clearedCount > 0) {
      logEntry = addChronicle(
        state,
        'mine',
        atkLabel + '이(가) 무한 광산에서 ' + clearedCount + '개 단계를 연속 돌파했습니다!'
      );
    }

    return { ok: true, report: report, logEntry: logEntry };
  }

  // ========================
  // 7. 대륙 영토 공성전 (정찰망 · 전리품 약탈 · 성벽 보호막 · 수비 총량 확장)
  // ========================

  function getCastleDefenderSide(state, castleId) {
    const cfg = getCastleConfig(castleId);
    const runtime = state.castles[castleId];
    if (!cfg || !runtime) return null;
    const castleName = getCastleName(state, castleId);

    if (!runtime.ownerId) {
      const subPower = typeof cfg.neutralSubPower === 'number'
        ? cfg.neutralSubPower
        : (cfg.type === 'grand' ? 0.45 : 0.12);
      const equipRatio = typeof cfg.neutralEquipRatio === 'number'
        ? cfg.neutralEquipRatio
        : 1.0;
      return {
        isNeutral: true,
        isStarterSmall: !!cfg.isStarterSmall,
        ownerId: null,
        name: castleName + (cfg.isStarterSmall ? ' 입문 수비대' : ' 중립 수비대'),
        troops: distributeTroops(cfg.neutralTroops, cfg.neutralRatio),
        stats: buildSyntheticUnitStats(cfg.neutralTier, cfg.neutralLevel, subPower, equipRatio),
        counterBonus: PTE.Config.COMBAT_RULES.counterBonus
      };
    }

    const owner = state.lords[runtime.ownerId];
    recoverCastleGarrison(state, castleId, state.season.elapsedSeconds);
    const g = ensureCastleGarrisonObject(state, castleId);
    const garrisonTroops = cloneTroops(g.current);
    const ownerLabel = formatLordLabel(state, owner, true);

    return {
      isNeutral: false,
      ownerId: owner.id,
      name: ownerLabel + ' 주둔군',
      troops: garrisonTroops,
      targetTroops: cloneTroops(g.target),
      stats: computeAllUnitStats(owner, state),
      counterBonus: getLordCounterBonus(owner)
    };
  }

  /**
   * 정찰망 구축 연구 레벨에 따른 적 성 수비 병종 공개 정보
   */
  function getCastleScoutIntel(state, castleId, viewerId) {
    const rt = state.castles[castleId];
    const defSide = getCastleDefenderSide(state, castleId);
    if (!rt || !defSide) return null;

    const total = Math.max(1, getTotalTroops(defSide.troops));
    const exactRatios = {
      infantry: Math.round((defSide.troops.infantry / total) * 100),
      cavalry: Math.round((defSide.troops.cavalry / total) * 100),
      archer: Math.max(0, 100 - Math.round((defSide.troops.infantry / total) * 100) - Math.round((defSide.troops.cavalry / total) * 100))
    };

    // 내 소유 성이면 항상 완전 공개
    if (rt.ownerId === viewerId) {
      return { mode: 'exact', scoutLv: 5, defSide: defSide, exactRatios: exactRatios };
    }

    const viewer = state.lords[viewerId];
    const lv = (viewer && viewer.research && viewer.research.scoutNetwork) || 0;

    if (lv <= 0) {
      return { mode: 'none', scoutLv: 0, defSide: defSide };
    }
    if (lv <= 2) {
      // 주력 병종 1종만 공개
      let primary = 'infantry';
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        if (defSide.troops[u] > defSide.troops[primary]) primary = u;
      });
      return { mode: 'primary', scoutLv: lv, primaryUnit: primary, defSide: defSide };
    }
    if (lv <= 4) {
      // 대략적 비율 (10% 단위 반올림)
      const approx = {
        infantry: Math.round(exactRatios.infantry / 10) * 10,
        cavalry: Math.round(exactRatios.cavalry / 10) * 10,
        archer: Math.round(exactRatios.archer / 10) * 10
      };
      return { mode: 'approx', scoutLv: lv, approxRatios: approx, defSide: defSide };
    }
    return { mode: 'exact', scoutLv: 5, exactRatios: exactRatios, defSide: defSide };
  }

  function computeSidePower(side) {
    let total = 0;
    PTE.Config.UNIT_ORDER.forEach(function (u) {
      total += (side.troops[u] || 0) * side.stats[u].unitPower;
    });
    return Math.round(total);
  }

  function attackCastle(state, attackerId, castleId, wallNowMs, attackOptions) {
    const blocked = ensureActiveSeason(state);
    if (blocked) return blocked;

    const opts = attackOptions && typeof attackOptions === 'object' ? attackOptions : {};
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const nowSec = getSeasonElapsedSec(state, nowMs);
    state.season.elapsedSeconds = nowSec;

    const attacker = state.lords[attackerId];
    const cfg = getCastleConfig(castleId);
    const runtime = state.castles[castleId];

    if (!attacker || !cfg || !runtime) {
      return { ok: false, msg: '잘못된 공격 대상입니다.' };
    }
    if (!PTE.Config.CASTLE_TYPES[cfg.type].captureable) {
      if (cfg.type === 'capital' && !runtime.ownerId) {
        return { ok: false, msg: '🔒 빈 본성은 불가침 구역입니다! 절대 공격하거나 침범할 수 없습니다.' };
      }
      return { ok: false, msg: '본성은 절대 점령할 수 없습니다!' };
    }
    if (runtime.ownerId === attackerId) {
      return { ok: false, msg: '이미 아군이 점령 중인 성입니다.' };
    }
    if (!isCastleAdjacentToLord(state, attackerId, castleId)) {
      return { ok: false, msg: '🔒 아군 영토(본성·점령지)와 선으로 직접 연결된 인접 관문·황실 성채만 공격할 수 있습니다!' };
    }
    const shieldRem = getCastleShieldRemainingSec(state, castleId);
    if (shieldRem > 0) {
      const m = Math.ceil(shieldRem / 60);
      return { ok: false, msg: '🛡️ 점령 보호막이 발동 중인 성입니다! (약 ' + m + '분 후 공격 가능)' };
    }

    // 전투 직전 공격자 및 방어자 자원/충전권 타임스탬프 정산
    settlePlayerResourcesUpTo(state, attackerId, nowMs);
    const prevOwnerId = runtime.ownerId;
    const prevOwnerObj = prevOwnerId ? state.lords[prevOwnerId] : null;
    if (prevOwnerObj) {
      settlePlayerResourcesUpTo(state, prevOwnerId, nowMs);
    }

    if (getTotalTroops(attacker.troops) <= 0) {
      return { ok: false, msg: '출정할 병력이 없습니다. 훈련소에서 병력을 충전하세요.' };
    }

    // 공성용 투석기 & 성벽 보강재 판정 (당일 제작분만 유효 · 전투 1회 소모)
    const atkWs = syncSiegeWorkshopDaily(attacker, nowMs);
    let catapultUsed = false;
    if (opts.useCatapult) {
      if ((atkWs.stock.catapult || 0) <= 0) {
        return { ok: false, msg: '당일 제작한 공성용 투석기가 없습니다! 투석기 옵션을 해제하거나 공성 공방에서 제작하세요.' };
      }
      atkWs.stock.catapult -= 1;
      catapultUsed = true;
    }

    const wallReinforceUsed = !!(prevOwnerId && isCastleWallReinforced(state, castleId, nowMs));
    if (wallReinforceUsed) {
      runtime.wallReinforcement = null; // 방어전 1회 발동 후 소모
    }

    const castleName = getCastleName(state, castleId);
    const prevOwnerName = prevOwnerObj ? formatLordLabel(state, prevOwnerObj, true) : '중립 수비대';
    const atkLabel = formatLordLabel(state, attacker, true);

    // 반제국 연합 레이드 + 유물 + 공성용 투석기 / 성벽 보강재 전투 보정 적용
    const raidInfo = prevOwnerId ? getAntiEmpireRaidInfo(state, prevOwnerId, castleId) : { active: false, attackerStatBuffPct: 0, bountyGold: 0, grandCount: 0, stage: 0 };
    const atkRelicBonus = getLordRelicBonuses(attacker);
    const catCfg = PTE.Config.SIEGE_WORKSHOP_CONFIG.catapult;
    const wallCfg = PTE.Config.SIEGE_WORKSHOP_CONFIG.wall_reinforce;

    const rawAtkStats = computeAllUnitStats(attacker, state);
    let effAtkStats = raidInfo.active && raidInfo.attackerStatBuffPct > 0
      ? applyRaidBuffToAllUnitStats(rawAtkStats, raidInfo.attackerStatBuffPct)
      : rawAtkStats;
    const extraSiegeAtkPct = (atkRelicBonus.siegeAtkPct || 0) + (catapultUsed ? catCfg.atkBuffPct : 0);
    if (extraSiegeAtkPct > 0) {
      effAtkStats = applySiegeCombatModifiers(effAtkStats, { atkPct: extraSiegeAtkPct });
    }

    const defenderSide = getCastleDefenderSide(state, castleId);
    let effDefStats = defenderSide.stats;
    const defRelicBonus = prevOwnerObj ? getLordRelicBonuses(prevOwnerObj) : { defenseHpPct: 0 };
    const extraDefHpPct = (defRelicBonus.defenseHpPct || 0) + (wallReinforceUsed ? wallCfg.defHpBuffPct : 0);
    const extraDefArmorPct = wallReinforceUsed ? wallCfg.defArmorBuffPct : 0;
    if (extraDefHpPct > 0 || extraDefArmorPct > 0) {
      effDefStats = applySiegeCombatModifiers(effDefStats, { hpPct: extraDefHpPct, defPct: extraDefArmorPct });
    }

    // 투석기 선제 성벽 포격 (적 주둔군 체력 -8%, 단 성벽 보강재가 설치되어 있으면 완전 방어!)
    const catapultBlocked = catapultUsed && wallReinforceUsed && wallCfg.blocksCatapultStrike;
    let defenderCurrentHp = null;
    let catapultPreDmgPct = 0;
    if (catapultUsed && !catapultBlocked) {
      catapultPreDmgPct = catCfg.preBattleHpDmgPct;
      defenderCurrentHp = {};
      PTE.Config.UNIT_ORDER.forEach(function (u) {
        const cnt = Math.max(0, Math.round(defenderSide.troops[u] || 0));
        const maxHp = cnt * effDefStats[u].hp;
        defenderCurrentHp[u] = Math.max(cnt > 0 ? 1 : 0, Math.round(maxHp * (1 - catapultPreDmgPct / 100)));
      });
    }

    const atkTags = [];
    if (raidInfo.active) atkTags.push('연합 레이드 +' + raidInfo.attackerStatBuffPct + '%');
    if (catapultUsed) atkTags.push('💣투석기');
    const defTags = [];
    if (wallReinforceUsed) defTags.push('🧱성벽보강');

    const atkSide = {
      name: atkLabel + (atkTags.length ? ' [' + atkTags.join('·') + ']' : ''),
      troops: cloneTroops(attacker.troops),
      stats: effAtkStats,
      counterBonus: getLordCounterBonus(attacker)
    };
    const finalDefSide = Object.assign({}, defenderSide, {
      name: defenderSide.name + (defTags.length ? ' [' + defTags.join('·') + ']' : ''),
      stats: effDefStats,
      currentHp: defenderCurrentHp
    });

    const res = simulateBattle(atkSide, finalDefSide, true);
    attacker.troops = cloneTroops(res.attackerRemaining);

    let lootGold = 0;
    let raidBountyGold = 0;
    let plunderHours = 0;
    let shieldSecApplied = 0;
    let attackerShieldRaidReductionPct = 0;
    let triggeredChallenger = false;
    let logEntry = null;

    if (res.won) {
      bankCastleScore(state, castleId, nowSec);

      runtime.ownerId = attackerId;
      runtime.lastCapturedAt = Math.floor(nowSec);
      runtime.scoreSyncedAtSec = nowSec;
      runtime.wallReinforcement = null;
      // 점령 직후 새 소유자 기준 수비 편성 초기화 (초기 선발대 25% 배치, 나머지는 보호막 기간 중 시간당 충원)
      initCapturedCastleGarrison(state, attackerId, castleId, 0.25);
      // 성벽 요새화 + 황실 성채 2개+ 보유 시 보호시간 단축 반영
      shieldSecApplied = getCastleShieldDurationSec(attacker, cfg, state);
      const attackerRaidPenalty = getAntiEmpireRaidInfo(state, attackerId, castleId);
      attackerShieldRaidReductionPct = attackerRaidPenalty.active ? attackerRaidPenalty.shieldReductionPct : 0;
      runtime.shieldExpiresAtSec = nowSec + shieldSecApplied;

      attacker.stats.battlesWon += 1;
      attacker.stats.siegeWins = (attacker.stats.siegeWins || 0) + 1;
      attacker.stats.castlesCaptured += 1;

      // 전리품 약탈 연구 + 파성추의 혈인 유물 약탈 보너스
      const plunderLv = (attacker.research && attacker.research.warPlunder) || 0;
      const plunderRelicMult = 1 + (atkRelicBonus.plunderGoldBonusPct || 0) / 100;
      if (prevOwnerId && plunderLv >= 1) {
        plunderHours = 1.0 + (plunderLv - 1) * 0.25;
        const hourlyCastleTax = PTE.Config.CASTLE_TYPES[cfg.type].taxPerTick * (3600 / PTE.Config.TAX_TICK_SECONDS);
        lootGold = Math.round(hourlyCastleTax * plunderHours * plunderRelicMult);
      } else {
        lootGold = Math.round((cfg.type === 'grand' ? 600 : 180) * plunderRelicMult);
      }

      // 반제국 연합 레이드 탈환 성공 추가 골드 현상금
      if (raidInfo.active && raidInfo.bountyGold > 0) {
        raidBountyGold = raidInfo.bountyGold;
      }
      attacker.gold += lootGold + raidBountyGold;

      const siegeItemNote = (catapultUsed ? ' · 💣투석기 투입' : '') + (wallReinforceUsed ? ' · 🧱보강재 돌파' : '');
      if (prevOwnerId && isPrevChampion(state, prevOwnerId) && attackerId !== prevOwnerId) {
        triggeredChallenger = true;
        runtime.challengerBuff = {
          challengerId: attackerId,
          startedAtSec: nowSec,
          expiresAtSec: nowSec + PTE.Config.SEASON_CONFIG.challengerBuffSeconds
        };
        logEntry = addChronicle(
          state,
          'challenger',
          '🔥 ' + atkLabel + '이(가) 직전 시즌 [제국의 황제]의 영토([' + castleName + '])를 탈취하며 [제국에 도전한 자]가 되었습니다! (1시간 세금 2배' +
            (raidBountyGold > 0 ? ' · 반제국 연합 레이드 현상금 +' + raidBountyGold.toLocaleString() + 'G' : '') + siegeItemNote + ')',
          nowMs
        );
      } else if (raidInfo.active) {
        runtime.challengerBuff = null;
        logEntry = addChronicle(
          state,
          'challenger',
          '🔥⚔️ [반제국 연합 레이드 ' + raidInfo.stage + '단계] ' + atkLabel + '이(가) ' + prevOwnerName + '의 [' + castleName + ']을(를) 탈환했습니다! (현상금 +' + raidBountyGold.toLocaleString() + 'G' + siegeItemNote + ')',
          nowMs
        );
      } else {
        runtime.challengerBuff = null;
        logEntry = addChronicle(
          state,
          'war_important',
          atkLabel + '이(가) [' + castleName + ']을(를) ' + prevOwnerName + '에게서 점령했습니다!' + (siegeItemNote ? ' (' + siegeItemNote.slice(3) + ')' : ''),
          nowMs
        );
      }
    } else {
      attacker.stats.battlesLost += 1;
      if (prevOwnerObj) {
        prevOwnerObj.stats.defenseWins = (prevOwnerObj.stats.defenseWins || 0) + 1;
        // 방어 성공 시 실제 전투 피해를 현재 주둔 병력에 즉시 반영 (이후 시간당 충원 속도로 회복)
        const g = ensureCastleGarrisonObject(state, castleId);
        let curSum = 0;
        let tgtSum = 0;
        PTE.Config.UNIT_ORDER.forEach(function (u) {
          const rem = Math.max(0, Math.min(g.target[u], Math.round(res.defenderRemaining[u] || 0)));
          g.current[u] = rem;
          g.currentExact[u] = rem;
          curSum += rem;
          tgtSum += g.target[u];
        });
        g.lastRecoveredAtSec = nowSec;
        runtime.garrisonReadiness = tgtSum > 0 ? clamp(curSum / tgtSum, 0, 1) : 1.0;
      }
      logEntry = addChronicle(
        state,
        'war',
        atkLabel + '의 [' + castleName + '] 공성이 ' + prevOwnerName + '의 방어' + (wallReinforceUsed ? '(🧱성벽 보강재 발동!)' : '') + '에 막혔습니다.',
        nowMs
      );
    }

    const report = {
      kind: 'siege',
      title: '[' + castleName + '] 공성전 ' + (res.won ? '승리!' : '패배'),
      attackerLabel: atkLabel,
      defenderLabel: finalDefSide.name,
      castleCfg: cfg,
      castleName: castleName,
      prevOwnerName: prevOwnerName,
      lootGold: lootGold,
      raidBountyGold: raidBountyGold,
      raidInfo: raidInfo,
      plunderHours: plunderHours,
      catapultUsed: catapultUsed,
      wallReinforceUsed: wallReinforceUsed,
      catapultBlocked: catapultBlocked,
      catapultPreDmgPct: catapultPreDmgPct,
      shieldSeconds: res.won ? shieldSecApplied : 0,
      shieldMinutes: res.won ? Math.round(shieldSecApplied / 60) : 0,
      shieldHours: res.won ? +(shieldSecApplied / 3600).toFixed(2) : 0,
      shieldReductionPct: res.won ? attackerShieldRaidReductionPct : 0,
      triggeredChallenger: triggeredChallenger,
      result: res
    };

    state.lastReport = report;

    return {
      ok: true,
      won: res.won,
      prevOwnerId: prevOwnerId,
      triggeredChallenger: triggeredChallenger,
      catapultUsed: catapultUsed,
      wallReinforceUsed: wallReinforceUsed,
      logEntry: logEntry,
      report: report
    };
  }

  // ========================
  // 8. 시즌 종료 정산 · 오프시즌 사전 칭호 선택 · 월요일 08:00 자동 개막
  // ========================

  function getLordRankings(state, atSec) {
    // 실제 참여한 플레이어만 집계 (빈 본성 제외)
    const rows = Object.keys(state.lords || {}).filter(function (id) {
      return !!(state.lords[id] && state.lords[id].capitalId);
    }).map(function (id) {
      const lord = state.lords[id];
      const castles = getLordCastles(state, id);
      let smallCount = 0;
      let grandCount = 0;
      castles.forEach(function (c) {
        if (c.type === 'small') smallCount++;
        if (c.type === 'grand') grandCount++;
      });
      const scores = getLordSeasonScores(state, id, atSec);
      const maxPower = computeArmyPower(lord, true, state);
      return {
        lord: lord,
        totalScore: scores.totalScore,
        territoryScore: scores.territoryScore,
        mineScore: scores.mineScore,
        mineTotalCleared: getLordMineTotalCleared(lord),
        totalCastles: castles.length,
        smallCount: smallCount,
        grandCount: grandCount,
        siegeWins: (lord.stats && lord.stats.siegeWins) || 0,
        defenseWins: (lord.stats && lord.stats.defenseWins) || 0,
        itemsCrafted: (lord.stats && lord.stats.itemsCrafted) || 0,
        maxPower: maxPower,
        taxPerMin: getTaxIncomePerMin(state, id),
        isPrevChampion: isPrevChampion(state, id)
      };
    });

    rows.sort(function (a, b) {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (b.territoryScore !== a.territoryScore) return b.territoryScore - a.territoryScore;
      if (b.maxPower !== a.maxPower) return b.maxPower - a.maxPower;
      return String(a.lord.id).localeCompare(String(b.lord.id));
    });
    return rows;
  }

  function pickTitleWinner(rankings, metricFn) {
    if (!rankings || rankings.length === 0) return null;
    const sorted = rankings.slice().sort(function (a, b) {
      const va = metricFn(a);
      const vb = metricFn(b);
      if (vb !== va) return vb - va;
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return String(a.lord.id).localeCompare(String(b.lord.id));
    });
    const top = sorted[0];
    return {
      lordId: top.lord.id,
      lordName: top.lord.name,
      kingdomName: top.lord.kingdomName,
      color: top.lord.color,
      metricValue: metricFn(top)
    };
  }

  function buildSelectableBuffsForTitles(titleIds) {
    const opts = [];
    const seen = {};
    (titleIds || []).forEach(function (tId) {
      if (PTE.Config.TITLE_BUFF_OPTIONS[tId] && !seen[tId]) {
        seen[tId] = true;
        opts.push(PTE.Config.TITLE_BUFF_OPTIONS[tId]);
      }
    });
    return opts;
  }

  function settleCurrentSeason(state, wallNowMs) {
    if (state.season.status === 'offseason' && state.season.pendingSettlement) {
      return state.season.pendingSettlement;
    }

    const nowMs = getVirtualNowMs(state, wallNowMs);
    const settleSec = state.season.isPreseason
      ? getSeasonElapsedSec(state, nowMs)
      : Math.min(getSeasonElapsedSec(state, nowMs), getSeasonDurationSec(state));

    state.season.elapsedSeconds = settleSec;
    state.season.status = 'offseason';

    bankAllCastlesScore(state, settleSec);

    const rankings = getLordRankings(state, settleSec);
    const snapshotRankings = rankings.map(function (r, idx) {
      return {
        rank: idx + 1,
        lordId: r.lord.id,
        lordName: r.lord.name,
        kingdomName: r.lord.kingdomName,
        color: r.lord.color,
        totalScore: r.totalScore,
        territoryScore: r.territoryScore,
        mineScore: r.mineScore,
        totalCastles: r.totalCastles,
        mineTotalCleared: r.mineTotalCleared,
        siegeWins: r.siegeWins,
        defenseWins: r.defenseWins,
        itemsCrafted: r.itemsCrafted
      };
    });

    const titles = {
      champion:   pickTitleWinner(rankings, function (r) { return r.totalScore; }),
      pioneer:    pickTitleWinner(rankings, function (r) { return r.mineTotalCleared; }),
      conqueror:  pickTitleWinner(rankings, function (r) { return r.siegeWins; }),
      fortress:   pickTitleWinner(rankings, function (r) { return r.defenseWins; }),
      blacksmith: pickTitleWinner(rankings, function (r) { return r.itemsCrafted; })
    };

    const earnedByLord = {};
    Object.keys(state.lords || {}).forEach(function (id) { earnedByLord[id] = []; });
    PTE.Config.SEASON_TITLE_ORDER.forEach(function (tId) {
      const w = titles[tId];
      if (w && earnedByLord[w.lordId]) {
        earnedByLord[w.lordId].push(tId);
      }
    });

    // 각 플레이어별 오프시즌 칭호 선택 상태 설정
    Object.keys(state.lords || {}).forEach(function (id) {
      const lord = state.lords[id];
      const myTitles = earnedByLord[id] || [];
      const choices = buildSelectableBuffsForTitles(myTitles);
      if (choices.length >= 2) {
        lord.pendingTitleChoices = {
          nextSeasonNumber: state.season.number + 1,
          playerTitles: myTitles,
          isEmperor: myTitles.indexOf('champion') !== -1,
          choices: choices
        };
        lord.preselectedTitleBuffId = null;
      } else if (choices.length === 1) {
        lord.pendingTitleChoices = null;
        lord.preselectedTitleBuffId = choices[0].id;
      } else {
        lord.pendingTitleChoices = null;
        lord.preselectedTitleBuffId = null;
      }
    });

    // 주말 자동 분석: 다음 시즌 밸런스 패치 & 순위 기반 본성 재배치 매칭 미리 생성
    const nextSeasonPatchPreview = generateSeasonBalancePatch(state.season.number + 1, nowMs, state, snapshotRankings);
    const nextSeasonSeatingPreview = buildSeatingPreviewFromRankings(state.lords, snapshotRankings);

    const champ = titles.champion;
    const record = {
      seasonNumber: state.season.number,
      seasonName: state.season.name,
      settledAt: nowMs,
      championId: champ ? champ.lordId : null,
      championName: champ ? champ.lordName : '없음',
      championKingdom: champ ? champ.kingdomName : '',
      rankings: snapshotRankings,
      titles: titles,
      earnedByLord: earnedByLord,
      nextSeasonPatch: nextSeasonPatchPreview,
      nextSeasonSeatingPreview: nextSeasonSeatingPreview
    };

    if (!Array.isArray(state.hallOfFame)) state.hallOfFame = [];
    state.hallOfFame.unshift(record);
    state.season.pendingSettlement = record;

    // 내 플레이어 칭호 선택 UI 동기화
    const me = getMyLord(state);
    if (me) {
      state.season.pendingTitleChoices = me.pendingTitleChoices || null;
      state.season.preselectedTitleBuffId = me.preselectedTitleBuffId || null;
    }

    const topScoreStr = snapshotRankings[0] ? snapshotRankings[0].totalScore.toLocaleString() : '0';
    addChronicle(
      state,
      'system',
      '🌙 제' + record.seasonNumber + '시즌이 종료되어 주말 정비기간(금 23:00 ~ 월 08:00)에 돌입했습니다! 제국의 황제: 👑 ' +
      record.championName + ' (통합 ' + topScoreStr + '점) · 월요일 08:00 밸런스 정비 및 스타트 위치 재배치 후 새 시즌이 개막합니다.',
      nowMs
    );

    return record;
  }

  function preselectNextSeasonTitle(state, buffId) {
    const me = getMyLord(state);
    if (!me || state.season.status !== 'offseason' || !me.pendingTitleChoices) {
      return { ok: false, msg: '오프시즌 사전 칭호 선택 가능 상태가 아닙니다.' };
    }
    const allowed = me.pendingTitleChoices.choices.map(function (c) { return c.id; });
    if (allowed.indexOf(buffId) === -1) {
      return { ok: false, msg: '선택할 수 없는 칭호입니다.' };
    }
    me.preselectedTitleBuffId = buffId;
    state.season.preselectedTitleBuffId = buffId;
    const cfg = PTE.Config.TITLE_BUFF_OPTIONS[buffId];
    return {
      ok: true,
      msg: '다음 시즌 적용 칭호 사전 예약 완료: ' + cfg.icon + ' ' + cfg.name + ' (월요일 08:00 개막 시 자동 적용)'
    };
  }

  function confirmLoginTitleChoice(state, buffId) {
    const me = getMyLord(state);
    if (!me || !me.needsLoginTitleChoice || !me.pendingTitleChoices) {
      return { ok: false, msg: '현재 칭호 선택 대기 상태가 아닙니다.' };
    }
    const allowed = me.pendingTitleChoices.choices.map(function (c) { return c.id; });
    if (allowed.indexOf(buffId) === -1) {
      return { ok: false, msg: '선택할 수 없는 칭호입니다.' };
    }
    me.activeTitleBuffId = buffId;
    me.needsLoginTitleChoice = false;
    me.pendingTitleChoices = null;
    state.season.needsLoginTitleChoice = false;
    state.season.pendingTitleChoices = null;
    const cfg = PTE.Config.TITLE_BUFF_OPTIONS[buffId];
    return { ok: true, msg: '이번 시즌 적용 칭호가 [' + cfg.name + ']로 확정되었습니다!' };
  }

  function launchNextSeasonAtWeek(state, targetWeekIndex, targetNowMs) {
    const nowMs = typeof targetNowMs === 'number' ? targetNowMs : Date.now();
    const weekStartMs = PTE.Config.SEASON_CONFIG.anchorMon08KstMs + targetWeekIndex * PTE.Config.SEASON_CONFIG.weekSeconds * 1000;
    const weekInfo = PTE.Config.getKstWeekInfo(weekStartMs);

    // 특수 케이스: 시즌 1 정식 개막 전 오프시즌 대기 상태에서 월요일 08:00 도달 시 제1시즌 그대로 개막
    if (state.season.number === 1 && !state.season.pendingSettlement && state.season.status === 'offseason') {
      const initialElapsed = state.season.isPreseason
        ? 0
        : clamp(Math.floor((nowMs - weekInfo.seasonStartMs) / 1000), 0, PTE.Config.SEASON_CONFIG.durationSeconds);

      state.season.weekIndex = weekInfo.weekIndex;
      state.season.startMs = weekInfo.seasonStartMs;
      state.season.endMs = weekInfo.seasonEndMs;
      state.season.nextStartMs = weekInfo.nextStartMs;
      state.season.status = 'active';
      state.season.elapsedSeconds = initialElapsed;
      state.season.dayNumber = Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(initialElapsed / 86400) + 1);

      Object.keys(state.castles || {}).forEach(function (cId) {
        state.castles[cId].scoreSyncedAtSec = initialElapsed;
        if (state.castles[cId].garrison) {
          state.castles[cId].garrison.lastRecoveredAtSec = initialElapsed;
        }
      });
      Object.keys(state.lords || {}).forEach(function (uid) {
        state.lords[uid].lastResourceSyncMs = nowMs;
        state.lords[uid].lastDailyGrantDayIndex = PTE.Config.getKstDayIndex(nowMs);
      });

      addChronicle(state, 'system', '🌅 월요일 08:00 KST — 제1시즌이 정식 개막했습니다! 대륙 패권 전쟁을 시작하세요!', nowMs);
      return { ok: true, seasonNumber: 1 };
    }

    const record = state.season.pendingSettlement || settleCurrentSeason(state, nowMs);
    const nextNum = state.season.number + 1;
    const nextResetToken = Math.max(nowMs, (state.season.seasonResetToken || 0) + 1);
    const prevChampionId = record.championId || null;
    const prevChampionName = record.championName || null;
    const prevChampionKingdom = record.championKingdom || '';

    const initialElapsed = state.season.isPreseason
      ? 0
      : clamp(Math.floor((nowMs - weekInfo.seasonStartMs) / 1000), 0, PTE.Config.SEASON_CONFIG.durationSeconds);
    const phase = state.season.isPreseason ? 'active' : (nowMs < weekInfo.seasonEndMs ? 'active' : 'offseason');

    // 주말 정비 자동 처리:
    // 1) 전시즌 정산 & 5대 칭호 계승
    // 2) 전 시즌 데이터 분석 기반 밸런스 패치 확정 적용 (병종 · 광물 · 제작확률 · 세금 · 연구)
    // 3) 순위 기반 본성 재배치 (1·2위 라이벌 매칭 + 하위 순위 옆자리 비움)
    const newLords = {};
    const newCastles = PTE.State.createInitialCastles(initialElapsed);
    const nextBalancePatch = record.nextSeasonPatch
      ? Object.assign({}, PTE.State.normalizeBalancePatch(record.nextSeasonPatch), { seasonNumber: nextNum, appliedAtMs: nowMs })
      : generateSeasonBalancePatch(nextNum, nowMs, state, record.rankings);
    const capitalAssignments = assignShuffledCapitals(state.lords, record.rankings);

    Object.keys(state.lords || {}).forEach(function (uid) {
      const oldLord = state.lords[uid];
      const assignedSlot = capitalAssignments[uid] || PTE.State.getCapitalSlotById(oldLord.capitalId);
      const nextCapitalId = assignedSlot ? assignedSlot.capitalId : oldLord.capitalId;
      const nextColor = assignedSlot ? assignedSlot.color : oldLord.color;
      const earned = (record.earnedByLord && record.earnedByLord[uid]) ? record.earnedByLord[uid] : [];
      const choices = buildSelectableBuffsForTitles(earned);
      const allowedIds = choices.map(function (c) { return c.id; });

      let activeBuff = null;
      let needsChoice = false;
      let carryPending = null;

      if (oldLord.preselectedTitleBuffId && allowedIds.indexOf(oldLord.preselectedTitleBuffId) !== -1) {
        activeBuff = oldLord.preselectedTitleBuffId;
      } else if (choices.length === 1) {
        activeBuff = choices[0].id;
      } else if (choices.length >= 2) {
        activeBuff = choices[0].id;
        needsChoice = true;
        carryPending = {
          nextSeasonNumber: nextNum,
          playerTitles: earned,
          isEmperor: earned.indexOf('champion') !== -1,
          choices: choices
        };
      }

      const fresh = PTE.State.createInitialPlayerDoc({
        uid: uid,
        username: oldLord.username || '',
        name: oldLord.name,
        kingdomName: oldLord.kingdomName,
        capitalId: nextCapitalId,
        color: nextColor,
        nowMs: nowMs,
        createdAtMs: oldLord.createdAtMs || nowMs,
        earnedPrevTitles: earned,
        activeTitleBuffId: activeBuff,
        preselectedTitleBuffId: null,
        pendingTitleChoices: carryPending,
        needsLoginTitleChoice: needsChoice,
        seasonNumber: nextNum,
        seasonResetToken: nextResetToken,
        settings: oldLord.settings,
        tutorial: PTE.State.createSeasonResetTutorial(oldLord.tutorial, nextNum, nextResetToken)
      });
      fresh.isPlayer = (uid === state.myUid);
      newLords[uid] = fresh;

      // 재배치된 본성 점유 적용
      if (fresh.capitalId && newCastles[fresh.capitalId]) {
        newCastles[fresh.capitalId].ownerId = uid;
        newCastles[fresh.capitalId].isEmptyCapital = false;
        newCastles[fresh.capitalId].customName = fresh.kingdomName;
        newCastles[fresh.capitalId].scoreSyncedAtSec = initialElapsed;
      }
    });

    state.lords = newLords;
    state.castles = newCastles;
    state.pendingCraft = null;
    state.lastReport = null;

    state.season.number = nextNum;
    state.season.name = '제' + nextNum + '시즌: 패권의 계승';
    state.season.weekIndex = weekInfo.weekIndex;
    state.season.startMs = state.season.isPreseason ? nowMs : weekInfo.seasonStartMs;
    state.season.endMs = weekInfo.seasonEndMs;
    state.season.nextStartMs = weekInfo.nextStartMs;
    state.season.status = phase;
    state.season.elapsedSeconds = initialElapsed;
    state.season.dayNumber = Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(initialElapsed / 86400) + 1);
    state.season.prevChampionId = prevChampionId;
    state.season.prevChampionName = prevChampionName;
    state.season.prevChampionKingdom = prevChampionKingdom;
    state.season.pendingSettlement = null;
    state.season.balancePatch = nextBalancePatch;
    state.season.seasonResetNonce = (state.season.seasonResetNonce || 0) + 1;
    state.season.seasonResetToken = nextResetToken;

    const me = getMyLord(state);
    state.season.pendingTitleChoices = me ? me.pendingTitleChoices : null;
    state.season.preselectedTitleBuffId = null;
    state.season.needsLoginTitleChoice = me ? !!me.needsLoginTitleChoice : false;

    const empName = prevChampionName || '없음';
    const patchSummary = formatSeasonBalancePatchSummary(nextBalancePatch);
    state.chronicle = [];
    addChronicle(
      state,
      'system',
      '🌅 제' + nextNum + '시즌 개막! [주말 자동 정비 완료] 본성 스타트 위치 재배치 · 밸런스 정비(' + patchSummary + ') · 직전 시즌 황제 👑 ' + empName,
      nowMs
    );

    return { ok: true, seasonNumber: nextNum };
  }

  /**
   * 방장 전용 시즌 수동 초기화 (모드 1):
   * [🏆 현재 시즌 마감 → 다음 시즌(+1) 즉시 개막]
   * - 현재 랭킹 1위를 명예의 전당과 직전 시즌 '제국의 황제'로 기록 (5대 칭호 포함)
   * - seasonNumber를 +1 올리고 모든 영주·중립 성·로그·6단계 개막 퀘스트를 초기화해 즉시 개막
   * - 유지: 계정·나라명·영주명·본성 위치·설정·tutorial.introSeen·명예의 전당(이번 기록 추가)
   */
  function buildHostAdvanceNextSeason(state, wallNowMs) {
    const nowMs = getVirtualNowMs(state, wallNowMs);
    Object.keys(state.lords || {}).forEach(function (uid) {
      settlePlayerResourcesUpTo(state, uid, nowMs);
    });

    const record = state.season.pendingSettlement || settleCurrentSeason(state, nowMs);
    const nextNum = Math.max(1, (state.season.number || 1)) + 1;
    const nextResetToken = Math.max(nowMs, (state.season.seasonResetToken || 0) + 1);
    const nextNonce = (state.season.seasonResetNonce || 0) + 1;

    const rawWeek = PTE.Config.getKstWeekInfo(nowMs);
    const activeWeek = nowMs >= rawWeek.seasonEndMs
      ? PTE.Config.getKstWeekInfo(rawWeek.nextStartMs)
      : rawWeek;

    const newLords = {};
    const newCastles = PTE.State.createInitialCastles(0);
    const nextBalancePatch = record.nextSeasonPatch
      ? Object.assign({}, PTE.State.normalizeBalancePatch(record.nextSeasonPatch), { seasonNumber: nextNum, appliedAtMs: nowMs })
      : generateSeasonBalancePatch(nextNum, nowMs, state, record.rankings);
    const capitalAssignments = assignShuffledCapitals(state.lords, record.rankings);

    Object.keys(state.lords || {}).forEach(function (uid) {
      const oldLord = state.lords[uid];
      if (!oldLord || !oldLord.capitalId) return;
      const assignedSlot = capitalAssignments[uid] || PTE.State.getCapitalSlotById(oldLord.capitalId);
      const nextCapitalId = assignedSlot ? assignedSlot.capitalId : oldLord.capitalId;
      const nextColor = assignedSlot ? assignedSlot.color : oldLord.color;

      const earned = (record.earnedByLord && record.earnedByLord[uid]) ? record.earnedByLord[uid] : [];
      const choices = buildSelectableBuffsForTitles(earned);
      const allowedIds = choices.map(function (c) { return c.id; });

      let activeBuff = null;
      let needsChoice = false;
      let carryPending = null;

      if (oldLord.preselectedTitleBuffId && allowedIds.indexOf(oldLord.preselectedTitleBuffId) !== -1) {
        activeBuff = oldLord.preselectedTitleBuffId;
      } else if (choices.length === 1) {
        activeBuff = choices[0].id;
      } else if (choices.length >= 2) {
        activeBuff = choices[0].id;
        needsChoice = true;
        carryPending = {
          nextSeasonNumber: nextNum,
          playerTitles: earned,
          isEmperor: earned.indexOf('champion') !== -1,
          choices: choices
        };
      }

      const fresh = PTE.State.createInitialPlayerDoc({
        uid: uid,
        username: oldLord.username || '',
        name: oldLord.name,
        kingdomName: oldLord.kingdomName,
        capitalId: nextCapitalId,
        color: nextColor,
        nowMs: nowMs,
        createdAtMs: oldLord.createdAtMs || nowMs,
        earnedPrevTitles: earned,
        activeTitleBuffId: activeBuff,
        preselectedTitleBuffId: null,
        pendingTitleChoices: carryPending,
        needsLoginTitleChoice: needsChoice,
        seasonNumber: nextNum,
        seasonResetToken: nextResetToken,
        settings: oldLord.settings,
        tutorial: PTE.State.createSeasonResetTutorial(oldLord.tutorial, nextNum, nextResetToken)
      });
      fresh.isPlayer = (uid === state.myUid);
      newLords[uid] = fresh;

      if (newCastles[fresh.capitalId]) {
        newCastles[fresh.capitalId].ownerId = uid;
        newCastles[fresh.capitalId].isEmptyCapital = false;
        newCastles[fresh.capitalId].customName = fresh.kingdomName;
        newCastles[fresh.capitalId].lastCapturedAt = 0;
        newCastles[fresh.capitalId].scoreSyncedAtSec = 0;
      }
    });

    const newMeta = {
      seasonNumber: nextNum,
      seasonName: '제' + nextNum + '시즌: 패권의 계승',
      isPreseason: !!state.season.isPreseason,
      cheatPanelEnabled: !!state.season.cheatPanelEnabled,
      hostUid: state.season.hostUid || state.myUid,
      weekIndex: activeWeek.weekIndex,
      startMs: nowMs,
      endMs: activeWeek.seasonEndMs,
      nextStartMs: activeWeek.nextStartMs,
      status: 'active',
      prevChampionId: record.championId || null,
      prevChampionName: record.championName || null,
      prevChampionKingdom: record.championKingdom || '',
      pendingSettlement: null,
      balancePatch: nextBalancePatch,
      hallOfFame: Array.isArray(state.hallOfFame) ? JSON.parse(JSON.stringify(state.hallOfFame)) : [],
      seasonResetNonce: nextNonce,
      seasonResetToken: nextResetToken,
      updatedAtMs: nowMs
    };

    const empName = record.championName || '없음';
    const patchSummary = formatSeasonBalancePatchSummary(nextBalancePatch);
    const startMsg =
      '🏆 방장이 제' + record.seasonNumber + '시즌을 마감하고 제' + nextNum + '시즌을 개막했습니다! ' +
      '[자동 정비] 스타트 본성 재배치 · 밸런스(' + patchSummary + ') · 직전 황제 👑 ' + empName;

    const logs = [{
      id: 'evt_' + nowMs + '_advance',
      time: 0,
      createdAtMs: nowMs,
      type: 'system',
      text: startMsg
    }];

    return {
      meta: newMeta,
      castles: newCastles,
      lords: newLords,
      logs: logs,
      seasonNumber: nextNum,
      record: record,
      msg: startMsg
    };
  }

  /**
   * 방장 전용 시즌 수동 초기화 (모드 2):
   * [🔄 기록 없이 현재 시즌 처음부터 깔끔 초기화]
   * - 명예의 전당에 기록하지 않고 기존 명예의 전당은 그대로 유지
   * - 현재 시즌 번호(또는 옵션 지정 시 시즌 1) 그대로 게임 상태만 처음부터 깔끔하게 리셋
   * - 유지: 계정·나라명·영주명·본성 위치·설정·기존 명예의 전당·tutorial.introSeen
   */
  function buildHostCleanResetCurrentSeason(state, wallNowMs, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const resetToSeasonOne = !!o.resetToSeasonOne;
    const targetSeasonNum = resetToSeasonOne ? 1 : Math.max(1, Math.floor(state.season.number || 1));
    const switchToRegularMode = typeof o.switchToRegularMode === 'boolean'
      ? o.switchToRegularMode
      : !!state.season.isPreseason;

    const nextIsPreseason = switchToRegularMode ? false : !!state.season.isPreseason;
    const nextCheatPanel = switchToRegularMode ? false : !!state.season.cheatPanelEnabled;
    const nextResetToken = Math.max(nowMs, (state.season.seasonResetToken || 0) + 1);
    const nextNonce = (state.season.seasonResetNonce || 0) + 1;

    const rawWeek = PTE.Config.getKstWeekInfo(nowMs);
    const activeWeek = nowMs >= rawWeek.seasonEndMs
      ? PTE.Config.getKstWeekInfo(rawWeek.nextStartMs)
      : rawWeek;

    const keepPrevTitles = !resetToSeasonOne && targetSeasonNum > 1;
    const preservedHallOfFame = Array.isArray(state.hallOfFame)
      ? JSON.parse(JSON.stringify(state.hallOfFame))
      : [];

    const newLords = {};
    const newCastles = PTE.State.createInitialCastles(0);

    Object.keys(state.lords || {}).forEach(function (uid) {
      const oldLord = state.lords[uid];
      if (!oldLord || !oldLord.capitalId) return;
      const fresh = PTE.State.createInitialPlayerDoc({
        uid: uid,
        username: oldLord.username || '',
        name: oldLord.name,
        kingdomName: oldLord.kingdomName,
        capitalId: oldLord.capitalId,
        color: oldLord.color,
        nowMs: nowMs,
        createdAtMs: oldLord.createdAtMs || nowMs,
        earnedPrevTitles: keepPrevTitles && Array.isArray(oldLord.earnedPrevTitles) ? oldLord.earnedPrevTitles.slice() : [],
        activeTitleBuffId: keepPrevTitles ? oldLord.activeTitleBuffId : null,
        preselectedTitleBuffId: null,
        pendingTitleChoices: null,
        needsLoginTitleChoice: false,
        seasonNumber: targetSeasonNum,
        seasonResetToken: nextResetToken,
        settings: oldLord.settings,
        tutorial: PTE.State.createSeasonResetTutorial(oldLord.tutorial, targetSeasonNum, nextResetToken)
      });
      fresh.isPlayer = (uid === state.myUid);
      newLords[uid] = fresh;

      if (newCastles[fresh.capitalId]) {
        newCastles[fresh.capitalId].ownerId = uid;
        newCastles[fresh.capitalId].isEmptyCapital = false;
        newCastles[fresh.capitalId].customName = fresh.kingdomName;
        newCastles[fresh.capitalId].lastCapturedAt = 0;
        newCastles[fresh.capitalId].scoreSyncedAtSec = 0;
      }
    });

    const newMeta = {
      seasonNumber: targetSeasonNum,
      seasonName: targetSeasonNum === 1 ? '제1시즌: 깨어난 대륙' : ('제' + targetSeasonNum + '시즌: 패권의 계승'),
      isPreseason: nextIsPreseason,
      cheatPanelEnabled: nextCheatPanel,
      hostUid: state.season.hostUid || state.myUid,
      weekIndex: activeWeek.weekIndex,
      startMs: nowMs,
      endMs: activeWeek.seasonEndMs,
      nextStartMs: activeWeek.nextStartMs,
      status: 'active',
      prevChampionId: keepPrevTitles ? (state.season.prevChampionId || null) : null,
      prevChampionName: keepPrevTitles ? (state.season.prevChampionName || null) : null,
      prevChampionKingdom: keepPrevTitles ? (state.season.prevChampionKingdom || null) : null,
      pendingSettlement: null,
      balancePatch: resetToSeasonOne ? PTE.State.normalizeBalancePatch({ seasonNumber: 1 }) : getSeasonBalancePatch(state),
      hallOfFame: preservedHallOfFame,
      seasonResetNonce: nextNonce,
      seasonResetToken: nextResetToken,
      updatedAtMs: nowMs
    };

    const modeNote = switchToRegularMode ? ' · 정규 시즌 모드 전환' : '';
    const startMsg =
      '🔄 방장이 제' + targetSeasonNum + '시즌을 기록 없이 처음부터 깔끔하게 초기화했습니다!' +
      modeNote + ' (기존 본성·명예의 전당 유지 · 시작 자원 1,500G / 구리 180개 · 시즌 개막 퀘스트 초기화)';

    const logs = [{
      id: 'evt_' + nowMs + '_reset',
      time: 0,
      createdAtMs: nowMs,
      type: 'system',
      text: startMsg
    }];

    return {
      meta: newMeta,
      castles: newCastles,
      lords: newLords,
      logs: logs,
      seasonNumber: targetSeasonNum,
      msg: startMsg
    };
  }

  function buildHostCleanResetToSeasonOne(state, wallNowMs) {
    return buildHostCleanResetCurrentSeason(state, wallNowMs, {
      resetToSeasonOne: true,
      switchToRegularMode: true
    });
  }

  // ========================
  // 9. 타임스탬프 기반 자원 정산 · 실시간 로컬 보간 (서버 쓰기 0회)
  // ========================

  function settlePlayerResourcesUpTo(state, lordId, targetWallMs) {
    const lord = state && state.lords ? state.lords[lordId] : null;
    if (!lord) return { settledSec: 0, grantedCharges: 0 };

    const nowMs = getVirtualNowMs(state, targetWallMs);
    const prevMs = typeof lord.lastResourceSyncMs === 'number' ? lord.lastResourceSyncMs : nowMs;
    if (nowMs <= prevMs) {
      lord.lastResourceSyncMs = nowMs;
      return { settledSec: 0, grantedCharges: 0 };
    }

    const isPre = !!(state.season && state.season.isPreseason);
    if (!isPre && state.season.status === 'offseason') {
      lord.lastResourceSyncMs = nowMs;
      return { settledSec: 0, grantedCharges: 0 };
    }

    const effectiveEndMs = (!isPre && state.season.endMs)
      ? Math.min(nowMs, state.season.endMs)
      : nowMs;

    if (effectiveEndMs <= prevMs) {
      lord.lastResourceSyncMs = nowMs;
      return { settledSec: 0, grantedCharges: 0 };
    }

    const dtSec = (effectiveEndMs - prevMs) / 1000;

    // 1) 매일 오전 08:00 KST 일괄 충전권 지급 (최대 일일 지급량 × 2배 보관)
    const targetDayIdx = PTE.Config.getKstDayIndex(effectiveEndMs);
    const lastIdx = typeof lord.lastDailyGrantDayIndex === 'number'
      ? lord.lastDailyGrantDayIndex
      : targetDayIdx;
    let grantedCharges = 0;
    if (targetDayIdx > lastIdx) {
      const grantsCount = targetDayIdx - lastIdx;
      const dailyGrant = getLordDailyChargeGrant(lord);
      const maxCap = getLordMaxStoredCharges(lord);
      const before = lord.dailyCharges;
      lord.dailyCharges = Math.min(maxCap, lord.dailyCharges + grantsCount * dailyGrant);
      grantedCharges = Math.max(0, lord.dailyCharges - before);
      lord.lastDailyGrantDayIndex = targetDayIdx;
    }

    // 2) 8종 광석 자동 채굴
    const rates = getMiningRatesPerMin(lord, state);
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      if (rates[mId] > 0) {
        lord.ores[mId] = (lord.ores[mId] || 0) + (rates[mId] / 60) * dtSec;
      }
    });

    // 3) 점령 영토 세금 정산 (제국에 도전한 자 1시간 2배 구간 포함)
    const startMs = state.season.startMs || effectiveEndMs;
    const tStart = (prevMs - startMs) / 1000;
    const tEnd = (effectiveEndMs - startMs) / 1000;
    const tickSec = PTE.Config.TAX_TICK_SECONDS;
    const chalMult = PTE.Config.SEASON_CONFIG.challengerTaxMultiplier;
    const taxMult = getTaxMultiplier(lord, state);

    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      const rt = state.castles[cfg.id];
      if (!rt || rt.ownerId !== lordId) return;
      const basePerSec = PTE.Config.CASTLE_TYPES[cfg.type].taxPerTick / tickSec;
      let buffOverlap = 0;
      if (rt.challengerBuff && rt.challengerBuff.challengerId === lordId) {
        const bStart = rt.challengerBuff.startedAtSec;
        const bEnd = rt.challengerBuff.expiresAtSec;
        buffOverlap = Math.max(0, Math.min(tEnd, bEnd) - Math.max(tStart, bStart));
      }
      const normalSec = Math.max(0, dtSec - buffOverlap);
      lord.gold += basePerSec * taxMult * (normalSec + buffOverlap * chalMult);
    });

    lord.lastResourceSyncMs = effectiveEndMs;
    syncSiegeWorkshopDaily(lord, nowMs);
    return { settledSec: Math.floor(dtSec), grantedCharges: grantedCharges };
  }

  /**
   * 클라이언트 로컬 표시용 틱 (Firestore 쓰기 없음 · 메모리 보간 전용)
   */
  function tickLocalDisplay(state, wallNowMs) {
    const nowMs = getVirtualNowMs(state, wallNowMs);
    const out = { needsSeasonSettle: false, needsSeasonLaunch: false, grantedCharges: 0 };
    if (!state || !state.season) return out;

    const elapsedSec = getSeasonElapsedSec(state, nowMs);
    state.season.elapsedSeconds = elapsedSec;
    state.season.dayNumber = Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(elapsedSec / 86400) + 1);
    state.taxTimer = (nowMs / 1000) % PTE.Config.TAX_TICK_SECONDS;

    // 내 자원 실시간 화면 보간
    if (state.myUid && state.lords[state.myUid]) {
      const res = settlePlayerResourcesUpTo(state, state.myUid, nowMs);
      out.grantedCharges = res.grantedCharges || 0;
    }

    // 점령지 수비 병력 및 보호막/도전자 버프 로컬 화면 보간
    Object.keys(state.castles || {}).forEach(function (cId) {
      const c = state.castles[cId];
      if (c && c.ownerId) {
        recoverCastleGarrison(state, cId, elapsedSec);
      }
      if (c && c.shieldExpiresAtSec && elapsedSec >= c.shieldExpiresAtSec) {
        c.shieldExpiresAtSec = 0;
      }
      if (c && c.challengerBuff && elapsedSec >= c.challengerBuff.expiresAtSec) {
        c.challengerBuff = null;
      }
    });

    // 정규 시즌 스케줄 경계 감지 (금요일 23:00 정산·주말 정비 / 월요일 08:00 개막)
    if (!state.season.isPreseason) {
      if (state.season.status === 'active' && state.season.endMs && nowMs >= state.season.endMs) {
        out.needsSeasonSettle = true;
      } else if (state.season.status === 'offseason' && state.season.nextStartMs && nowMs >= state.season.nextStartMs) {
        out.needsSeasonLaunch = true;
      }
    }

    return out;
  }

  // ========================
  // 10. 방장 전용 테스트 치트 (멀티플레이 안전형)
  // ========================

  function cheatAddGold(state, amount) {
    const me = getMyLord(state);
    if (!me) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    me.gold += amount;
    return { ok: true, msg: '[방장 테스트] 골드 +' + amount.toLocaleString() + ' 추가' };
  }

  function cheatAddOres(state, amount) {
    const me = getMyLord(state);
    if (!me) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      me.ores[mId] = (me.ores[mId] || 0) + amount;
    });
    return { ok: true, msg: '[방장 테스트] 8종 광석(구리~오리하르콘) 각 +' + amount.toLocaleString() + ' 추가' };
  }

  function cheatRestoreCharges(state) {
    const me = getMyLord(state);
    if (!me) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    const cap = getLordMaxStoredCharges(me);
    me.dailyCharges = cap;
    return { ok: true, msg: '[방장 테스트] 병력 충전권 최대 누적 한도(' + cap + '회) 회복' };
  }

  function cheatAddTestScore(state, amount) {
    const me = getMyLord(state);
    if (!me) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    me.territoryScoreBanked = (me.territoryScoreBanked || 0) + (amount || 5000);
    me.stats.siegeWins = (me.stats.siegeWins || 0) + 5;
    me.stats.defenseWins = (me.stats.defenseWins || 0) + 5;
    return { ok: true, msg: '[방장 테스트] 영토 점수 +' + (amount || 5000).toLocaleString() + '점 및 공성/수비 기록 추가' };
  }

  // ========================
  // 10. 초반 10초 요약 카드 & 6단계 시즌 개막 퀘스트
  // ========================

  function syncTutorialForSeason(state, lord) {
    if (!lord) return PTE.State.createDefaultTutorial(true);
    const hasSeason = !!(state && state.season);
    const curSeasonNum = hasSeason && typeof state.season.number === 'number'
      ? Math.max(1, Math.floor(state.season.number))
      : 1;
    const curResetToken = hasSeason && typeof state.season.seasonResetToken === 'number'
      ? state.season.seasonResetToken
      : 0;

    if (!lord.tutorial || typeof lord.tutorial !== 'object') {
      lord.tutorial = PTE.State.createDefaultTutorial(true, {
        seasonNumber: curSeasonNum,
        resetToken: curResetToken
      });
      return lord.tutorial;
    }

    if (
      !Array.isArray(lord.tutorial.claimedSteps) ||
      typeof lord.tutorial.seasonNumber !== 'number' ||
      typeof lord.tutorial.resetToken !== 'number'
    ) {
      lord.tutorial = PTE.State.normalizeTutorial(lord.tutorial);
    }

    if (
      hasSeason &&
      (lord.tutorial.seasonNumber !== curSeasonNum || lord.tutorial.resetToken !== curResetToken)
    ) {
      // 새 시즌 개막 또는 방장 시즌 초기화 시 퀘스트 진행도 자동 초기화 (introSeen 유지)
      lord.tutorial = PTE.State.createSeasonResetTutorial(lord.tutorial, curSeasonNum, curResetToken);
    }
    return lord.tutorial;
  }

  function getLordTutorial(lord, state) {
    if (state) return syncTutorialForSeason(state, lord);
    if (!lord) return PTE.State.createDefaultTutorial(true);
    if (!lord.tutorial || typeof lord.tutorial !== 'object') {
      lord.tutorial = PTE.State.createDefaultTutorial(true);
      return lord.tutorial;
    }
    if (
      !Array.isArray(lord.tutorial.claimedSteps) ||
      typeof lord.tutorial.seasonNumber !== 'number' ||
      typeof lord.tutorial.resetToken !== 'number'
    ) {
      lord.tutorial = PTE.State.normalizeTutorial(lord.tutorial);
    }
    return lord.tutorial;
  }

  function hasAnyEquippedItem(lord) {
    if (!lord || !lord.equipment) return false;
    for (let u = 0; u < PTE.Config.UNIT_ORDER.length; u++) {
      const unitId = PTE.Config.UNIT_ORDER[u];
      const set = lord.equipment[unitId];
      if (!set) continue;
      for (let s = 0; s < PTE.Config.EQUIP_SLOTS.length; s++) {
        if (set[PTE.Config.EQUIP_SLOTS[s].id]) return true;
      }
    }
    return false;
  }

  function getStarterSmallCastleForLord(state, lord) {
    if (!state || !lord) return null;
    const myStarter = PTE.Config.CASTLES_MAP.find(function (c) {
      return c.isStarterSmall && c.starterForCapital === lord.capitalId;
    });
    if (myStarter && state.castles[myStarter.id] && !state.castles[myStarter.id].ownerId) {
      return myStarter;
    }
    const anyNeutralStarter = PTE.Config.CASTLES_MAP.find(function (c) {
      return c.isStarterSmall && state.castles[c.id] && !state.castles[c.id].ownerId;
    });
    if (anyNeutralStarter) return anyNeutralStarter;
    const anyNeutralSmall = PTE.Config.CASTLES_MAP.find(function (c) {
      return c.type === 'small' && state.castles[c.id] && !state.castles[c.id].ownerId;
    });
    return anyNeutralSmall || myStarter || PTE.Config.CASTLES_MAP.find(function (c) { return c.type === 'small'; }) || null;
  }

  function isGuideMissionConditionMet(state, lord, step) {
    if (!lord) return false;
    const tut = getLordTutorial(lord, state);
    if (step === 1) {
      return !!((lord.stats && lord.stats.itemsCrafted >= 1) ||
        hasAnyEquippedItem(lord) ||
        (Array.isArray(lord.inventory) && lord.inventory.length > 0) ||
        lord.pendingCraft);
    }
    if (step === 2) {
      return hasAnyEquippedItem(lord);
    }
    if (step === 3) {
      return getLordMineTotalCleared(lord) >= 1;
    }
    if (step === 4) {
      return !!((lord.research && lord.research.dailyCharges >= 1));
    }
    if (step === 5) {
      const ownedSmall = getLordOwnedCaptureableCastles(state, lord.id).some(function (cfg) {
        return cfg.type === 'small';
      });
      return ownedSmall || !!((lord.stats && lord.stats.castlesCaptured >= 1));
    }
    if (step === 6) {
      if (tut.garrisonSavedOnce) return true;
      // 기존 유저 소급 완료 판별: 이미 성을 점령하고 수비 병력 목표를 1명 이상 배치한 상태
      if (tut.isLegacyUser) {
        const owned = getLordOwnedCaptureableCastles(state, lord.id);
        for (let i = 0; i < owned.length; i++) {
          const rt = state.castles && state.castles[owned[i].id];
          if (rt && rt.garrison && rt.garrison.target && getTotalTroops(rt.garrison.target) >= 1) {
            return true;
          }
        }
      }
      return false;
    }
    return false;
  }

  function getGuideMissionStatus(state, lordId) {
    const targetId = lordId || getMyLordId(state);
    const lord = targetId && state && state.lords ? state.lords[targetId] : null;
    const missions = PTE.Config.GUIDE_MISSIONS || [];
    if (!lord) {
      return {
        completedAll: true,
        guideHidden: true,
        introSeen: true,
        totalSteps: missions.length,
        claimedCount: 0,
        currentMission: null,
        steps: []
      };
    }

    const tut = getLordTutorial(lord, state);
    const steps = missions.map(function (m) {
      const isClaimed = tut.claimedSteps.indexOf(m.step) !== -1;
      const isMet = isClaimed || isGuideMissionConditionMet(state, lord, m.step);
      return {
        step: m.step,
        title: m.title,
        shortTitle: m.shortTitle,
        rewardText: m.rewardText,
        rewards: m.rewards,
        targetTab: m.targetTab,
        researchCategory: m.researchCategory || null,
        highlightSelector: m.highlightSelector || null,
        isClaimed: isClaimed,
        isMet: isMet,
        canClaim: !isClaimed && isMet
      };
    });

    const currentMission = steps.find(function (s) { return !s.isClaimed; }) || null;
    const completedAll = tut.completedAll || !currentMission;

    return {
      completedAll: completedAll,
      guideHidden: !!tut.guideHidden,
      introSeen: !!tut.introSeen,
      totalSteps: missions.length,
      claimedCount: tut.claimedSteps.length,
      currentMission: currentMission,
      steps: steps
    };
  }

  function claimGuideMissionReward(state, lordId, step) {
    const targetId = lordId || getMyLordId(state);
    const lord = targetId && state && state.lords ? state.lords[targetId] : null;
    if (!lord) return { ok: false, msg: '플레이어 정보를 찾을 수 없습니다.' };

    const missions = PTE.Config.GUIDE_MISSIONS || [];
    const mDef = missions.find(function (m) { return m.step === step; });
    if (!mDef) return { ok: false, msg: '잘못된 가이드 미션 단계입니다.' };

    const tut = getLordTutorial(lord, state);
    if (tut.claimedSteps.indexOf(step) !== -1) {
      return { ok: false, msg: '이미 보상을 수령한 미션입니다.' };
    }
    if (!isGuideMissionConditionMet(state, lord, step)) {
      return { ok: false, msg: '아직 미션 조건을 달성하지 않았습니다.' };
    }

    const rw = mDef.rewards || {};
    const rewardParts = [];
    if (rw.gold > 0) {
      lord.gold = (lord.gold || 0) + rw.gold;
      rewardParts.push(rw.gold.toLocaleString() + ' G');
    }
    if (rw.ores) {
      Object.keys(rw.ores).forEach(function (oreId) {
        const amt = rw.ores[oreId] || 0;
        if (amt > 0) {
          lord.ores[oreId] = (lord.ores[oreId] || 0) + amt;
          const mInfo = PTE.Config.MINERALS[oreId];
          rewardParts.push((mInfo ? mInfo.name : oreId) + ' 광석 ' + amt + '개');
        }
      });
    }
    if (rw.charges > 0) {
      lord.dailyCharges = (lord.dailyCharges || 0) + rw.charges;
      rewardParts.push('병력 충전권 +' + rw.charges + '회');
    }

    tut.claimedSteps.push(step);
    tut.claimedSteps.sort(function (a, b) { return a - b; });
    const allDone = tut.claimedSteps.length >= missions.length;
    if (allDone) {
      tut.completedAll = true;
    }

    const rewardSummary = rewardParts.join(' + ');
    const seasonNum = (state && state.season && state.season.number) || 1;
    const msg = allDone
      ? '🎉 제' + seasonNum + '시즌 개막 퀘스트 6단계 모두 완료! (' + rewardSummary + ' 수령) 이제 대륙의 황제를 향해 진군하세요!'
      : '🎁 시즌 개막 퀘스트 ' + step + '단계 완료 보상 수령: ' + rewardSummary;

    return {
      ok: true,
      step: step,
      completedAll: allDone,
      rewardSummary: rewardSummary,
      msg: msg
    };
  }

  function markTutorialIntroSeen(state, lordId) {
    const targetId = lordId || getMyLordId(state);
    const lord = targetId && state && state.lords ? state.lords[targetId] : null;
    if (!lord) return { ok: false };
    const tut = getLordTutorial(lord, state);
    tut.introSeen = true;
    return { ok: true };
  }

  function setGuideBannerHidden(state, lordId, hidden) {
    const targetId = lordId || getMyLordId(state);
    const lord = targetId && state && state.lords ? state.lords[targetId] : null;
    if (!lord) return { ok: false };
    const tut = getLordTutorial(lord, state);
    tut.guideHidden = !!hidden;
    return { ok: true, hidden: tut.guideHidden };
  }

  PTE.Engine = {
    getMyLordId: getMyLordId,
    getMyLord: getMyLord,
    getEmptyCapitals: getEmptyCapitals,
    getOccupiedCapitalsCount: getOccupiedCapitalsCount,
    isEmptyCapital: isEmptyCapital,
    getVirtualNowMs: getVirtualNowMs,
    getSeasonDurationSec: getSeasonDurationSec,
    getSeasonElapsedSec: getSeasonElapsedSec,
    getCurrentKstLabel: getCurrentKstLabel,
    getSecondsUntilNextDaily08Kst: getSecondsUntilNextDaily08Kst,
    isPrevChampion: isPrevChampion,
    getLordActiveTitleBuff: getLordActiveTitleBuff,
    formatLordLabel: formatLordLabel,
    validateSetupNames: validateSetupNames,
    setBattleAnimEnabled: setBattleAnimEnabled,
    toggleBattleAnimSpeed: toggleBattleAnimSpeed,
    getTotalTroops: getTotalTroops,
    distributeTroops: distributeTroops,
    getLordMaxTroops: getLordMaxTroops,
    getLordGarrisonTotalRatio: getLordGarrisonTotalRatio,
    getLordMaxGarrisonPool: getLordMaxGarrisonPool,
    getCastleGarrisonCap: getCastleGarrisonCap,
    getCastleRecoveryRatePerHour: getCastleRecoveryRatePerHour,
    getLordOwnedCaptureableCastles: getLordOwnedCaptureableCastles,
    getLordGarrisonSummary: getLordGarrisonSummary,
    recoverCastleGarrison: recoverCastleGarrison,
    setCastleGarrison: setCastleGarrison,
    setAllCastleGarrisons: setAllCastleGarrisons,
    initCapturedCastleGarrison: initCapturedCastleGarrison,
    getSeasonBalancePatch: getSeasonBalancePatch,
    formatSeasonBalancePatchSummary: formatSeasonBalancePatchSummary,
    generateSeasonBalancePatch: generateSeasonBalancePatch,
    buildRankedCapitalGroups: buildRankedCapitalGroups,
    buildSeatingPreviewFromRankings: buildSeatingPreviewFromRankings,
    assignShuffledCapitals: assignShuffledCapitals,
    getResearchCost: getResearchCost,
    getLordDailyChargeGrant: getLordDailyChargeGrant,
    getLordMaxStoredCharges: getLordMaxStoredCharges,
    getLordMaxDailyCharges: getLordMaxStoredCharges,
    getCastleConfig: getCastleConfig,
    getCastleName: getCastleName,
    getLordCastles: getLordCastles,
    getSeasonRemainingSeconds: getSeasonRemainingSeconds,
    getOffseasonRemainingSeconds: getOffseasonRemainingSeconds,
    isFinalDayDoubleScore: isFinalDayDoubleScore,
    computeWeightedScoreHours: computeWeightedScoreHours,
    bankCastleScore: bankCastleScore,
    bankAllCastlesScore: bankAllCastlesScore,
    getLordTerritoryScore: getLordTerritoryScore,
    getLordMineScore: getLordMineScore,
    getLordMineTotalCleared: getLordMineTotalCleared,
    getLordSeasonScores: getLordSeasonScores,
    getChallengerBuffRemainingSec: getChallengerBuffRemainingSec,
    isChallengerBuffActive: isChallengerBuffActive,
    getLordOwnedGrandCastleCount: getLordOwnedGrandCastleCount,
    getAntiEmpireRaidInfo: getAntiEmpireRaidInfo,
    isCastleAdjacentToLord: isCastleAdjacentToLord,
    getAttackableCastleIds: getAttackableCastleIds,
    getCastleShieldDurationSec: getCastleShieldDurationSec,
    getCastleShieldRemainingSec: getCastleShieldRemainingSec,
    isCastleShielded: isCastleShielded,
    getCastleScoutIntel: getCastleScoutIntel,
    getTaxIncomePerTick: getTaxIncomePerTick,
    getTaxIncomePerMin: getTaxIncomePerMin,
    getMiningRatesPerMin: getMiningRatesPerMin,
    getDefenseRecoveryMultiplier: getDefenseRecoveryMultiplier,
    getLordCounterBonus: getLordCounterBonus,
    getSalvageRefundRate: getSalvageRefundRate,
    getHighestUnlockedForgeTier: getHighestUnlockedForgeTier,
    getCraftLevelBonus: getCraftLevelBonus,
    getCraftOreCost: getCraftOreCost,
    getNextMineGlobalStage: getNextMineGlobalStage,
    computeDefenseReduction: computeDefenseReduction,
    getTierLevelMultiplier: getTierLevelMultiplier,
    computeItemMainStats: computeItemMainStats,
    getEffectiveItemMainStats: getEffectiveItemMainStats,
    applyRaidBuffToAllUnitStats: applyRaidBuffToAllUnitStats,
    computeUnitStats: computeUnitStats,
    computeAllUnitStats: computeAllUnitStats,
    computeArmyPower: computeArmyPower,
    computeSidePower: computeSidePower,
    getCastleDefenderSide: getCastleDefenderSide,
    simulateBattle: simulateBattle,
    upgradeBarracks: upgradeBarracks,
    setFormationRatio: setFormationRatio,
    rechargeTroops: rechargeTroops,
    upgradeResearch: upgradeResearch,
    upgradeForge: upgradeForge,
    promoteForge: promoteForge,
    getAutoSalvageSettings: getAutoSalvageSettings,
    setAutoSalvageEnabled: setAutoSalvageEnabled,
    setProtectTwoSubOptions: setProtectTwoSubOptions,
    toggleProtectedSubOption: toggleProtectedSubOption,
    computeItemBaseScore: computeItemBaseScore,
    getItemProtectionReasons: getItemProtectionReasons,
    evaluateItemAgainstEquipped: evaluateItemAgainstEquipped,
    craftEquipment: craftEquipment,
    craftEquipmentBatch: craftEquipmentBatch,
    storePendingCraftToInventory: storePendingCraftToInventory,
    equipPendingCraft: equipPendingCraft,
    salvagePendingCraft: salvagePendingCraft,
    equipInventoryItem: equipInventoryItem,
    salvageInventoryItem: salvageInventoryItem,
    toggleInventoryItemLock: toggleInventoryItemLock,
    previewBulkSalvage: previewBulkSalvage,
    executeBulkSalvage: executeBulkSalvage,
    cleanInventoryInferior: cleanInventoryInferior,
    getOreSaleOverview: getOreSaleOverview,
    sellLowerTierOre: sellLowerTierOre,
    sellAllLowerTierOres: sellAllLowerTierOres,
    getLordRelicBonuses: getLordRelicBonuses,
    getLowerTierMineralIds: getLowerTierMineralIds,
    getRareMaterialForMineral: getRareMaterialForMineral,
    refineLowerOreToMaterial: refineLowerOreToMaterial,
    startExpedition: startExpedition,
    claimExpedition: claimExpedition,
    craftRelic: craftRelic,
    toggleEquipRelic: toggleEquipRelic,
    getSubOptionRefinePreview: getSubOptionRefinePreview,
    refineEquipmentSubOption: refineEquipmentSubOption,
    syncSiegeWorkshopDaily: syncSiegeWorkshopDaily,
    isCastleWallReinforced: isCastleWallReinforced,
    startSiegeWorkshopCraft: startSiegeWorkshopCraft,
    claimSiegeWorkshopCraft: claimSiegeWorkshopCraft,
    installWallReinforcement: installWallReinforcement,
    hasReadyWorkshopOrExpedition: hasReadyWorkshopOrExpedition,
    challengeMine: challengeMine,
    attackCastle: attackCastle,
    getLordRankings: getLordRankings,
    buildSelectableBuffsForTitles: buildSelectableBuffsForTitles,
    settleCurrentSeason: settleCurrentSeason,
    preselectNextSeasonTitle: preselectNextSeasonTitle,
    confirmLoginTitleChoice: confirmLoginTitleChoice,
    launchNextSeasonAtWeek: launchNextSeasonAtWeek,
    buildHostAdvanceNextSeason: buildHostAdvanceNextSeason,
    buildHostCleanResetCurrentSeason: buildHostCleanResetCurrentSeason,
    buildHostCleanResetToSeasonOne: buildHostCleanResetToSeasonOne,
    settlePlayerResourcesUpTo: settlePlayerResourcesUpTo,
    tickLocalDisplay: tickLocalDisplay,
    addChronicle: addChronicle,
    cheatAddGold: cheatAddGold,
    cheatAddOres: cheatAddOres,
    cheatRestoreCharges: cheatRestoreCharges,
    cheatAddTestScore: cheatAddTestScore,
    syncTutorialForSeason: syncTutorialForSeason,
    getLordTutorial: getLordTutorial,
    getStarterSmallCastleForLord: getStarterSmallCastleForLord,
    isGuideMissionConditionMet: isGuideMissionConditionMet,
    getGuideMissionStatus: getGuideMissionStatus,
    claimGuideMissionReward: claimGuideMissionReward,
    markTutorialIntroSeen: markTutorialIntroSeen,
    setGuideBannerHidden: setGuideBannerHidden
  };
})(window);
