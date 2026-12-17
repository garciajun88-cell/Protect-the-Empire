/**
 * Protect the Empire - Game Configuration & Balance Constants (v5)
 * 순수 정적 데이터 계층 (UI/DOM 의존성 없음, 추후 Firebase 공유 설정으로 활용 가능)
 * - 8티어 광석(구리~오리하르콘) · 160층 무한 광산
 * - KST 주간 시즌 스케줄 & 매일 08:00 충전권 일괄 지급
 * - 3개 카테고리 16종 연구 (병종 특화 연구 포함)
 */
(function (global) {
  'use strict';

  const PTE = (global.PTE = global.PTE || {});

  const CLIENT_VERSION = '20261217_1';

  const START_RESOURCES = {
    gold: 1500,
    copperOre: 180,
    playerGold: 1500,
    playerCopperOre: 180
  };

  const MAX_PLAYERS = 8;

  const UNIT_TYPES = {
    infantry: {
      id: 'infantry',
      name: '보병',
      icon: '🛡️',
      role: '방어/반격',
      counters: 'cavalry',
      counteredBy: 'archer',
      baseHp: 130,
      baseAtk: 18,
      baseDef: 13,
      baseSpd: 1.0,
      subSlotName: '방패',
      subStatLabel: '블럭 확률',
      subStatKey: 'blockRate',
      description: '기병에게 강한 중장 보병. 방패로 피해를 절반으로 막아내고 방패 숙련 시 반격 피해를 가합니다.'
    },
    cavalry: {
      id: 'cavalry',
      name: '기병',
      icon: '🐎',
      role: '돌격/중갑',
      counters: 'archer',
      counteredBy: 'infantry',
      baseHp: 115,
      baseAtk: 22,
      baseDef: 12,
      baseSpd: 1.05,
      subSlotName: '마갑',
      subStatLabel: '방어력 증가',
      subStatKey: 'def',
      description: '궁병을 압도하는 기동 기병. 마갑으로 높은 피해 감소율(%)을 확보하고 첫 타격에 강력한 돌격 피해를 가합니다.'
    },
    archer: {
      id: 'archer',
      name: '궁병',
      icon: '🏹',
      role: '화력/속사',
      counters: 'infantry',
      counteredBy: 'cavalry',
      baseHp: 95,
      baseAtk: 24,
      baseDef: 7,
      baseSpd: 1.15,
      subSlotName: '화살통',
      subStatLabel: '공격속도',
      subStatKey: 'atkSpeed',
      description: '보병을 꿰뚫는 정예 궁병. 화살통과 속사 숙련으로 빠른 연사와 더블공격을 퍼붓습니다.'
    }
  };

  const UNIT_ORDER = ['infantry', 'cavalry', 'archer'];

  const COMBAT_RULES = {
    counterBonus: 0.30,      // 기본 상성 피해 +30% (상성 전술 연구 시 최대 +45%)
    baseCritMultiplier: 1.5, // 기본 치명타 배율 150%
    blockDamageFactor: 0.5,  // 블럭 발동 시 피해 50% 감소
    defAtkFactor: 1.5,       // 방어력 감소 공식 계수: def / (def + atk * 1.5)
    maxDefReduction: 0.60,   // 기본 방어력 최대 피해 감소 상한 60% (중갑 기마술 시 최대 63%)
    maxTurns: 40,
    caps: {
      evasion: 45,           // 회피 최대 45%
      blockRate: 50,         // 기본 블럭 최대 50% (방패 숙련 시 최대 55%)
      doubleAttack: 40,      // 더블공격 최대 40% (고정 상한)
      critRate: 75,          // 치명타 확률 최대 75%
      defReduction: 60       // 기본 방어력 피해 감소율 최대 60% (중갑 기마술 시 최대 63%)
    }
  };

  // 8티어 광석 정의 (티어 배율 2.05배 · 레벨 배율 1.65배로 압축해 2티어 차이에서도 수비 분산 공략 가능)
  const MINERALS = {
    copper: {
      id: 'copper',
      tier: 0,
      name: '구리',
      icon: '🟠',
      color: '#dc864f',
      badgeClass: 'tier-copper',
      tierBase: 1.0,
      craftOreCost: 30,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.42,
      mineScorePerStage: 5,
      forgeUpgradeCosts: [0, 720, 1750, 3700, 7200],
      promoteToNextCost: 9500,
      nextMineral: 'bronze'
    },
    bronze: {
      id: 'bronze',
      tier: 1,
      name: '청동',
      icon: '🟡',
      color: '#d2ab58',
      badgeClass: 'tier-bronze',
      tierBase: 2.05,
      craftOreCost: 36,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.46,
      mineScorePerStage: 10,
      forgeUpgradeCosts: [0, 10500, 22500, 44000, 79000],
      promoteToNextCost: 100000,
      nextMineral: 'iron'
    },
    iron: {
      id: 'iron',
      tier: 2,
      name: '철',
      icon: '⚪',
      color: '#9bb8d3',
      badgeClass: 'tier-iron',
      tierBase: 4.2,
      craftOreCost: 42,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.50,
      mineScorePerStage: 15,
      forgeUpgradeCosts: [0, 24000, 50000, 94000, 168000],
      promoteToNextCost: 215000,
      nextMineral: 'silver'
    },
    silver: {
      id: 'silver',
      tier: 3,
      name: '은',
      icon: '🥈',
      color: '#dce6f2',
      badgeClass: 'tier-silver',
      tierBase: 8.6,
      craftOreCost: 48,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.55,
      mineScorePerStage: 20,
      forgeUpgradeCosts: [0, 43000, 89000, 166000, 290000],
      promoteToNextCost: 370000,
      nextMineral: 'gold'
    },
    gold: {
      id: 'gold',
      tier: 4,
      name: '금',
      icon: '🥇',
      color: '#f5ca4c',
      badgeClass: 'tier-gold',
      tierBase: 17.6,
      craftOreCost: 54,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.60,
      mineScorePerStage: 25,
      forgeUpgradeCosts: [0, 69000, 140000, 256000, 440000],
      promoteToNextCost: 565000,
      nextMineral: 'diamond'
    },
    diamond: {
      id: 'diamond',
      tier: 5,
      name: '다이아몬드',
      icon: '💎',
      color: '#67e8f9',
      badgeClass: 'tier-diamond',
      tierBase: 36.1,
      craftOreCost: 60,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.66,
      mineScorePerStage: 35,
      forgeUpgradeCosts: [0, 102000, 204000, 365000, 620000],
      promoteToNextCost: 800000,
      nextMineral: 'mithril'
    },
    mithril: {
      id: 'mithril',
      tier: 6,
      name: '미스릴',
      icon: '🔮',
      color: '#a78bfa',
      badgeClass: 'tier-mithril',
      tierBase: 74.0,
      craftOreCost: 66,
      miningBasePerMin: 1.75,
      sellGoldPerOre: 0.72,
      mineScorePerStage: 45,
      forgeUpgradeCosts: [0, 142000, 285000, 505000, 850000],
      promoteToNextCost: 1120000,
      nextMineral: 'orichalcum'
    },
    orichalcum: {
      id: 'orichalcum',
      tier: 7,
      name: '오리하르콘',
      icon: '🔥',
      color: '#fb7185',
      badgeClass: 'tier-orichalcum',
      tierBase: 151.7,
      craftOreCost: 72,
      miningBasePerMin: 1.75,
      sellGoldPerOre: null, // 최종 티어 — 판매 잠금
      mineScorePerStage: 60,
      forgeUpgradeCosts: [0, 180000, 360000, 650000, 1120000],
      promoteToNextCost: null,
      nextMineral: null
    }
  };

  const MINERAL_ORDER = ['copper', 'bronze', 'iron', 'silver', 'gold', 'diamond', 'mithril', 'orichalcum'];

  const EQUIP_SLOTS = [
    { id: 'weapon', name: '무기', category: 'attack', statKey: 'atk', statLabel: '공격력', weight: 1.45, icon: '⚔️' },
    { id: 'gloves', name: '장갑', category: 'attack', statKey: 'atk', statLabel: '공격력', weight: 0.85, icon: '🧤' },
    { id: 'belt',   name: '허리띠', category: 'attack', statKey: 'atk', statLabel: '공격력', weight: 0.70, icon: '🎗️' },
    { id: 'helmet', name: '투구', category: 'defense', statKey: 'hp',  statLabel: '체력',   weight: 0.90, icon: '🪖' },
    { id: 'armor',  name: '상의', category: 'defense', statKey: 'hp',  statLabel: '체력',   weight: 1.35, icon: '🥋' },
    { id: 'pants',  name: '하의', category: 'defense', statKey: 'hp',  statLabel: '체력',   weight: 1.00, icon: '👖' },
    { id: 'boots',  name: '신발', category: 'defense', statKey: 'hp',  statLabel: '체력',   weight: 0.75, icon: '🥾' },
    { id: 'sub',    name: '보조장비', category: 'sub', statKey: 'sub', statLabel: '보조',   weight: 1.00, icon: '🔰' }
  ];

  const FORGE_STAGES = {
    1: {
      stage: 1,
      minLv: 1,
      maxLv: 20,
      subOptProbs: { 0: 1.0, 1: 0.0, 2: 0.0 },
      desc: 'Lv 1~20 제작 (부가옵션 0개)'
    },
    2: {
      stage: 2,
      minLv: 10,
      maxLv: 40,
      subOptProbs: { 0: 0.55, 1: 0.45, 2: 0.0 },
      desc: 'Lv 10~40 제작 (부가옵션 1개 확률 45%)'
    },
    3: {
      stage: 3,
      minLv: 30,
      maxLv: 60,
      subOptProbs: { 0: 0.25, 1: 0.75, 2: 0.0 },
      desc: 'Lv 30~60 제작 (부가옵션 1개 확률 75%)'
    },
    4: {
      stage: 4,
      minLv: 45,
      maxLv: 80,
      subOptProbs: { 0: 0.10, 1: 0.60, 2: 0.30 },
      desc: 'Lv 45~80 제작 (1개 60% / 2개 30%)'
    },
    5: {
      stage: 5,
      minLv: 60,
      maxLv: 100,
      subOptProbs: { 0: 0.0, 1: 0.35, 2: 0.65 },
      desc: 'Lv 60~100 제작 (1개 35% / 2개 65%) · 이전 광산 20층 돌파 시 승급 가능'
    }
  };

  const SUB_OPTIONS = {
    critRate:     { id: 'critRate',     name: '치명타 확률',   unit: '%', min: 3.5,  max: 11.5, cap: 75 },
    critDamage:   { id: 'critDamage',   name: '치명타 피해',   unit: '%', min: 10.0, max: 32.0, cap: null },
    doubleAttack: { id: 'doubleAttack', name: '더블공격 확률', unit: '%', min: 2.5,  max: 8.5,  cap: 40 },
    evasion:      { id: 'evasion',      name: '회피 확률',     unit: '%', min: 2.5,  max: 9.0,  cap: 45 },
    atkPct:       { id: 'atkPct',       name: '전체 공격력',   unit: '%', min: 5.0,  max: 16.0, cap: null },
    hpPct:        { id: 'hpPct',        name: '전체 체력',     unit: '%', min: 5.0,  max: 16.0, cap: null },
    regenPct:     { id: 'regenPct',     name: '턴당 체력회복', unit: '%', min: 1.2,  max: 4.0,  cap: null },
    lifestealPct: { id: 'lifestealPct', name: '흡혈',          unit: '%', min: 2.5,  max: 8.5,  cap: null }
  };

  const SUB_OPTION_KEYS = Object.keys(SUB_OPTIONS);

  // 훈련소 설정 (8티어 160층 대응 최대 Lv 40, 매일 08:00 KST 일괄 지급 + 최대 2배 누적 보관)
  const BARRACKS_CONFIG = {
    maxLevel: 40,
    baseMaxTroops: 30,
    troopsPerLevel: 15,
    baseDailyCharges: 5,
    dailyChargeCapMultiplier: 2, // 미사용 충전권 최대 (일일 지급량 × 2배) 보관
    dailyResetSeconds: 24 * 60 * 60,
    upgradeCost: function (level) {
      return Math.floor(420 * Math.pow(1.255, level - 1));
    },
    maxTroopsAt: function (level) {
      return this.baseMaxTroops + (level - 1) * this.troopsPerLevel;
    }
  };

  // 연구소 3개 카테고리 정의
  const RESEARCH_CATEGORIES = [
    { id: 'resource',      name: '자원 · 성장', icon: '📦', desc: '채굴·세금·충전권·행군 보급' },
    { id: 'combat',        name: '전투 · 병종', icon: '⚔️', desc: '정찰·상성·약탈 및 보/기/궁 특화' },
    { id: 'forge_defense', name: '대장간 · 수비', icon: '⚒️', desc: '제작 절감·분해 환급·장인술·수비/보호막' }
  ];

  // 연구소 16종 연구 정의
  const RESEARCH_CONFIG = {
    // 1) 자원 · 성장
    miningYield: {
      id: 'miningYield',
      category: 'resource',
      name: '채굴량 증가',
      icon: '⛏️',
      maxLevel: 10,
      bonusPerLevel: 15,
      unit: '%',
      effectFormatter: function (lv) { return '모든 광석 채굴량 +' + (lv * 15) + '%'; },
      desc: '무한 광산에서 자동 채굴되는 8종 광석의 생산량이 증가합니다.',
      costAt: function (lv) { return Math.floor(850 * Math.pow(1.46, lv)); }
    },
    taxIncome: {
      id: 'taxIncome',
      category: 'resource',
      name: '세금 징수량 증가',
      icon: '👑',
      maxLevel: 10,
      bonusPerLevel: 15,
      unit: '%',
      effectFormatter: function (lv) { return '영토 세금 징수량 +' + (lv * 15) + '%'; },
      desc: '본성과 점령한 모든 성에서 징수되는 골드 세금이 증가합니다.',
      costAt: function (lv) { return Math.floor(850 * Math.pow(1.46, lv)); }
    },
    dailyCharges: {
      id: 'dailyCharges',
      category: 'resource',
      name: '일일 충전권 증가',
      icon: '🎺',
      maxLevel: 5,
      bonusPerLevel: 1,
      unit: '회',
      effectFormatter: function (lv) {
        const grant = 5 + lv;
        return '매일 08:00 지급 ' + grant + '회 (최대 보관 ' + (grant * 2) + '회)';
      },
      desc: '매일 오전 08:00(KST) 지급되는 병력 충전권과 최대 누적 보관 한도(2배)가 증가합니다.',
      costAt: function (lv) { return Math.floor(1800 * Math.pow(1.75, lv)); }
    },
    marchSupply: {
      id: 'marchSupply',
      category: 'resource',
      name: '행군 보급술',
      icon: '🩹',
      maxLevel: 5,
      bonusPerLevel: 3,
      unit: '%',
      effectFormatter: function (lv) { return '광산 단계 돌파 시 잔존 병력 체력 +' + (lv * 3) + '% 회복'; },
      desc: '무한 광산에서 단계를 돌파할 때마다 살아남은 병력의 체력을 3%~15% 회복합니다.',
      costAt: function (lv) { return Math.floor(1500 * Math.pow(1.70, lv)); }
    },

    // 2) 전투 · 병종
    scoutNetwork: {
      id: 'scoutNetwork',
      category: 'combat',
      name: '정찰망 구축',
      icon: '🔭',
      maxLevel: 5,
      bonusPerLevel: 1,
      unit: '단계',
      effectFormatter: function (lv) {
        if (lv <= 0) return '적 성 수비 병종 비공개';
        if (lv <= 2) return '적 성 주력 병종 1종 공개';
        if (lv <= 4) return '적 성 보/기/궁 대략적 비율 공개';
        return '적 성 보/기/궁 정확한 비율 및 인원 완전 공개';
      },
      desc: '대륙 지도에서 적 성 클릭 시 수비 병종 비율을 단계적으로 정찰·공개합니다.',
      costAt: function (lv) { return Math.floor(1200 * Math.pow(1.68, lv)); }
    },
    counterTactics: {
      id: 'counterTactics',
      category: 'combat',
      name: '상성 전술 연구',
      icon: '⚖️',
      maxLevel: 5,
      bonusPerLevel: 3,
      unit: '%p',
      effectFormatter: function (lv) { return '유리 상성 피해 보너스 +' + (30 + lv * 3) + '%'; },
      desc: '가위바위보 유리 상성(보>기>궁>보) 공격 시 피해 보너스를 +30%에서 최대 +45%까지 높입니다.',
      costAt: function (lv) { return Math.floor(1600 * Math.pow(1.72, lv)); }
    },
    warPlunder: {
      id: 'warPlunder',
      category: 'combat',
      name: '전리품 약탈',
      icon: '💰',
      maxLevel: 5,
      bonusPerLevel: 0.25,
      unit: '시간',
      effectFormatter: function (lv) {
        if (lv <= 0) return '기본 점령 보상만 획득';
        const hrs = (1.0 + (lv - 1) * 0.25).toFixed(2).replace(/\.00$/, '');
        return '공성 승리 시 해당 성 ' + hrs + '시간 치 세금 즉시 약탈';
      },
      desc: '적 성 공성 승리 시 해당 성의 1~2시간 치 세금에 해당하는 골드를 즉시 약탈합니다.',
      costAt: function (lv) { return Math.floor(1600 * Math.pow(1.72, lv)); }
    },
    infantryShield: {
      id: 'infantryShield',
      category: 'combat',
      name: '보병 특화 [방패 숙련]',
      icon: '🛡️',
      maxLevel: 5,
      bonusPerLevel: 1.5,
      unit: '%p',
      effectFormatter: function (lv) {
        if (lv <= 0) return '블럭 상한 50% · 반격 미활성';
        const blk = +(lv * 1.5).toFixed(1);
        const cap = 50 + lv;
        const retal = 15 + (lv - 1) * 5;
        return '블럭 +' + blk + '%p (상한 ' + cap + '%) · 블럭 시 공격력 ' + retal + '% 반격';
      },
      desc: '보병 블럭 확률(+1.5%p/Lv)과 상한(50%→55%)을 높이고, 블럭 발동 시 공격자에게 15~35% 반격 피해를 가합니다.',
      costAt: function (lv) { return Math.floor(1800 * Math.pow(1.74, lv)); }
    },
    cavalryArmor: {
      id: 'cavalryArmor',
      category: 'combat',
      name: '기병 특화 [중갑 기마술]',
      icon: '🐎',
      maxLevel: 5,
      bonusPerLevel: 8,
      unit: '%',
      effectFormatter: function (lv) {
        if (lv <= 0) return '마갑 효율 기본 · 피해감소 상한 60%';
        const eff = lv * 8;
        const cap = +(60 + lv * 0.6).toFixed(1);
        const charge = lv * 6;
        return '마갑 방어 +' + eff + '% (감소 상한 ' + cap + '%) · 첫 타격 돌격 +' + charge + '%';
      },
      desc: '기병 마갑 방어력 효율(+8%/Lv)과 피해 감소 상한(60%→63%)을 높이고, 전투 시작 첫 타격에 돌격 피해(+6%/Lv)를 가합니다.',
      costAt: function (lv) { return Math.floor(1800 * Math.pow(1.74, lv)); }
    },
    archerRapid: {
      id: 'archerRapid',
      category: 'combat',
      name: '궁병 특화 [속사 숙련]',
      icon: '🏹',
      maxLevel: 5,
      bonusPerLevel: 4,
      unit: '%',
      effectFormatter: function (lv) {
        if (lv <= 0) return '공격속도 기본 · 더블 상한 40%';
        return '궁병 공격속도 +' + (lv * 4) + '% · 더블공격 +' + lv + '%p (상한 40%)';
      },
      desc: '궁병 공격속도(+4%/Lv)와 더블공격 확률(+1%p/Lv, 상한 40% 유지)을 강화합니다.',
      costAt: function (lv) { return Math.floor(1800 * Math.pow(1.74, lv)); }
    },

    // 3) 대장간 · 수비
    craftDiscount: {
      id: 'craftDiscount',
      category: 'forge_defense',
      name: '제작 광석 절감',
      icon: '🔥',
      maxLevel: 10,
      bonusPerLevel: 5,
      unit: '%',
      effectFormatter: function (lv) { return '제작 광석 소모 -' + (lv * 5) + '%'; },
      desc: '대장간에서 장비를 제작할 때 소모되는 광석량이 절감됩니다.',
      costAt: function (lv) { return Math.floor(950 * Math.pow(1.48, lv)); }
    },
    garrisonCapacity: {
      id: 'garrisonCapacity',
      category: 'forge_defense',
      name: '수비 총량 확장',
      icon: '🏰',
      maxLevel: 5,
      bonusPerLevel: 10,
      unit: '%p',
      effectFormatter: function (lv) {
        return '전체 수비 총량 한도 ' + (150 + lv * 10) + '% (기본 150%' + (lv > 0 ? ' +' + (lv * 10) + '%p' : '') + ')';
      },
      desc: '점령지에 배치 가능한 전체 수비 병력 총량 한도(훈련소 최대 병력 × 150% 기준)를 확장합니다.',
      costAt: function (lv) { return Math.floor(1400 * Math.pow(1.70, lv)); }
    },
    garrisonRecovery: {
      id: 'garrisonRecovery',
      category: 'forge_defense',
      name: '수비대 충원 가속',
      icon: '📯',
      maxLevel: 5,
      bonusPerLevel: 15,
      unit: '%',
      effectFormatter: function (lv) { return '수비 병력 시간당 충원 속도 +' + (lv * 15) + '%'; },
      desc: '점령지 수비 편성 증가·변경 및 방어전 피해 후 수비 병력의 시간당 충원 속도를 가속합니다.',
      costAt: function (lv) { return Math.floor(1300 * Math.pow(1.68, lv)); }
    },
    salvageRefund: {
      id: 'salvageRefund',
      category: 'forge_defense',
      name: '장비 분해 환급',
      icon: '♻️',
      maxLevel: 5,
      bonusPerLevel: 6,
      unit: '%p',
      effectFormatter: function (lv) {
        const pct = 10 + lv * 6;
        return '장비 분해 시 제작 광석 ' + pct + '% 환급 (기본 10%' + (lv > 0 ? ' +' + (lv * 6) + '%p' : '') + ')';
      },
      desc: '장비 분해(일괄 분해·자동 정리 포함) 시 제작에 소모된 광석의 기본 10% + 연구 최대 +30%p(합산 40%)를 환급받습니다.',
      costAt: function (lv) { return Math.floor(1300 * Math.pow(1.68, lv)); }
    },
    forgeMastery: {
      id: 'forgeMastery',
      category: 'forge_defense',
      name: '대장간 장인술',
      icon: '🔨',
      maxLevel: 5,
      bonusPerLevel: 4,
      unit: '%p',
      effectFormatter: function (lv) {
        return '부가옵션 등장 보정 +' + (lv * 4) + '%p · 최소 제작 레벨 +' + (lv * 2) + 'Lv';
      },
      desc: '장비 제작 시 부가옵션(1~2줄) 등장 확률과 고레벨 구간 등장 확률을 높입니다.',
      costAt: function (lv) { return Math.floor(1700 * Math.pow(1.72, lv)); }
    },
    fortressWall: {
      id: 'fortressWall',
      category: 'forge_defense',
      name: '성벽 요새화',
      icon: '🧱',
      maxLevel: 5,
      bonusPerLevel: 4,
      unit: '분',
      effectFormatter: function (lv) {
        const smallMin = 20 + lv * 4;
        const grandMin = 30 + lv * 6;
        return '관문 보호막 ' + smallMin + '분 · 황실 성채 ' + grandMin + '분 (황실 2개+ 보유 시 단축)';
      },
      desc: '점령 직후 적의 반격을 막는 보호막을 연장합니다. (관문 20분→최대 40분, 황실 성채 30분→최대 60분 · 단 황실 성채 2개 이상 보유 시 단축)',
      costAt: function (lv) { return Math.floor(1500 * Math.pow(1.70, lv)); }
    }
  };

  const RESEARCH_ORDER = Object.keys(RESEARCH_CONFIG);

  // 8개 본성 자리 (4개 황실 성채 권역별 2명씩 짝지어 배치 · 모두 빈 본성으로 시작)
  const CAPITAL_SLOTS = [
    { capitalId: 'cap_0', slotIndex: 0, regionLabel: '남동측 본성지 (남부 황실령)', defaultName: '남동측 빈 본성', color: '#e5b84b' },
    { capitalId: 'cap_1', slotIndex: 1, regionLabel: '남서측 본성지 (남부 황실령)', defaultName: '남서측 빈 본성', color: '#e05252' },
    { capitalId: 'cap_2', slotIndex: 2, regionLabel: '서남측 본성지 (서부 황실령)', defaultName: '서남측 빈 본성', color: '#4fc3e8' },
    { capitalId: 'cap_3', slotIndex: 3, regionLabel: '서북측 본성지 (서부 황실령)', defaultName: '서북측 빈 본성', color: '#90a4b8' },
    { capitalId: 'cap_4', slotIndex: 4, regionLabel: '북서측 본성지 (북부 황실령)', defaultName: '북서측 빈 본성', color: '#b06ef3' },
    { capitalId: 'cap_5', slotIndex: 5, regionLabel: '북동측 본성지 (북부 황실령)', defaultName: '북동측 빈 본성', color: '#f08c3a' },
    { capitalId: 'cap_6', slotIndex: 6, regionLabel: '동북측 본성지 (동부 황실령)', defaultName: '동북측 빈 본성', color: '#4ec47d' },
    { capitalId: 'cap_7', slotIndex: 7, regionLabel: '동남측 본성지 (동부 황실령)', defaultName: '동남측 빈 본성', color: '#e85da0' }
  ];

  const TAX_TICK_SECONDS = 60; // 111시간 주간 시즌 기준 1분 주기 세금 징수

  // 고정 주간 시즌 스케줄 (한국 표준시 KST = UTC+9 기준)
  // - 시즌 진행: 매주 월요일 08:00 ~ 금요일 23:00 KST (111시간 / 5일)
  // - 결전의 날: 목요일 23:00 ~ 금요일 23:00 KST (종료 전 24시간, 영토 점수 2배)
  // - 주말 정비기간(오프시즌): 매주 금요일 23:00 ~ 다음 월요일 08:00 KST (57시간, 토·일 자동 정비)
  const SEASON_CONFIG = {
    kstOffsetMs: 9 * 3600 * 1000,
    anchorMon08KstMs: Date.UTC(1970, 0, 4, 23, 0, 0), // 1970-01-05 08:00:00 KST (월요일)
    dayMs: 24 * 3600 * 1000,
    weekSeconds: 7 * 24 * 3600,                       // 168시간
    durationSeconds: 111 * 3600,                      // 월 08:00 ~ 금 23:00 (111시간)
    offseasonSeconds: 57 * 3600,                      // 금 23:00 ~ 월 08:00 (57시간 · 토/일 주말 정비기간)
    doubleScoreLastSeconds: 24 * 3600,                // 결전의 날 (목 23:00 ~ 금 23:00)
    doubleScoreStartSeconds: 87 * 3600,               // 111 - 24 = 87시간
    maxSeasonDays: 5,
    baseShieldSeconds: 20 * 60,                       // 관문(소형 성) 기본 보호막 20분 (연구 Lv당 +4분, 최대 40분)
    shieldConfig: {
      small: { baseMinutes: 20, perResearchLvMinutes: 4 }, // 20분 + 최대 20분 = 40분
      grand: { baseMinutes: 30, perResearchLvMinutes: 6 }  // 30분 + 최대 30분 = 60분
    },
    territoryScorePerHour: {
      capital: 0,
      small: 10,
      grand: 30
    },
    mineScorePerStage: {
      copper: 5,
      bronze: 10,
      iron: 15,
      silver: 20,
      gold: 25,
      diamond: 35,
      mithril: 45,
      orichalcum: 60
    },
    mineMaxTotalScore: 4300,
    challengerBuffSeconds: 3600,
    challengerTaxMultiplier: 2
  };

  // 반제국 연합 레이드 설정 (중앙 황실 성채 2개 이상 보유 영주 견제 시스템)
  const ANTI_EMPIRE_RAID_CONFIG = {
    name: '반제국 연합 레이드',
    tiers: {
      2: {
        stage: 1,
        label: '1단계 (황실 2성 보유)',
        shieldReductionPct: 30,  // 신규 점령 보호시간 -30%
        attackerStatBuffPct: 20, // 공격자 전체 스탯(공/체/방) +20%
        bountyTaxHours: 4        // 탈환 성공 시 해당 성 4시간 치 기본 세금 × 티어 보정
      },
      3: {
        stage: 2,
        label: '2단계 (황실 3성 보유)',
        shieldReductionPct: 55,  // 신규 점령 보호시간 -55%
        attackerStatBuffPct: 45, // 공격자 전체 스탯(공/체/방) +45%
        bountyTaxHours: 7        // 탈환 성공 시 해당 성 7시간 치 기본 세금 × 티어 보정
      },
      4: {
        stage: 3,
        label: '3단계 (황실 4성 독식)',
        shieldReductionPct: 80,  // 신규 점령 보호시간 -80%
        attackerStatBuffPct: 75, // 공격자 전체 스탯(공/체/방) +75%
        bountyTaxHours: 12       // 탈환 성공 시 해당 성 12시간 치 기본 세금 × 티어 보정
      }
    },
    defenderTierBountyStep: 0.45 // 방어자 최고 대장간 티어당 현상금 +45% (구리 1.0x ~ 오리하르콘 4.15x)
  };

  // 주말 정비기간(새 시즌 자동 개막 시) 자동 밸런스 미세 조정 범위
  const SEASON_BALANCE_PATCH_CONFIG = {
    miningPctOptions: [-4, -2, 0, 2, 4, 6, 8],
    taxPctOptions: [-4, -2, 0, 2, 4, 6, 8],
    weaponStatPctOptions: [-4, -2, 0, 2, 4, 6],
    researchCostPctOptions: [-8, -6, -4, -2, 0, 2, 4]
  };

  function getKstDayIndex(nowMs) {
    return Math.floor((nowMs - SEASON_CONFIG.anchorMon08KstMs) / SEASON_CONFIG.dayMs);
  }

  function getNextDaily08KstMs(nowMs) {
    return SEASON_CONFIG.anchorMon08KstMs + (getKstDayIndex(nowMs) + 1) * SEASON_CONFIG.dayMs;
  }

  function getKstWeekInfo(nowMs) {
    const sc = SEASON_CONFIG;
    const diffSec = Math.floor((nowMs - sc.anchorMon08KstMs) / 1000);
    const weekIndex = Math.floor(diffSec / sc.weekSeconds);
    const secIntoWeek = ((diffSec % sc.weekSeconds) + sc.weekSeconds) % sc.weekSeconds;
    const seasonStartMs = sc.anchorMon08KstMs + weekIndex * sc.weekSeconds * 1000;
    const doubleStartMs = seasonStartMs + sc.doubleScoreStartSeconds * 1000;
    const seasonEndMs = seasonStartMs + sc.durationSeconds * 1000;
    const nextStartMs = seasonStartMs + sc.weekSeconds * 1000;
    const phase = secIntoWeek < sc.durationSeconds ? 'active' : 'offseason';

    return {
      weekIndex: weekIndex,
      secIntoWeek: secIntoWeek,
      phase: phase,
      seasonStartMs: seasonStartMs,
      doubleStartMs: doubleStartMs,
      seasonEndMs: seasonEndMs,
      nextStartMs: nextStartMs,
      isDecisiveDay: phase === 'active' && secIntoWeek >= sc.doubleScoreStartSeconds
    };
  }

  function formatKstDateTime(ms) {
    const kstDate = new Date(ms + SEASON_CONFIG.kstOffsetMs);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const dow = days[kstDate.getUTCDay()];
    const hh = String(kstDate.getUTCHours()).padStart(2, '0');
    const mm = String(kstDate.getUTCMinutes()).padStart(2, '0');
    return dow + ' ' + hh + ':' + mm + ' KST';
  }

  function getKstDateKey(nowMs) {
    const ms = typeof nowMs === 'number' ? nowMs : Date.now();
    const kst = new Date(ms + SEASON_CONFIG.kstOffsetMs);
    const y = kst.getUTCFullYear();
    const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
    const d = String(kst.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function getSecondsUntilKstMidnight(nowMs) {
    const ms = typeof nowMs === 'number' ? nowMs : Date.now();
    const kstMs = ms + SEASON_CONFIG.kstOffsetMs;
    const dayMs = SEASON_CONFIG.dayMs;
    const nextMidnightKstMs = (Math.floor(kstMs / dayMs) + 1) * dayMs;
    return Math.max(0, Math.floor((nextMidnightKstMs - kstMs) / 1000));
  }

  // ========================
  // 하위 광물 정련(레어 재료 · 천장 게이지) / 탐험 / 제국 유물 / 부옵 재련 / 공성 공방 설정
  // ========================

  const RARE_MATERIALS = {
    ancient_seal: {
      id: 'ancient_seal',
      name: '고대 인장',
      icon: '🏺',
      color: '#e5b84b',
      sourceMinerals: ['copper', 'bronze'],
      orePerTry: 180,
      baseSuccessRate: 0.22,
      pityPerFail: 25,
      desc: '구리·청동 광석을 정련해 추출하는 고대 제국의 인장 (실패 시 천장 +25%)'
    },
    steel_essence: {
      id: 'steel_essence',
      name: '강철 정수',
      icon: '💠',
      color: '#7dd3fc',
      sourceMinerals: ['iron', 'silver'],
      orePerTry: 200,
      baseSuccessRate: 0.22,
      pityPerFail: 25,
      desc: '철·은 광석을 정련해 응축한 전투 정수 (실패 시 천장 +25%)'
    },
    imperial_orb: {
      id: 'imperial_orb',
      name: '황실 보주',
      icon: '🔮',
      color: '#c084fc',
      sourceMinerals: ['gold', 'diamond', 'mithril'],
      orePerTry: 220,
      baseSuccessRate: 0.24,
      pityPerFail: 25,
      desc: '금·다이아몬드·미스릴 광석에서 추출하는 황실의 비보 (실패 시 천장 +25%)'
    }
  };

  const RARE_MATERIAL_ORDER = ['ancient_seal', 'steel_essence', 'imperial_orb'];

  const EXPEDITION_CONFIG = {
    maxBlueprintProbPct: 98,
    zones: {
      ruins_short: {
        id: 'ruins_short',
        name: '고대 변경 유적',
        icon: '🏚️',
        durationSec: 2 * 3600,
        baseBlueprintProbPct: 35,
        failProgressPct: 35,
        rewardGold: 1200,
        desc: '짧은 2시간 정찰 원정. 실패 시 탐사 진척도 +35% 누적 (100% 시 미보유 설계도 확정)'
      },
      ruins_mid: {
        id: 'ruins_mid',
        name: '잊혀진 황실 서고',
        icon: '🏛️',
        durationSec: 4 * 3600,
        baseBlueprintProbPct: 60,
        failProgressPct: 55,
        rewardGold: 2800,
        desc: '균형 잡힌 4시간 유적 발굴. 실패 시 탐사 진척도 +55% 누적'
      },
      ruins_deep: {
        id: 'ruins_deep',
        name: '심연의 고대 성소',
        icon: '⛩️',
        durationSec: 6 * 3600,
        baseBlueprintProbPct: 85,
        failProgressPct: 100,
        rewardGold: 4800,
        desc: '깊은 6시간 대규모 원정. 높은 발견 확률 및 탐사 진척도 +100%(설계도 1종 확정!)'
      }
    },
    zoneOrder: ['ruins_short', 'ruins_mid', 'ruins_deep'],
    oreSupplyTiers: [
      { level: 0, label: '보급 없음', oreCost: 0, bonusPct: 0 },
      { level: 1, label: '소량 보급 (150개 · +6%p)', oreCost: 150, bonusPct: 6 },
      { level: 2, label: '중량 보급 (350개 · +12%p)', oreCost: 350, bonusPct: 12 },
      { level: 3, label: '대량 보급 (600개 · +18%p)', oreCost: 600, bonusPct: 18 }
    ]
  };

  const RELICS_CONFIG = {
    maxEquipped: 2,
    items: {
      ironman_statue: {
        id: 'ironman_statue',
        name: '철인의 기운이 깃든 동상',
        icon: '🗿',
        flavor: '과거 철건적의 용맹함과 만용이 함께 돋보이는 중국풍의 약간은 오래된 동상입니다.',
        effectSummary: '전 병종 매 턴 체력 회복률 +2.5% · 탐험 원정 시간 -20%',
        cost: { ancient_seal: 2, steel_essence: 2 },
        effects: { regenPct: 2.5, expeditionTimeReductionPct: 20 }
      },
      siege_ram_seal: {
        id: 'siege_ram_seal',
        name: '파성추의 혈인',
        icon: '🐏',
        flavor: '수백 번의 성문을 부순 고대 공성군단의 철제 문양입니다.',
        effectSummary: '공성전 공격력 +8% · 적 성 점령 시 약탈 골드 +30%',
        cost: { steel_essence: 2, imperial_orb: 2 },
        effects: { siegeAtkPct: 8, plunderGoldBonusPct: 30 }
      },
      aegis_chalice: {
        id: 'aegis_chalice',
        name: '불굴의 수호 성배',
        icon: '🏆',
        flavor: '함락되지 않은 성채의 수비대장들이 서약을 나누던 황금 성배입니다.',
        effectSummary: '수비전 주둔군 체력 +10% · 점령지 수비 충원 속도 +20%',
        cost: { ancient_seal: 2, imperial_orb: 2 },
        effects: { defenseHpPct: 10, defenseRecoveryBonusPct: 20 }
      },
      artisan_crucible: {
        id: 'artisan_crucible',
        name: '황실 장인의 도가니',
        icon: '🔥',
        flavor: '불순물을 태워 명품만을 남긴다는 전설의 제련 도가니입니다.',
        effectSummary: '장비 제작 2줄 확률 +6%p · 최소 제작 +4Lv · 정련 성공률 +5%p',
        cost: { ancient_seal: 3, steel_essence: 1 },
        effects: { craftSubOptShiftPct: 6, craftMinLvBonus: 4, refineSuccessBonusPct: 5 }
      },
      tactician_codex: {
        id: 'tactician_codex',
        name: '쌍둥이 병법서',
        icon: '📖',
        flavor: '보·기·궁 삼병종의 허를 찌르는 고대 제국 참모부의 비전서입니다.',
        effectSummary: '유리 상성 피해 보너스 +6%p · 전 병종 치명타 확률 +4%',
        cost: { steel_essence: 3, imperial_orb: 1 },
        effects: { counterBonusPct: 6, critRatePct: 4 }
      },
      vein_heart: {
        id: 'vein_heart',
        name: '고대 광맥의 심장',
        icon: '💎',
        flavor: '대륙 심연의 8대 광맥이 한데 모인 결정체입니다.',
        effectSummary: '모든 광석 채굴량 +10% · 광산 돌파 시 행군 보급 회복 +3%p',
        cost: { ancient_seal: 3, imperial_orb: 1 },
        effects: { miningBonusPct: 10, marchSupplyBonusPct: 3 }
      }
    },
    order: ['ironman_statue', 'siege_ram_seal', 'aegis_chalice', 'artisan_crucible', 'tactician_codex', 'vein_heart']
  };

  // 종결 장비 부가옵션 재련 (장비 티어 미만의 모든 하위 광물을 함께 소모 · 전투 영향력별 차등 비용 · 최대치 초과 불가)
  const REFINE_SUBOPT_CONFIG = {
    tierBasePerMineral: {
      bronze: 80,
      iron: 95,
      silver: 110,
      gold: 125,
      diamond: 140,
      mithril: 155,
      orichalcum: 170
    },
    optionSpecs: {
      doubleAttack: { step: 0.4,  weight: 1.50, impactGrade: 'S+', impactLabel: '최상위 DPS (2타+치명·흡혈 이중 적용)' },
      evasion:      { step: 0.4,  weight: 1.40, impactGrade: 'S',  impactLabel: '최상위 생존 (비선형 회피 EHP 급증)' },
      atkPct:       { step: 0.8,  weight: 1.35, impactGrade: 'A+', impactLabel: '상한 없는 화력 + 방어 관통 시너지' },
      hpPct:        { step: 0.8,  weight: 1.25, impactGrade: 'A+', impactLabel: '상한 없는 체력 + 재생·수비 유지력' },
      critRate:     { step: 0.6,  weight: 1.20, impactGrade: 'A',  impactLabel: '안정적 치명타 화력 (상한 75%)' },
      regenPct:     { step: 0.25, weight: 1.15, impactGrade: 'B+', impactLabel: '장기전·광산 병력 복구 유지력' },
      lifestealPct: { step: 0.5,  weight: 1.10, impactGrade: 'B+', impactLabel: '교전 흡혈 유지력' },
      critDamage:   { step: 1.6,  weight: 1.00, impactGrade: 'B',  impactLabel: '치명타 발동 시 조건부 폭딜' }
    }
  };

  // 공성 공방: 공성용 투석기(개당 30분) · 성벽 보강재(개당 10분) — 당일 제작 물품만 사용 가능 (KST 00:00 만료)
  const SIEGE_WORKSHOP_CONFIG = {
    catapult: {
      id: 'catapult',
      name: '공성용 투석기',
      icon: '💣',
      craftDurationSec: 30 * 60,
      oreCost: 400,
      maxDailyStock: 6,
      atkBuffPct: 18,
      preBattleHpDmgPct: 12,
      desc: '공성전 1회 투입 시 공격력 +18% · 전투 개시 전 성벽 포격(적 주둔군 체력 -12% 선제 피해). 당일 제작분만 사용 가능.'
    },
    wall_reinforce: {
      id: 'wall_reinforce',
      name: '성벽 보강재',
      icon: '🧱',
      craftDurationSec: 10 * 60,
      oreCost: 180,
      maxDailyStock: 10,
      defHpBuffPct: 55,
      defArmorBuffPct: 35,
      blocksCatapultStrike: true,
      desc: '점령한 아군 성에 1개 설치(당일 유효). 방어전 1회 발동 시 주둔군 체력 +55% · 방어력 +35% 및 적 투석기 선제 포격 완전 방어.'
    }
  };

  const SEASON_TITLES = {
    champion: {
      id: 'champion',
      name: '제국의 황제',
      icon: '👑',
      metricLabel: '통합 점수 1위',
      desc: '황금 본성·왕관 전용 꾸미기 + 다음 시즌 광석 채굴량 +1% 및 영토 세금 징수량 +1% 동시 적용'
    },
    pioneer: {
      id: 'pioneer',
      name: '심연의 개척자',
      icon: '⛏️',
      metricLabel: '광산 최고 단계 1위',
      desc: '다음 시즌 광석 채굴량 +1%'
    },
    conqueror: {
      id: 'conqueror',
      name: '대륙의 정복자',
      icon: '⚔️',
      metricLabel: '공성 승리 최다 1위',
      desc: '다음 시즌 영토 세금 징수량 +1%'
    },
    fortress: {
      id: 'fortress',
      name: '강철의 성벽',
      icon: '🛡️',
      metricLabel: '수비 성공 최다 1위',
      desc: '다음 시즌 수비 병력 회복 속도 +1%'
    },
    blacksmith: {
      id: 'blacksmith',
      name: '대장간 단골',
      icon: '🔨',
      metricLabel: '장비 제작 최다 1위',
      desc: '다음 시즌 제작 장비 레벨 +1 (Lv.101 명품 장비 허용)'
    }
  };

  const SEASON_TITLE_ORDER = ['champion', 'pioneer', 'conqueror', 'fortress', 'blacksmith'];

  const TITLE_BUFF_OPTIONS = {
    champion: {
      id: 'champion',
      sourceTitle: 'champion',
      name: '제국의 황제',
      icon: '👑',
      effectLabel: '광석 채굴량 +1% · 영토 세금 +1% 동시 적용 (+황금 꾸미기)',
      miningBonusPct: 1,
      taxBonusPct: 1,
      defenseRecoveryBonusPct: 0,
      craftLevelBonus: 0
    },
    pioneer: {
      id: 'pioneer',
      sourceTitle: 'pioneer',
      name: '심연의 개척자',
      icon: '⛏️',
      effectLabel: '광석 채굴량 +1%',
      miningBonusPct: 1,
      taxBonusPct: 0,
      defenseRecoveryBonusPct: 0,
      craftLevelBonus: 0
    },
    conqueror: {
      id: 'conqueror',
      sourceTitle: 'conqueror',
      name: '대륙의 정복자',
      icon: '⚔️',
      effectLabel: '영토 세금 징수량 +1%',
      miningBonusPct: 0,
      taxBonusPct: 1,
      defenseRecoveryBonusPct: 0,
      craftLevelBonus: 0
    },
    fortress: {
      id: 'fortress',
      sourceTitle: 'fortress',
      name: '강철의 성벽',
      icon: '🛡️',
      effectLabel: '수비 병력 회복 속도 +1%',
      miningBonusPct: 0,
      taxBonusPct: 0,
      defenseRecoveryBonusPct: 1,
      craftLevelBonus: 0
    },
    blacksmith: {
      id: 'blacksmith',
      sourceTitle: 'blacksmith',
      name: '대장간 단골',
      icon: '🔨',
      effectLabel: '제작 장비 레벨 +1 (Lv.101 명품 허용)',
      miningBonusPct: 0,
      taxBonusPct: 0,
      defenseRecoveryBonusPct: 0,
      craftLevelBonus: 1
    }
  };

  // 수비 병력 총량(150% 규칙) · 성별 상한(소형 80% / 대형 100%) · 시간당 충원 설정
  const GARRISON_CONFIG = {
    baseTotalRatio: 1.50,              // 기본 전체 수비 한도 = 훈련소 최대 병력 × 150%
    researchBonusRatioPerLv: 0.10,     // '수비 총량 확장' 연구 Lv당 +10%p (최대 200%)
    castleCapRatio: {
      small: 0.80,                     // 소형 성 1개당 최대 배치 상한 = 훈련소 최대 병력 × 80%
      grand: 1.00                      // 중앙 대형 성 1개당 최대 배치 상한 = 훈련소 최대 병력 × 100%
    },
    baseRecoveryFractionPerHour: 0.25, // 시간당 성별 주둔 상한의 25% 충원 (기본 약 4시간 완충)
    minRecoveryPerHour: 4              // 최소 시간당 4명 충원 보장
  };

  const CASTLE_TYPES = {
    capital: { label: '본성', taxPerTick: 135, captureable: false, radius: 22, scorePerHour: 0 },
    small:   { label: '관문', taxPerTick: 55,  captureable: true,  radius: 14, scorePerHour: 10 },
    grand:   { label: '중앙 황실 성채', taxPerTick: 160, captureable: true, radius: 20, scorePerHour: 30 }
  };

  function buildContinentCastles() {
    const cx = 500;
    const cy = 320;
    const castles = [];

    // 4개 황실 성채 권역(남90° / 서180° / 북270° / 동0°) 양옆에 본성 2개씩 배치
    // 최종 구조: (플레이어 본성) — (관문 2개) — (황실 성채 1개), 관문끼리 연결 없음, 중앙 4개 황실 성채 완전 연결(6선)
    const capitalAngles = [67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5, 22.5];
    for (let i = 0; i < 8; i++) {
      const slot = CAPITAL_SLOTS[i];
      const deg = capitalAngles[i];
      const rad = (deg * Math.PI) / 180;
      const x = Math.round(cx + Math.cos(rad) * 425);
      const y = Math.round(cy + Math.sin(rad) * 265);
      castles.push({
        id: 'cap_' + i,
        name: slot.defaultName,
        regionLabel: slot.regionLabel,
        slotColor: slot.color,
        type: 'capital',
        x: x,
        y: y,
        initialOwner: null, // 모든 본성은 최초 [빈 본성] 상태로 시작
        neutralPowerTier: 0,
        neighbors: []
      });
    }

    const smallNames = [
      '남동 초소', '남부 망루', '붉은 관문', '남서 요새',
      '서남 관문', '빙결 보루', '서북 초소', '강철 망루',
      '북서 관문', '검은 첨탑', '북동 초소', '황금 관문',
      '동북 보루', '초원 망루', '동남 초소', '수호 관문'
    ];
    const smallAngleOffsets = [-10.5, 10.5];
    for (let i = 0; i < 16; i++) {
      const capIdx = Math.floor(i / 2);
      const localIdx = i % 2;
      const deg = capitalAngles[capIdx] + smallAngleOffsets[localIdx];
      const rad = (deg * Math.PI) / 180;
      const x = Math.round(cx + Math.cos(rad) * 288);
      const y = Math.round(cy + Math.sin(rad) * 184);
      // 각 본성(cap_0~cap_7)에 연결된 2개 관문 중 1개(총 8개)를 '초반 입문 관문'으로 지정
      const isStarterSmall = (localIdx === 0);
      castles.push({
        id: 'small_' + i,
        name: smallNames[i],
        type: 'small',
        x: x,
        y: y,
        initialOwner: null,
        isStarterSmall: isStarterSmall,
        starterForCapital: isStarterSmall ? ('cap_' + capIdx) : null,
        neutralTier: 'copper',
        neutralLevel: isStarterSmall ? 6 : (18 + (capIdx % 4) * 10),
        neutralTroops: isStarterSmall ? 22 : (38 + (capIdx % 4) * 8),
        neutralEquipRatio: isStarterSmall ? 0.25 : 1.0,
        neutralSubPower: isStarterSmall ? 0 : 0.12,
        neutralRatio: isStarterSmall
          ? { infantry: 34, cavalry: 33, archer: 33 }
          : (i % 3 === 0 ? { infantry: 50, cavalry: 25, archer: 25 } :
             i % 3 === 1 ? { infantry: 25, cavalry: 50, archer: 25 } :
                           { infantry: 25, cavalry: 25, archer: 50 }),
        neighbors: []
      });
    }

    const grandSpecs = [
      { id: 'grand_0', name: '남부 황실 성채', deg: 90,  ratio: { infantry: 40, cavalry: 30, archer: 30 } },
      { id: 'grand_1', name: '서부 황실 성채', deg: 180, ratio: { infantry: 30, cavalry: 30, archer: 40 } },
      { id: 'grand_2', name: '북부 황실 성채', deg: 270, ratio: { infantry: 35, cavalry: 35, archer: 30 } },
      { id: 'grand_3', name: '동부 황실 성채', deg: 0,   ratio: { infantry: 30, cavalry: 40, archer: 30 } }
    ];
    for (let i = 0; i < grandSpecs.length; i++) {
      const g = grandSpecs[i];
      const rad = (g.deg * Math.PI) / 180;
      const x = Math.round(cx + Math.cos(rad) * 130);
      const y = Math.round(cy + Math.sin(rad) * 92);
      castles.push({
        id: g.id,
        name: g.name,
        type: 'grand',
        x: x,
        y: y,
        initialOwner: null,
        neutralTier: 'bronze',
        neutralLevel: 35,
        neutralTroops: 150,
        neutralRatio: g.ratio,
        neighbors: []
      });
    }

    const byId = {};
    castles.forEach(function (c) { byId[c.id] = c; });
    function connect(a, b) {
      if (byId[a].neighbors.indexOf(b) === -1) byId[a].neighbors.push(b);
      if (byId[b].neighbors.indexOf(a) === -1) byId[b].neighbors.push(a);
    }

    // 1) 본성 ↔ 자기 관문 2개 연결 (관문끼리 연결선 제거)
    for (let i = 0; i < 8; i++) {
      const s1 = i * 2;
      const s2 = i * 2 + 1;
      connect('cap_' + i, 'small_' + s1);
      connect('cap_' + i, 'small_' + s2);
    }

    // 2) 권역별 관문 4개(본성 2명분) ↔ 담당 황실 성채 1개 연결
    const grandLinks = [
      ['grand_0', ['small_0', 'small_1', 'small_2', 'small_3']],
      ['grand_1', ['small_4', 'small_5', 'small_6', 'small_7']],
      ['grand_2', ['small_8', 'small_9', 'small_10', 'small_11']],
      ['grand_3', ['small_12', 'small_13', 'small_14', 'small_15']]
    ];
    grandLinks.forEach(function (pair) {
      pair[1].forEach(function (sId) { connect(pair[0], sId); });
    });

    // 3) 중앙 4개 황실 성채 완전 연결 (외곽 4변 + 대각선 2개 = 6개 연결선)
    connect('grand_0', 'grand_1');
    connect('grand_1', 'grand_2');
    connect('grand_2', 'grand_3');
    connect('grand_3', 'grand_0');
    connect('grand_0', 'grand_2');
    connect('grand_1', 'grand_3');

    return castles;
  }

  const CASTLES_MAP = buildContinentCastles();

  // 무한 광산 160단계 테이블 (8티어 × 20단계: 구리~오리하르콘)
  function buildMineStages() {
    const stages = [];
    const formations = [
      { label: '균형 수비대', ratio: { infantry: 34, cavalry: 33, archer: 33 } },
      { label: '중장 보병대', ratio: { infantry: 60, cavalry: 20, archer: 20 } },
      { label: '기습 기병대', ratio: { infantry: 20, cavalry: 60, archer: 20 } },
      { label: '장궁 사수대', ratio: { infantry: 20, cavalry: 20, archer: 60 } },
      { label: '광산 수호 보스', ratio: { infantry: 40, cavalry: 30, archer: 30 } }
    ];

    MINERAL_ORDER.forEach(function (mineralId, mIdx) {
      const mInfo = MINERALS[mineralId];
      for (let stage = 1; stage <= 20; stage++) {
        const globalStage = mIdx * 20 + stage;
        const isBoss = stage % 5 === 0;
        const form = isBoss ? formations[4] : formations[(stage - 1) % 4];

        const rawTroops =
          mIdx === 0
            ? Math.round(7 + stage * 1.55 + (isBoss ? 2 : 0))
            : Math.round(30 + mIdx * 34 + stage * 1.6 + (isBoss ? 5 : 0));
        const highTierTroopScale = mIdx >= 4 ? 1.15 : mIdx >= 2 ? 1.08 : 1.0;
        const baseTroops = Math.round(rawTroops * highTierTroopScale);

        const equipRatio = mIdx === 0 && stage <= 4 ? 0.15 + (stage - 1) * 0.22 : 1.0;
        const equipLevel = mIdx === 0
          ? Math.min(72, Math.round(1 + ((stage - 1) / 19) * 66))
          : Math.min(84, Math.round(6 + ((stage - 1) / 19) * 76));
        const subOptPower = Math.min(
          0.38,
          Math.max(0, (stage - 9) * (0.014 + mIdx * 0.002))
        );

        stages.push({
          globalStage: globalStage,
          mineral: mineralId,
          mineralName: mInfo.name,
          stage: stage,
          isBoss: isBoss,
          name: mInfo.name + ' 광산 ' + stage + '단계' + (isBoss ? ' [수호자]' : ''),
          formationLabel: form.label,
          troops: baseTroops,
          ratio: form.ratio,
          equipTier: mineralId,
          equipLevel: equipLevel,
          equipRatio: equipRatio,
          subOptPower: subOptPower,
          firstClearGold: Math.round((1120 + stage * 450) * Math.pow(1.76, mIdx) * (isBoss ? 1.75 : 1))
        });
      }
    });

    return stages;
  }

  const MINE_STAGES = buildMineStages();

  // 첫 접속 10초 요약 카드 (3장 슬라이드)
  const ONBOARDING_SLIDES = [
    {
      step: 1,
      icon: '👑',
      badge: '① 주간 목표',
      title: '금요일 23시, 제국의 황제에 오르세요',
      summary: '매주 월 08:00 ~ 금 23:00(KST) 시즌 동안 통합 점수 1위를 달성하면 [제국의 황제] 칭호와 황금 본성을 획득합니다. 토·일은 자동 정비기간입니다.',
      bullets: [
        '🏰 <b>영토 패권 (약 70%)</b>: 소형 성 10점/시 · 중앙 대형 성 30점/시 누적',
        '⛏️ <b>무한광산 돌파 (약 30%)</b>: 미스릴~오리하르콘 돌파로 금요일 막판 역전!',
        '🔥 <b>결전의 날</b>: 목 23:00 ~ 금 23:00(마지막 24시간) 영토 점수 <b>2배</b>!'
      ]
    },
    {
      step: 2,
      icon: '⏰',
      badge: '② 하루 루틴',
      title: '매일 오전 08시 충전권으로 3단계 성장',
      summary: '매일 08:00(KST) 병력 충전권이 일괄 지급됩니다. 미사용 충전권은 최대 2배까지 쌓이므로 바빠도 손해가 없습니다.',
      bullets: [
        '⛏️ <b>1단계 광산</b>: 충전 병력으로 무한광산을 돌파해 자동 채굴 속도 상승',
        '⚒️ <b>2단계 대장간</b>: 채굴한 광석으로 보/기/궁 일괄 장비 제작 및 교체',
        '🗺️ <b>3단계 영토</b>: 본성 옆 <b>🌱 입문 소형 성</b>부터 점령해 세금·점수 확보'
      ]
    },
    {
      step: 3,
      icon: '🛡️',
      badge: '③ 수비와 상성',
      title: '150% 수비 배치 필수 · 보/기/궁 상성 공략',
      summary: '점령한 성은 공격 병력과 별개로 관리되는 수비 병력을 배치해야 적의 침공을 막아낼 수 있습니다.',
      bullets: [
        '🛡️ <b>150% 수비 편성</b>: [수비 편성] 탭에서 훈련소 최대 병력의 150% 한도로 성마다 배치',
        '🗺️ <b>인접 진격 &amp; 반제국 연합 레이드</b>: 연결된 관문·황실 성채만 공격 가능! 황실 성채 2개+ 독식 상대는 보호막 단축 + 공격 버프 발동',
        '🧱 <b>점령 보호막</b>: 관문 기본 20분(최대 40분) · 황실 성채 기본 30분(최대 60분)'
      ]
    }
  ];

  // 6단계 초보자 가이드 미션 (players/{uid}.tutorial에 완료 단계 저장, 기존 유저 소급 보상 지원)
  const GUIDE_MISSIONS = [
    {
      step: 1,
      title: '대장간에서 장비 1회 제작하기',
      shortTitle: '장비 1회 제작',
      rewardText: '500G + 구리 50',
      rewards: { gold: 500, ores: { copper: 50 }, charges: 0 },
      targetTab: 'forge',
      highlightSelector: '[data-action="craft-equip"]'
    },
    {
      step: 2,
      title: '장비 1부위 이상 장착하기',
      shortTitle: '장비 1부위 장착',
      rewardText: '500G',
      rewards: { gold: 500, ores: {}, charges: 0 },
      targetTab: 'forge',
      highlightSelector: '[data-action="equip-pending"], [data-action="equip-inv-item"], [data-action="craft-equip"]'
    },
    {
      step: 3,
      title: '무한광산 1단계 이상 돌파하기',
      shortTitle: '무한광산 1층 돌파',
      rewardText: '1,000G + 구리 80',
      rewards: { gold: 1000, ores: { copper: 80 }, charges: 0 },
      targetTab: 'mine',
      highlightSelector: '[data-action="challenge-mine"]'
    },
    {
      step: 4,
      title: "연구소 [자원·성장]에서 '일일 충전권 증가' Lv.1 연구하기",
      shortTitle: '일일 충전권 Lv.1 연구',
      rewardText: '500G + 충전권 1회',
      rewards: { gold: 500, ores: {}, charges: 1 },
      targetTab: 'research',
      researchCategory: 'resource',
      highlightSelector: '[data-research-card="dailyCharges"]'
    },
    {
      step: 5,
      title: '지도에서 소형 성 1개 이상 점령/보유하기',
      shortTitle: '소형 성 1개 점령',
      rewardText: '1,000G + 구리 100',
      rewards: { gold: 1000, ores: { copper: 100 }, charges: 0 },
      targetTab: 'map',
      highlightSelector: '[data-action="attack-castle"]'
    },
    {
      step: 6,
      title: '[수비 편성] 탭에서 점령한 성에 수비 병력 1명 이상 배치 후 저장하기',
      shortTitle: '수비 병력 배치·저장',
      rewardText: '1,000G + 충전권 1회',
      rewards: { gold: 1000, ores: {}, charges: 1 },
      targetTab: 'defense',
      highlightSelector: '[data-action="save-defense"]'
    }
  ];

  PTE.Config = {
    CLIENT_VERSION: CLIENT_VERSION,
    START_RESOURCES: START_RESOURCES,
    MAX_PLAYERS: MAX_PLAYERS,
    UNIT_TYPES: UNIT_TYPES,
    UNIT_ORDER: UNIT_ORDER,
    COMBAT_RULES: COMBAT_RULES,
    MINERALS: MINERALS,
    MINERAL_ORDER: MINERAL_ORDER,
    EQUIP_SLOTS: EQUIP_SLOTS,
    FORGE_STAGES: FORGE_STAGES,
    SUB_OPTIONS: SUB_OPTIONS,
    SUB_OPTION_KEYS: SUB_OPTION_KEYS,
    BARRACKS_CONFIG: BARRACKS_CONFIG,
    RESEARCH_CATEGORIES: RESEARCH_CATEGORIES,
    RESEARCH_CONFIG: RESEARCH_CONFIG,
    RESEARCH_ORDER: RESEARCH_ORDER,
    CAPITAL_SLOTS: CAPITAL_SLOTS,
    GARRISON_CONFIG: GARRISON_CONFIG,
    CASTLE_TYPES: CASTLE_TYPES,
    CASTLES_MAP: CASTLES_MAP,
    MINE_STAGES: MINE_STAGES,
    ONBOARDING_SLIDES: ONBOARDING_SLIDES,
    GUIDE_MISSIONS: GUIDE_MISSIONS,
    TAX_TICK_SECONDS: TAX_TICK_SECONDS,
    SEASON_CONFIG: SEASON_CONFIG,
    ANTI_EMPIRE_RAID_CONFIG: ANTI_EMPIRE_RAID_CONFIG,
    SEASON_BALANCE_PATCH_CONFIG: SEASON_BALANCE_PATCH_CONFIG,
    getKstDayIndex: getKstDayIndex,
    getNextDaily08KstMs: getNextDaily08KstMs,
    getKstWeekInfo: getKstWeekInfo,
    formatKstDateTime: formatKstDateTime,
    getKstDateKey: getKstDateKey,
    getSecondsUntilKstMidnight: getSecondsUntilKstMidnight,
    RARE_MATERIALS: RARE_MATERIALS,
    RARE_MATERIAL_ORDER: RARE_MATERIAL_ORDER,
    EXPEDITION_CONFIG: EXPEDITION_CONFIG,
    RELICS_CONFIG: RELICS_CONFIG,
    REFINE_SUBOPT_CONFIG: REFINE_SUBOPT_CONFIG,
    SIEGE_WORKSHOP_CONFIG: SIEGE_WORKSHOP_CONFIG,
    SEASON_TITLES: SEASON_TITLES,
    SEASON_TITLE_ORDER: SEASON_TITLE_ORDER,
    TITLE_BUFF_OPTIONS: TITLE_BUFF_OPTIONS
  };
})(window);
