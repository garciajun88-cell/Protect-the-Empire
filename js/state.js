/**
 * Protect the Empire - Multiplayer Game State & Firestore Data Models (v6)
 * - Firebase Auth + Firestore 8인 실시간 멀티플레이 구조
 * - AI 영주 제거: 8개 본성은 최초 모두 [빈 본성(불가침)] 상태로 시작
 * - 시작 자원 [골드 1,500 G, 구리 광석 180개]
 * - 타임스탬프 기반 오프라인/실시간 정산 (매초 서버 쓰기 없음)
 */
(function (global) {
  'use strict';

  const PTE = (global.PTE = global.PTE || {});
  const STATE_VERSION = 6;
  const LOCAL_PREFS_KEY = 'pte_mp_local_prefs_v6';

  function normalizeBuffId(buffId) {
    if (buffId === 'champion_mining' || buffId === 'champion_tax') return 'champion';
    if (buffId && PTE.Config.TITLE_BUFF_OPTIONS[buffId]) return buffId;
    return null;
  }

  function createEmptyOres(initialCopper) {
    const ores = {};
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      ores[mId] = mId === 'copper' ? (initialCopper || 0) : 0;
    });
    return ores;
  }

  function createEmptyMineCleared() {
    const cleared = {};
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      cleared[mId] = 0;
    });
    return cleared;
  }

  function createInitialForgeStages() {
    const stages = {};
    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      stages[mId] = mId === 'copper' ? 1 : 0;
    });
    return stages;
  }

  function createEmptyResearch() {
    const res = {};
    PTE.Config.RESEARCH_ORDER.forEach(function (rId) {
      res[rId] = 0;
    });
    return res;
  }

  function createEmptyRareMaterials() {
    const out = {};
    PTE.Config.RARE_MATERIAL_ORDER.forEach(function (mId) {
      out[mId] = 0;
    });
    return out;
  }

  function createEmptyRefinePity() {
    const out = {};
    PTE.Config.RARE_MATERIAL_ORDER.forEach(function (mId) {
      out[mId] = 0;
    });
    return out;
  }

  function createEmptyRelics() {
    return {
      blueprints: [],
      owned: [],
      equipped: []
    };
  }

  function createEmptyExpedition() {
    return {
      active: null,
      progressPct: 0,
      completedCount: 0
    };
  }

  function createEmptySiegeWorkshop(nowMs) {
    return {
      dateKey: PTE.Config.getKstDateKey(nowMs),
      stock: {
        catapult: 0,
        wall_reinforce: 0
      },
      crafting: {
        catapult: null,
        wall_reinforce: null
      }
    };
  }

  function normalizeSiegeWorkshop(raw, nowMs) {
    const today = PTE.Config.getKstDateKey(nowMs);
    const def = createEmptySiegeWorkshop(nowMs);
    if (!raw || typeof raw !== 'object') return def;
    const savedKey = typeof raw.dateKey === 'string' ? raw.dateKey : today;
    if (savedKey !== today) {
      // 당일 제작 물품만 사용 가능: 날짜가 바뀌면 재고·미수령 제작 모두 자동 만료
      return def;
    }
    def.dateKey = today;
    if (raw.stock && typeof raw.stock === 'object') {
      def.stock.catapult = Math.max(0, Math.min(PTE.Config.SIEGE_WORKSHOP_CONFIG.catapult.maxDailyStock, Math.floor(Number(raw.stock.catapult) || 0)));
      def.stock.wall_reinforce = Math.max(0, Math.min(PTE.Config.SIEGE_WORKSHOP_CONFIG.wall_reinforce.maxDailyStock, Math.floor(Number(raw.stock.wall_reinforce) || 0)));
    }
    if (raw.crafting && typeof raw.crafting === 'object') {
      ['catapult', 'wall_reinforce'].forEach(function (k) {
        const c = raw.crafting[k];
        if (c && typeof c === 'object' && c.dateKey === today && typeof c.endsAtMs === 'number') {
          def.crafting[k] = {
            itemType: k,
            mineralId: c.mineralId || 'copper',
            dateKey: today,
            startedAtMs: typeof c.startedAtMs === 'number' ? c.startedAtMs : (c.endsAtMs - PTE.Config.SIEGE_WORKSHOP_CONFIG[k].craftDurationSec * 1000),
            endsAtMs: c.endsAtMs
          };
        }
      });
    }
    return def;
  }

  function createDefaultAutoSalvage() {
    const protectedSubOptions = {};
    PTE.Config.SUB_OPTION_KEYS.forEach(function (k) {
      protectedSubOptions[k] = false;
    });
    return {
      enabled: true,
      protectTwoSubOptions: true,
      protectedSubOptions: protectedSubOptions
    };
  }

  function normalizeAutoSalvage(raw) {
    const def = createDefaultAutoSalvage();
    if (!raw || typeof raw !== 'object') return def;
    def.enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
    def.protectTwoSubOptions = typeof raw.protectTwoSubOptions === 'boolean' ? raw.protectTwoSubOptions : true;
    if (raw.protectedSubOptions && typeof raw.protectedSubOptions === 'object') {
      PTE.Config.SUB_OPTION_KEYS.forEach(function (k) {
        if (typeof raw.protectedSubOptions[k] === 'boolean') {
          def.protectedSubOptions[k] = raw.protectedSubOptions[k];
        }
      });
    }
    return def;
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      showBattleAnim: typeof src.showBattleAnim === 'boolean' ? src.showBattleAnim : true,
      battleAnimSpeed: src.battleAnimSpeed === 2 ? 2 : 1,
      autoSalvage: normalizeAutoSalvage(src.autoSalvage)
    };
  }

  function createDefaultTutorial(isLegacy, seasonContext) {
    const ctx = seasonContext && typeof seasonContext === 'object' ? seasonContext : {};
    return {
      introSeen: !!isLegacy,
      guideHidden: false,
      claimedSteps: [],
      completedAll: false,
      garrisonSavedOnce: false,
      isLegacyUser: !!isLegacy,
      seasonNumber: typeof ctx.seasonNumber === 'number' && !isNaN(ctx.seasonNumber)
        ? Math.max(1, Math.floor(ctx.seasonNumber))
        : 1,
      resetToken: typeof ctx.resetToken === 'number' && !isNaN(ctx.resetToken)
        ? ctx.resetToken
        : 0
    };
  }

  function createSeasonResetTutorial(prevTutorial, seasonNumber, resetToken) {
    return {
      introSeen: !!(prevTutorial && prevTutorial.introSeen),
      guideHidden: false,
      claimedSteps: [],
      completedAll: false,
      garrisonSavedOnce: false,
      isLegacyUser: false,
      seasonNumber: typeof seasonNumber === 'number' && !isNaN(seasonNumber)
        ? Math.max(1, Math.floor(seasonNumber))
        : 1,
      resetToken: typeof resetToken === 'number' && !isNaN(resetToken)
        ? resetToken
        : 0
    };
  }

  function normalizeTutorial(raw, fallbackContext) {
    const fb = fallbackContext && typeof fallbackContext === 'object' ? fallbackContext : {};
    const fbSeason = typeof fb.seasonNumber === 'number' && !isNaN(fb.seasonNumber)
      ? Math.max(1, Math.floor(fb.seasonNumber))
      : 1;
    const fbToken = typeof fb.resetToken === 'number' && !isNaN(fb.resetToken)
      ? fb.resetToken
      : 0;

    if (!raw || typeof raw !== 'object') {
      return createDefaultTutorial(true, { seasonNumber: fbSeason, resetToken: fbToken });
    }
    const maxStep = PTE.Config.GUIDE_MISSIONS ? PTE.Config.GUIDE_MISSIONS.length : 6;
    const uniqueClaimed = [];
    if (Array.isArray(raw.claimedSteps)) {
      raw.claimedSteps.forEach(function (n) {
        const num = Math.floor(Number(n));
        if (num >= 1 && num <= maxStep && uniqueClaimed.indexOf(num) === -1) {
          uniqueClaimed.push(num);
        }
      });
      uniqueClaimed.sort(function (a, b) { return a - b; });
    }
    const seasonNumber = typeof raw.seasonNumber === 'number' && !isNaN(raw.seasonNumber)
      ? Math.max(1, Math.floor(raw.seasonNumber))
      : fbSeason;
    const resetToken = typeof raw.resetToken === 'number' && !isNaN(raw.resetToken)
      ? raw.resetToken
      : fbToken;

    return {
      introSeen: typeof raw.introSeen === 'boolean' ? raw.introSeen : true,
      guideHidden: !!raw.guideHidden,
      claimedSteps: uniqueClaimed,
      completedAll: !!raw.completedAll || uniqueClaimed.length >= maxStep,
      garrisonSavedOnce: !!raw.garrisonSavedOnce,
      isLegacyUser: !!raw.isLegacyUser,
      seasonNumber: seasonNumber,
      resetToken: resetToken
    };
  }

  function createEmptyEquipment() {
    const eq = {};
    PTE.Config.UNIT_ORDER.forEach(function (unitId) {
      eq[unitId] = {};
      PTE.Config.EQUIP_SLOTS.forEach(function (slot) {
        eq[unitId][slot.id] = null;
      });
    });
    return eq;
  }

  function createEmptyGarrison(syncSec) {
    const t = typeof syncSec === 'number' ? syncSec : 0;
    return {
      target: { infantry: 0, cavalry: 0, archer: 0 },
      current: { infantry: 0, cavalry: 0, archer: 0 },
      currentExact: { infantry: 0, cavalry: 0, archer: 0 },
      lastRecoveredAtSec: t
    };
  }

  function sanitizeGarrisonTriplet(obj) {
    const src = obj || {};
    return {
      infantry: Math.max(0, Math.round(Number(src.infantry) || 0)),
      cavalry: Math.max(0, Math.round(Number(src.cavalry) || 0)),
      archer: Math.max(0, Math.round(Number(src.archer) || 0))
    };
  }

  function getCapitalSlotById(capitalId) {
    return PTE.Config.CAPITAL_SLOTS.find(function (s) { return s.capitalId === capitalId; }) || PTE.Config.CAPITAL_SLOTS[0];
  }

  /**
   * 신규/시즌 초기화 플레이어 문서 생성 (Firestore players/{uid})
   */
  function createInitialPlayerDoc(params) {
    const p = params || {};
    const nowMs = typeof p.nowMs === 'number' ? p.nowMs : Date.now();
    const startMaxTroops = PTE.Config.BARRACKS_CONFIG.maxTroopsAt(1);
    const ratio = p.formationRatio || { infantry: 34, cavalry: 33, archer: 33 };
    const inf = Math.round((startMaxTroops * ratio.infantry) / 100);
    const cav = Math.round((startMaxTroops * ratio.cavalry) / 100);
    const arc = Math.max(0, startMaxTroops - inf - cav);
    const sr = PTE.Config.START_RESOURCES;
    const slot = getCapitalSlotById(p.capitalId);

    return {
      id: p.uid,
      uid: p.uid,
      username: p.username || '',
      name: p.name || '',
      kingdomName: p.kingdomName || '',
      title: p.kingdomName || '신생 제국',
      color: p.color || slot.color,
      capitalId: p.capitalId || slot.capitalId,

      // 시작 자원 [골드 1,500 G, 구리 광석 180개]
      gold: sr.gold,
      ores: createEmptyOres(sr.copperOre),

      barracksLevel: 1,
      dailyCharges: PTE.Config.BARRACKS_CONFIG.baseDailyCharges,
      formationRatio: {
        infantry: ratio.infantry,
        cavalry: ratio.cavalry,
        archer: ratio.archer
      },
      troops: {
        infantry: inf,
        cavalry: cav,
        archer: arc
      },

      mineCleared: createEmptyMineCleared(),
      forgeStages: createInitialForgeStages(),
      equipment: createEmptyEquipment(),
      inventory: [],
      pendingCraft: null,
      research: createEmptyResearch(),
      rareMaterials: createEmptyRareMaterials(),
      refinePity: createEmptyRefinePity(),
      relics: createEmptyRelics(),
      expedition: createEmptyExpedition(),
      siegeWorkshop: createEmptySiegeWorkshop(nowMs),

      territoryScoreBanked: 0,
      earnedPrevTitles: Array.isArray(p.earnedPrevTitles) ? p.earnedPrevTitles.slice() : [],
      activeTitleBuffId: normalizeBuffId(p.activeTitleBuffId),
      preselectedTitleBuffId: normalizeBuffId(p.preselectedTitleBuffId),
      pendingTitleChoices: p.pendingTitleChoices || null,
      needsLoginTitleChoice: !!p.needsLoginTitleChoice,

      lastResourceSyncMs: nowMs,
      lastDailyGrantDayIndex: PTE.Config.getKstDayIndex(nowMs),
      seasonNumber: typeof p.seasonNumber === 'number' && !isNaN(p.seasonNumber) ? Math.max(1, Math.floor(p.seasonNumber)) : 1,
      seasonResetToken: typeof p.seasonResetToken === 'number' && !isNaN(p.seasonResetToken) ? p.seasonResetToken : 0,
      settings: normalizeSettings(p.settings),
      tutorial: p.tutorial
        ? normalizeTutorial(p.tutorial, { seasonNumber: p.seasonNumber, resetToken: p.seasonResetToken })
        : createDefaultTutorial(false, { seasonNumber: p.seasonNumber, resetToken: p.seasonResetToken }),

      stats: {
        battlesWon: 0,
        battlesLost: 0,
        siegeWins: 0,
        defenseWins: 0,
        castlesCaptured: 0,
        itemsCrafted: 0
      },
      createdAtMs: p.createdAtMs || nowMs,
      updatedAtMs: nowMs
    };
  }

  function normalizePlayerDoc(raw, myUid) {
    if (!raw || !raw.uid && !raw.id) return null;
    const uid = raw.uid || raw.id;
    const nowMs = Date.now();
    const base = createInitialPlayerDoc({
      uid: uid,
      username: raw.username || '',
      name: raw.name || '',
      kingdomName: raw.kingdomName || '',
      capitalId: raw.capitalId || 'cap_0',
      color: raw.color,
      nowMs: typeof raw.lastResourceSyncMs === 'number' ? raw.lastResourceSyncMs : nowMs,
      createdAtMs: raw.createdAtMs || nowMs,
      settings: raw.settings
    });

    base.title = raw.kingdomName || raw.title || base.title;
    base.gold = typeof raw.gold === 'number' && !isNaN(raw.gold) ? raw.gold : base.gold;
    base.barracksLevel = typeof raw.barracksLevel === 'number' ? Math.max(1, raw.barracksLevel) : 1;
    base.dailyCharges = typeof raw.dailyCharges === 'number' ? Math.max(0, raw.dailyCharges) : base.dailyCharges;
    if (raw.formationRatio) {
      base.formationRatio = {
        infantry: Number(raw.formationRatio.infantry) || 0,
        cavalry: Number(raw.formationRatio.cavalry) || 0,
        archer: Number(raw.formationRatio.archer) || 0
      };
    }
    if (raw.troops) {
      base.troops = sanitizeGarrisonTriplet(raw.troops);
    }

    PTE.Config.MINERAL_ORDER.forEach(function (mId) {
      if (raw.ores && typeof raw.ores[mId] === 'number' && !isNaN(raw.ores[mId])) {
        base.ores[mId] = Math.max(0, raw.ores[mId]);
      }
      if (raw.mineCleared && typeof raw.mineCleared[mId] === 'number') {
        base.mineCleared[mId] = Math.max(0, Math.min(20, Math.floor(raw.mineCleared[mId])));
      }
      if (raw.forgeStages && typeof raw.forgeStages[mId] === 'number') {
        base.forgeStages[mId] = Math.max(0, Math.min(5, Math.floor(raw.forgeStages[mId])));
      }
    });

    PTE.Config.UNIT_ORDER.forEach(function (u) {
      PTE.Config.EQUIP_SLOTS.forEach(function (sl) {
        if (raw.equipment && raw.equipment[u] && raw.equipment[u][sl.id]) {
          base.equipment[u][sl.id] = raw.equipment[u][sl.id];
        }
      });
    });

    base.inventory = Array.isArray(raw.inventory) ? raw.inventory.slice() : [];
    base.pendingCraft = raw.pendingCraft || null;

    PTE.Config.RESEARCH_ORDER.forEach(function (rId) {
      const maxLv = PTE.Config.RESEARCH_CONFIG[rId].maxLevel;
      if (raw.research && typeof raw.research[rId] === 'number') {
        base.research[rId] = Math.max(0, Math.min(maxLv, Math.floor(raw.research[rId])));
      }
    });

    PTE.Config.RARE_MATERIAL_ORDER.forEach(function (rmId) {
      if (raw.rareMaterials && typeof raw.rareMaterials[rmId] === 'number' && !isNaN(raw.rareMaterials[rmId])) {
        base.rareMaterials[rmId] = Math.max(0, Math.floor(raw.rareMaterials[rmId]));
      }
      if (raw.refinePity && typeof raw.refinePity[rmId] === 'number' && !isNaN(raw.refinePity[rmId])) {
        base.refinePity[rmId] = Math.max(0, Math.min(100, Math.round(raw.refinePity[rmId])));
      }
    });

    if (raw.relics && typeof raw.relics === 'object') {
      const validRelics = PTE.Config.RELICS_CONFIG.items;
      const uniq = function (arr) {
        const out = [];
        (Array.isArray(arr) ? arr : []).forEach(function (id) {
          if (validRelics[id] && out.indexOf(id) === -1) out.push(id);
        });
        return out;
      };
      base.relics = {
        blueprints: uniq(raw.relics.blueprints),
        owned: uniq(raw.relics.owned),
        equipped: uniq(raw.relics.equipped).slice(0, PTE.Config.RELICS_CONFIG.maxEquipped)
      };
      // 장착 유물은 반드시 보유 유물이어야 함
      base.relics.equipped = base.relics.equipped.filter(function (id) {
        return base.relics.owned.indexOf(id) !== -1;
      });
    }

    if (raw.expedition && typeof raw.expedition === 'object') {
      const ex = raw.expedition;
      base.expedition = {
        active: (ex.active && typeof ex.active === 'object' && PTE.Config.EXPEDITION_CONFIG.zones[ex.active.zoneId] && typeof ex.active.endsAtMs === 'number')
          ? {
              zoneId: ex.active.zoneId,
              startedAtMs: typeof ex.active.startedAtMs === 'number' ? ex.active.startedAtMs : nowMs,
              endsAtMs: ex.active.endsAtMs,
              durationSec: Math.max(60, Number(ex.active.durationSec) || PTE.Config.EXPEDITION_CONFIG.zones[ex.active.zoneId].durationSec),
              totalProbPct: Math.max(1, Math.min(100, Number(ex.active.totalProbPct) || PTE.Config.EXPEDITION_CONFIG.zones[ex.active.zoneId].baseBlueprintProbPct)),
              supplyMineral: ex.active.supplyMineral || null,
              supplyQty: Math.max(0, Math.floor(Number(ex.active.supplyQty) || 0))
            }
          : null,
        progressPct: Math.max(0, Math.min(100, Math.round(Number(ex.progressPct) || 0))),
        completedCount: Math.max(0, Math.floor(Number(ex.completedCount) || 0))
      };
    }

    base.siegeWorkshop = normalizeSiegeWorkshop(raw.siegeWorkshop, nowMs);

    base.territoryScoreBanked = typeof raw.territoryScoreBanked === 'number' && !isNaN(raw.territoryScoreBanked) ? raw.territoryScoreBanked : 0;
    base.earnedPrevTitles = Array.isArray(raw.earnedPrevTitles) ? raw.earnedPrevTitles.slice() : [];
    base.activeTitleBuffId = normalizeBuffId(raw.activeTitleBuffId);
    base.preselectedTitleBuffId = normalizeBuffId(raw.preselectedTitleBuffId);
    base.pendingTitleChoices = raw.pendingTitleChoices || null;
    base.needsLoginTitleChoice = !!raw.needsLoginTitleChoice;
    base.lastResourceSyncMs = typeof raw.lastResourceSyncMs === 'number' ? raw.lastResourceSyncMs : nowMs;
    base.lastDailyGrantDayIndex = typeof raw.lastDailyGrantDayIndex === 'number'
      ? raw.lastDailyGrantDayIndex
      : PTE.Config.getKstDayIndex(base.lastResourceSyncMs);
    base.seasonNumber = typeof raw.seasonNumber === 'number' && !isNaN(raw.seasonNumber)
      ? Math.max(1, Math.floor(raw.seasonNumber))
      : 1;
    base.seasonResetToken = typeof raw.seasonResetToken === 'number' && !isNaN(raw.seasonResetToken)
      ? raw.seasonResetToken
      : 0;
    base.settings = normalizeSettings(raw.settings);
    base.tutorial = normalizeTutorial(raw.tutorial, {
      seasonNumber: base.seasonNumber,
      resetToken: base.seasonResetToken
    });
    base.stats = Object.assign(base.stats, raw.stats || {});
    base.updatedAtMs = typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : nowMs;
    base.isPlayer = !!(myUid && uid === myUid);

    return base;
  }

  /**
   * Firestore 저장용 순수 JSON 객체 직렬화 (undefined 및 런타임 전용 플래그 제거)
   */
  function serializePlayerForFirestore(lord) {
    if (!lord) return null;
    const copy = JSON.parse(JSON.stringify(lord));
    delete copy.isPlayer;
    copy.updatedAtMs = Date.now();
    return copy;
  }

  /**
   * 초기 28개 성 맵 생성 (8개 본성 모두 [빈 본성] 상태)
   */
  function createInitialCastles(startSyncSec) {
    const syncSec = typeof startSyncSec === 'number' ? startSyncSec : 0;
    const map = {};
    PTE.Config.CASTLES_MAP.forEach(function (c) {
      const isCap = c.type === 'capital';
      map[c.id] = {
        id: c.id,
        ownerId: null,
        isEmptyCapital: isCap,
        customName: null,
        lastCapturedAt: Math.floor(syncSec),
        scoreSyncedAtSec: syncSec,
        garrisonReadiness: 1.0,
        garrison: createEmptyGarrison(syncSec),
        shieldExpiresAtSec: 0,
        challengerBuff: null,
        wallReinforcement: null
      };
    });
    return map;
  }

  function normalizeCastlesMap(rawCastles, syncSec) {
    const base = createInitialCastles(syncSec);
    if (!rawCastles || typeof rawCastles !== 'object') return base;

    PTE.Config.CASTLES_MAP.forEach(function (cfg) {
      const src = rawCastles[cfg.id];
      if (!src) return;
      const dst = base[cfg.id];
      dst.ownerId = src.ownerId || null;
      dst.isEmptyCapital = cfg.type === 'capital' ? !dst.ownerId : false;
      dst.customName = src.customName || null;
      dst.lastCapturedAt = typeof src.lastCapturedAt === 'number' ? src.lastCapturedAt : 0;
      dst.scoreSyncedAtSec = typeof src.scoreSyncedAtSec === 'number' ? src.scoreSyncedAtSec : 0;
      dst.garrisonReadiness = typeof src.garrisonReadiness === 'number' ? src.garrisonReadiness : 1.0;
      dst.shieldExpiresAtSec = typeof src.shieldExpiresAtSec === 'number' ? src.shieldExpiresAtSec : 0;
      dst.challengerBuff = src.challengerBuff || null;
      dst.wallReinforcement = (
        src.wallReinforcement &&
        typeof src.wallReinforcement === 'object' &&
        dst.ownerId &&
        src.wallReinforcement.ownerId === dst.ownerId &&
        typeof src.wallReinforcement.validDateKey === 'string'
      )
        ? {
            ownerId: src.wallReinforcement.ownerId,
            installedAtMs: Number(src.wallReinforcement.installedAtMs) || 0,
            validDateKey: src.wallReinforcement.validDateKey
          }
        : null;

      if (dst.ownerId && src.garrison && src.garrison.target && src.garrison.current) {
        const tgt = sanitizeGarrisonTriplet(src.garrison.target);
        const curExact = {
          infantry: Math.min(tgt.infantry, Math.max(0, Number(src.garrison.currentExact && src.garrison.currentExact.infantry !== undefined ? src.garrison.currentExact.infantry : src.garrison.current.infantry) || 0)),
          cavalry: Math.min(tgt.cavalry, Math.max(0, Number(src.garrison.currentExact && src.garrison.currentExact.cavalry !== undefined ? src.garrison.currentExact.cavalry : src.garrison.current.cavalry) || 0)),
          archer: Math.min(tgt.archer, Math.max(0, Number(src.garrison.currentExact && src.garrison.currentExact.archer !== undefined ? src.garrison.currentExact.archer : src.garrison.current.archer) || 0))
        };
        dst.garrison = {
          target: tgt,
          currentExact: curExact,
          current: {
            infantry: Math.floor(curExact.infantry + 1e-6),
            cavalry: Math.floor(curExact.cavalry + 1e-6),
            archer: Math.floor(curExact.archer + 1e-6)
          },
          lastRecoveredAtSec: typeof src.garrison.lastRecoveredAtSec === 'number' ? src.garrison.lastRecoveredAtSec : (syncSec || 0)
        };
      } else if (!dst.ownerId && cfg.type !== 'capital') {
        // 중립 성은 항상 최신 Config 난이도(입문 소형 성 포함)가 즉시 반영되도록 빈 수비 구조 유지
        dst.garrison = createEmptyGarrison(syncSec);
        dst.garrisonReadiness = 1.0;
      }
    });
    return base;
  }

  function normalizeBalancePatch(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const rawUnit = src.unitStatBonus && typeof src.unitStatBonus === 'object' ? src.unitStatBonus : {};
    function clampUnitBonus(v) {
      return typeof v === 'number' && !isNaN(v) ? Math.max(-10, Math.min(15, Math.round(v))) : 0;
    }
    return {
      seasonNumber: typeof src.seasonNumber === 'number' && !isNaN(src.seasonNumber) ? Math.max(1, Math.floor(src.seasonNumber)) : 1,
      miningPct: typeof src.miningPct === 'number' && !isNaN(src.miningPct) ? Math.max(-15, Math.min(25, Math.round(src.miningPct))) : 0,
      taxPct: typeof src.taxPct === 'number' && !isNaN(src.taxPct) ? Math.max(-15, Math.min(25, Math.round(src.taxPct))) : 0,
      weaponStatPct: typeof src.weaponStatPct === 'number' && !isNaN(src.weaponStatPct) ? Math.max(-15, Math.min(25, Math.round(src.weaponStatPct))) : 0,
      researchCostPct: typeof src.researchCostPct === 'number' && !isNaN(src.researchCostPct) ? Math.max(-25, Math.min(15, Math.round(src.researchCostPct))) : 0,
      unitStatBonus: {
        infantry: clampUnitBonus(rawUnit.infantry),
        cavalry: clampUnitBonus(rawUnit.cavalry),
        archer: clampUnitBonus(rawUnit.archer)
      },
      craftSubOptShiftPct: typeof src.craftSubOptShiftPct === 'number' && !isNaN(src.craftSubOptShiftPct)
        ? Math.max(-8, Math.min(12, Math.round(src.craftSubOptShiftPct)))
        : 0,
      craftHighLvBias: typeof src.craftHighLvBias === 'number' && !isNaN(src.craftHighLvBias)
        ? Math.max(-8, Math.min(12, Math.round(src.craftHighLvBias)))
        : 0,
      analysisSummary: typeof src.analysisSummary === 'string' ? src.analysisSummary : '',
      analysisReasons: Array.isArray(src.analysisReasons) ? src.analysisReasons.slice(0, 6).map(String) : [],
      relocatedCapitals: !!src.relocatedCapitals,
      appliedAtMs: typeof src.appliedAtMs === 'number' ? src.appliedAtMs : null
    };
  }

  /**
   * 초기 meta/season 문서 생성
   * - 기본 프리시즌(테스트 중) 모드로 시작해 금요일 23:00 주말 정비기간에도 테스트가 막히지 않음
   */
  function createInitialSeasonMeta(hostUid, customNowMs, isPreseasonOpt) {
    const nowMs = typeof customNowMs === 'number' ? customNowMs : Date.now();
    const isPreseason = typeof isPreseasonOpt === 'boolean' ? isPreseasonOpt : true;
    const weekInfo = PTE.Config.getKstWeekInfo(nowMs);

    const startMs = isPreseason
      ? (weekInfo.phase === 'active' ? weekInfo.seasonStartMs : nowMs)
      : weekInfo.seasonStartMs;
    const status = isPreseason ? 'active' : weekInfo.phase;

    return {
      seasonNumber: 1,
      seasonName: '제1시즌: 깨어난 대륙',
      isPreseason: isPreseason,
      cheatPanelEnabled: false,
      hostUid: hostUid || null,
      weekIndex: weekInfo.weekIndex,
      startMs: startMs,
      endMs: weekInfo.seasonEndMs,
      nextStartMs: weekInfo.nextStartMs,
      status: status,
      prevChampionId: null,
      prevChampionName: null,
      prevChampionKingdom: null,
      pendingSettlement: null,
      balancePatch: normalizeBalancePatch({ seasonNumber: 1 }),
      hallOfFame: [],
      seasonResetNonce: 0,
      seasonResetToken: 0,
      updatedAtMs: nowMs
    };
  }

  function loadLocalPrefs() {
    try {
      const raw = global.localStorage.getItem(LOCAL_PREFS_KEY);
      if (raw) return normalizeSettings(JSON.parse(raw));
    } catch (e) {
      // ignore
    }
    return normalizeSettings({});
  }

  function saveLocalPrefs(settings) {
    try {
      global.localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(normalizeSettings(settings)));
    } catch (e) {
      // ignore
    }
  }

  /**
   * 클라이언트 런타임 GameState 껍데기 생성
   */
  function createClientState(customNowMs) {
    const nowMs = typeof customNowMs === 'number' ? customNowMs : Date.now();
    const meta = createInitialSeasonMeta(null, nowMs, true);
    const elapsedSec = Math.max(0, Math.floor((nowMs - meta.startMs) / 1000));

    return {
      version: STATE_VERSION,
      authReady: false,
      worldLoaded: false,
      myUid: null,
      myUsername: '',
      isHost: false,
      isSpectator: false,
      playerProfile: {
        uid: null,
        username: '',
        setupCompleted: false,
        kingdomName: '',
        playerName: '',
        capitalId: null,
        createdAt: null
      },
      settings: loadLocalPrefs(),
      season: {
        number: meta.seasonNumber,
        name: meta.seasonName,
        isPreseason: meta.isPreseason,
        cheatPanelEnabled: meta.cheatPanelEnabled,
        hostUid: meta.hostUid,
        weekIndex: meta.weekIndex,
        startMs: meta.startMs,
        endMs: meta.endMs,
        nextStartMs: meta.nextStartMs,
        status: meta.status,
        elapsedSeconds: elapsedSec,
        durationSeconds: PTE.Config.SEASON_CONFIG.durationSeconds,
        dayNumber: Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(elapsedSec / 86400) + 1),
        prevChampionId: null,
        prevChampionName: null,
        prevChampionKingdom: null,
        pendingSettlement: null,
        balancePatch: normalizeBalancePatch({ seasonNumber: meta.seasonNumber }),
        pendingTitleChoices: null,
        preselectedTitleBuffId: null,
        needsLoginTitleChoice: false,
        seasonResetNonce: 0,
        seasonResetToken: 0
      },
      timeScale: 1,
      taxTimer: 0,
      lords: {}, // 실제 입장한 플레이어들만 저장 (빈 본성은 제외)
      castles: createInitialCastles(elapsedSec),
      hallOfFame: [],
      pendingCraft: null,
      chronicle: [],
      lastReport: null
    };
  }

  PTE.State = {
    STATE_VERSION: STATE_VERSION,
    normalizeBuffId: normalizeBuffId,
    createEmptyOres: createEmptyOres,
    createEmptyMineCleared: createEmptyMineCleared,
    createInitialForgeStages: createInitialForgeStages,
    createEmptyResearch: createEmptyResearch,
    createEmptyRareMaterials: createEmptyRareMaterials,
    createEmptyRefinePity: createEmptyRefinePity,
    createEmptyRelics: createEmptyRelics,
    createEmptyExpedition: createEmptyExpedition,
    createEmptySiegeWorkshop: createEmptySiegeWorkshop,
    normalizeSiegeWorkshop: normalizeSiegeWorkshop,
    createDefaultAutoSalvage: createDefaultAutoSalvage,
    normalizeAutoSalvage: normalizeAutoSalvage,
    normalizeSettings: normalizeSettings,
    createDefaultTutorial: createDefaultTutorial,
    createSeasonResetTutorial: createSeasonResetTutorial,
    normalizeTutorial: normalizeTutorial,
    createEmptyEquipment: createEmptyEquipment,
    createEmptyGarrison: createEmptyGarrison,
    sanitizeGarrisonTriplet: sanitizeGarrisonTriplet,
    getCapitalSlotById: getCapitalSlotById,
    createInitialPlayerDoc: createInitialPlayerDoc,
    normalizePlayerDoc: normalizePlayerDoc,
    serializePlayerForFirestore: serializePlayerForFirestore,
    createInitialCastles: createInitialCastles,
    normalizeCastlesMap: normalizeCastlesMap,
    normalizeBalancePatch: normalizeBalancePatch,
    createInitialSeasonMeta: createInitialSeasonMeta,
    createClientState: createClientState,
    loadLocalPrefs: loadLocalPrefs,
    saveLocalPrefs: saveLocalPrefs
  };
})(window);
