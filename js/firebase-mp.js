/**
 * Protect the Empire - Firebase Auth & Firestore Multiplayer Module (v6)
 * - CDN ES Module (Firebase v11.6.0) — 별도 빌드 없이 브라우저 직접 실행
 * - 무료 한도(Spark Plan) 최적화: 매초 쓰기 금지, 실제 행동 시에만 기록
 * - 문서 구조: meta/season, world/map, world/logs (최대 30건), players/{uid}
 * - 빈 본성 배정, 공성전, 수비 편성, 시즌 정산/개막/초기화는 runTransaction으로 원자적 처리
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  onSnapshot,
  runTransaction,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "AIzaSyDMNUSoaQOWdpVrzSfyC_tju6MA0eo_QaU",
  authDomain: "protect-the-empire.firebaseapp.com",
  projectId: "protect-the-empire",
  storageBucket: "protect-the-empire.firebasestorage.app",
  messagingSenderId: "62749998597",
  appId: "1:62749998597:web:e99dcbc8da94037c4f666c",
  measurementId: "G-DYKT1PCVV8"
};

const EMAIL_DOMAIN = '@protect-empire.game';
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// 카톡 인앱 브라우저 및 모바일 사파리 호환 자동 로그인 유지 설정
setPersistence(auth, browserLocalPersistence).catch(() => {
  return setPersistence(auth, browserSessionPersistence).catch(() => {});
});

const PTE = (window.PTE = window.PTE || {});

const metaSeasonRef = () => doc(db, 'meta', 'season');
const worldMapRef = () => doc(db, 'world', 'map');
const worldLogsRef = () => doc(db, 'world', 'logs');
const playerDocRef = (uid) => doc(db, 'players', uid);
const playersColRef = () => collection(db, 'players');

let unsubs = [];

function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

function validateCredentials(usernameRaw, passwordRaw) {
  const username = normalizeUsername(usernameRaw);
  const password = String(passwordRaw || '');
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return { ok: false, msg: '아이디는 영문 소문자·숫자·밑줄(_) 조합 3~20자로 입력해 주세요.' };
  }
  if (password.length < 6) {
    return { ok: false, msg: '비밀번호는 6자리 이상 입력해 주세요.' };
  }
  return { ok: true, username, email: username + EMAIL_DOMAIN, password };
}

function emailToUsername(email) {
  if (!email) return '';
  return String(email).replace(EMAIL_DOMAIN, '');
}

function translateFirebaseError(err) {
  if (!err) return '알 수 없는 오류가 발생했습니다.';
  if (err.isGameError && err.message) return err.message;
  const code = err.code || '';
  if (code === 'auth/email-already-in-use') return '이미 사용 중인 아이디입니다. 다른 아이디를 선택하거나 로그인해 주세요.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return '아이디 또는 비밀번호가 올바르지 않습니다.';
  }
  if (code === 'auth/weak-password') return '비밀번호는 6자리 이상이어야 합니다.';
  if (code === 'auth/invalid-email') return '아이디 형식이 올바르지 않습니다. (영문/숫자만 사용)';
  if (code === 'auth/too-many-requests') return '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.';
  if (code === 'auth/network-request-failed') return '네트워크 연결을 확인해 주세요.';
  if (code === 'permission-denied') return 'Firestore 보안 규칙(권한) 오류입니다. 보안 규칙 설정을 확인해 주세요.';
  if (code === 'unavailable') return '서버 연결이 일시적으로 불안정합니다. 잠시 후 다시 시도해 주세요.';
  return err.message || '요청 처리 중 오류가 발생했습니다.';
}

function makeGameError(msg, code) {
  const e = new Error(msg);
  e.isGameError = true;
  if (code) e.gameCode = code;
  return e;
}

function stripUndefined(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function resolveCanonicalEndMs(metaData, nowMs) {
  const startMs = (metaData && metaData.startMs) || nowMs;
  const maxDurMs = PTE.Config.SEASON_CONFIG.durationSeconds * 1000;
  const rawEndMs = (metaData && metaData.endMs) || PTE.Config.getKstWeekInfo(startMs).seasonEndMs;
  if (metaData && !metaData.isPreseason && rawEndMs > startMs + maxDurMs) {
    return PTE.Config.getKstWeekInfo(startMs).seasonEndMs;
  }
  return rawEndMs;
}

/**
 * meta/season + world/map + players 맵으로부터 순수 엔진용 임시 상태 구성
 */
function buildTxState(metaData, mapData, logsData, lordsMap, myUid, nowMs) {
  const isPre = !!(metaData && metaData.isPreseason);
  const startMs = (metaData && metaData.startMs) || nowMs;
  const endMs = resolveCanonicalEndMs(metaData, nowMs);
  const spanSec = !isPre && endMs > startMs
    ? Math.max(1, Math.floor((endMs - startMs) / 1000))
    : PTE.Config.SEASON_CONFIG.durationSeconds;
  const elapsedSec = isPre
    ? Math.max(0, Math.floor((nowMs - startMs) / 1000))
    : (metaData && metaData.status === 'offseason'
      ? spanSec
      : Math.max(0, Math.min(spanSec, Math.floor((nowMs - startMs) / 1000))));

  const castles = PTE.State.normalizeCastlesMap(mapData && mapData.castles, elapsedSec);
  const lords = {};
  Object.keys(lordsMap || {}).forEach((uid) => {
    if (lordsMap[uid]) {
      lords[uid] = PTE.State.normalizePlayerDoc(lordsMap[uid], myUid);
    }
  });

  const me = myUid && lords[myUid] ? lords[myUid] : null;
  return {
    version: PTE.State.STATE_VERSION,
    myUid: myUid || null,
    isSpectator: false,
    settings: me ? me.settings : PTE.State.loadLocalPrefs(),
    season: {
      number: (metaData && metaData.seasonNumber) || 1,
      name: (metaData && metaData.seasonName) || '제1시즌: 깨어난 대륙',
      isPreseason: isPre,
      cheatPanelEnabled: !!(metaData && metaData.cheatPanelEnabled),
      hostUid: (metaData && metaData.hostUid) || null,
      weekIndex: (metaData && metaData.weekIndex) || PTE.Config.getKstWeekInfo(nowMs).weekIndex,
      startMs: startMs,
      endMs: endMs,
      nextStartMs: (metaData && metaData.nextStartMs) || PTE.Config.getKstWeekInfo(nowMs).nextStartMs,
      status: (metaData && metaData.status) || 'active',
      elapsedSeconds: elapsedSec,
      durationSeconds: spanSec,
      dayNumber: Math.min(PTE.Config.SEASON_CONFIG.maxSeasonDays || 5, Math.floor(elapsedSec / 86400) + 1),
      prevChampionId: (metaData && metaData.prevChampionId) || null,
      prevChampionName: (metaData && metaData.prevChampionName) || null,
      prevChampionKingdom: (metaData && metaData.prevChampionKingdom) || null,
      pendingSettlement: (metaData && metaData.pendingSettlement) || null,
      balancePatch: PTE.State.normalizeBalancePatch(metaData && metaData.balancePatch),
      minClientVersion: (metaData && metaData.minClientVersion) || '',
      pendingTitleChoices: me ? me.pendingTitleChoices : null,
      preselectedTitleBuffId: me ? me.preselectedTitleBuffId : null,
      needsLoginTitleChoice: me ? !!me.needsLoginTitleChoice : false,
      seasonResetNonce: (metaData && metaData.seasonResetNonce) || 0,
      seasonResetToken: (metaData && metaData.seasonResetToken) || 0
    },
    lords: lords,
    castles: castles,
    hallOfFame: Array.isArray(metaData && metaData.hallOfFame) ? JSON.parse(JSON.stringify(metaData.hallOfFame)) : [],
    chronicle: Array.isArray(logsData && logsData.entries) ? JSON.parse(JSON.stringify(logsData.entries)).slice(0, 30) : [],
    pendingCraft: me ? me.pendingCraft : null,
    lastReport: null
  };
}

function serializeSeasonMeta(txState, nowMs) {
  return stripUndefined({
    seasonNumber: txState.season.number,
    seasonName: txState.season.name,
    isPreseason: !!txState.season.isPreseason,
    cheatPanelEnabled: !!txState.season.cheatPanelEnabled,
    hostUid: txState.season.hostUid || null,
    weekIndex: txState.season.weekIndex,
    startMs: txState.season.startMs,
    endMs: txState.season.endMs,
    nextStartMs: txState.season.nextStartMs,
    status: txState.season.status,
    prevChampionId: txState.season.prevChampionId || null,
    prevChampionName: txState.season.prevChampionName || null,
    prevChampionKingdom: txState.season.prevChampionKingdom || null,
    pendingSettlement: txState.season.pendingSettlement || null,
    balancePatch: PTE.State.normalizeBalancePatch(txState.season.balancePatch),
    minClientVersion: txState.season.minClientVersion || (PTE.Config && PTE.Config.CLIENT_VERSION) || '',
    hallOfFame: Array.isArray(txState.hallOfFame) ? txState.hallOfFame : [],
    seasonResetNonce: txState.season.seasonResetNonce || 0,
    seasonResetToken: txState.season.seasonResetToken || 0,
    updatedAtMs: nowMs
  });
}

function compareVersionStr(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (sa === sb) return 0;
  return sa > sb ? 1 : -1;
}

function checkSeasonTokenMatch(metaData, expectedSeasonMeta) {
  const serverMinVer = metaData && metaData.minClientVersion ? String(metaData.minClientVersion) : '';
  const myVer = (PTE.Config && PTE.Config.CLIENT_VERSION) || '';
  if (serverMinVer && myVer && compareVersionStr(serverMinVer, myVer) > 0) {
    throw makeGameError('새 밸런스 패치가 적용되었습니다! 최신 버전으로 새로고침한 뒤 다시 시도해 주세요.', 'CLIENT_OUTDATED');
  }
  if (!expectedSeasonMeta) return;
  const serverToken = (metaData && metaData.seasonResetToken) || 0;
  const serverSeasonNum = (metaData && metaData.seasonNumber) || 1;
  const expectedToken = expectedSeasonMeta.seasonResetToken || 0;
  const expectedSeasonNum = expectedSeasonMeta.seasonNumber || 1;
  if (serverToken !== expectedToken || serverSeasonNum !== expectedSeasonNum) {
    throw makeGameError('새 시즌이 시작되어 게임 상태가 초기화되었습니다.', 'SEASON_RESET_CONFLICT');
  }
}

function collectPlayerUidsFromMap(mapData) {
  const uids = [];
  const castles = (mapData && mapData.castles) || {};
  PTE.Config.CAPITAL_SLOTS.forEach((slot) => {
    const c = castles[slot.capitalId];
    if (c && c.ownerId && uids.indexOf(c.ownerId) === -1) {
      uids.push(c.ownerId);
    }
  });
  return uids;
}

const FirebaseMP = {
  auth,
  db,
  emailToUsername,
  translateError: translateFirebaseError,

  initAuthListener(callback) {
    return onAuthStateChanged(auth, (user) => {
      callback(user ? { uid: user.uid, email: user.email, username: emailToUsername(user.email) } : null);
    });
  },

  async signUp(usernameRaw, passwordRaw) {
    const v = validateCredentials(usernameRaw, passwordRaw);
    if (!v.ok) return v;
    try {
      const cred = await createUserWithEmailAndPassword(auth, v.email, v.password);
      return { ok: true, uid: cred.user.uid, username: v.username };
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  async signIn(usernameRaw, passwordRaw) {
    const v = validateCredentials(usernameRaw, passwordRaw);
    if (!v.ok) return v;
    try {
      const cred = await signInWithEmailAndPassword(auth, v.email, v.password);
      return { ok: true, uid: cred.user.uid, username: v.username };
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  async signOut() {
    this.stopWorldSync();
    await fbSignOut(auth);
  },

  /**
   * 최초 접속 시 meta/season, world/map, world/logs 문서가 비어있으면 안전하게 초기화
   */
  async ensureWorldInitialized(firstUid) {
    const nowMs = Date.now();
    try {
      await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());

        let metaData = metaSnap.exists() ? metaSnap.data() : null;
        if (!metaData) {
          metaData = PTE.State.createInitialSeasonMeta(firstUid || null, nowMs, true);
          tx.set(metaSeasonRef(), stripUndefined(metaData));
        } else if (!metaData.hostUid && firstUid) {
          metaData = Object.assign({}, metaData, { hostUid: firstUid, updatedAtMs: nowMs });
          tx.set(metaSeasonRef(), stripUndefined(metaData));
        }

        if (!mapSnap.exists()) {
          const initialCastles = PTE.State.createInitialCastles(0);
          tx.set(worldMapRef(), stripUndefined({ castles: initialCastles, updatedAtMs: nowMs }));
        }

        if (!logsSnap.exists()) {
          tx.set(worldLogsRef(), stripUndefined({
            entries: [{
              id: 'evt_' + nowMs + '_init',
              time: 0,
              createdAtMs: nowMs,
              type: 'system',
              text: '⚜ 8인 실시간 대륙 정복전이 개설되었습니다! 빈 본성에 입장해 제국을 건국하세요.'
            }],
            updatedAtMs: nowMs
          }));
        }
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  /**
   * 실시간 동기화 리스너 (meta/season, world/map, world/logs, players 컬렉션)
   */
  startWorldSync(callbacks) {
    this.stopWorldSync();
    const ready = { meta: false, map: false, logs: false, players: false };
    let readyFired = false;

    const checkReady = () => {
      if (!readyFired && ready.meta && ready.map && ready.logs && ready.players) {
        readyFired = true;
        if (callbacks.onReady) callbacks.onReady();
      }
    };

    const handleErr = (source, err) => {
      if (callbacks.onError) callbacks.onError(source, translateFirebaseError(err), err);
    };

    unsubs.push(onSnapshot(metaSeasonRef(), (snap) => {
      ready.meta = true;
      if (callbacks.onMeta) callbacks.onMeta(snap.exists() ? snap.data() : null);
      checkReady();
    }, (err) => handleErr('meta/season', err)));

    unsubs.push(onSnapshot(worldMapRef(), (snap) => {
      ready.map = true;
      if (callbacks.onMap) callbacks.onMap(snap.exists() ? snap.data() : null);
      checkReady();
    }, (err) => handleErr('world/map', err)));

    unsubs.push(onSnapshot(worldLogsRef(), (snap) => {
      ready.logs = true;
      if (callbacks.onLogs) callbacks.onLogs(snap.exists() ? snap.data() : { entries: [] });
      checkReady();
    }, (err) => handleErr('world/logs', err)));

    unsubs.push(onSnapshot(playersColRef(), (querySnap) => {
      ready.players = true;
      const map = {};
      querySnap.forEach((d) => {
        map[d.id] = d.data();
      });
      if (callbacks.onPlayers) callbacks.onPlayers(map);
      checkReady();
    }, (err) => handleErr('players', err)));
  },

  stopWorldSync() {
    unsubs.forEach((fn) => {
      try { fn(); } catch (e) { /* ignore */ }
    });
    unsubs = [];
  },

  /**
   * [트랜잭션] 빈 본성 배정 및 건국 (동시 입장 충돌 원천 차단)
   */
  async claimCapitalTransaction(uid, username, kingdomNameRaw, playerNameRaw, preferredCapitalId) {
    const valid = PTE.Engine.validateSetupNames(kingdomNameRaw, playerNameRaw);
    if (!valid.ok) return valid;

    const nowMs = Date.now();
    try {
      const result = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());
        const playerSnap = await tx.get(playerDocRef(uid));

        if (playerSnap.exists()) {
          return { ok: true, alreadyJoined: true, capitalId: playerSnap.data().capitalId, msg: '이미 제국이 건국되어 있습니다.' };
        }

        let metaData = metaSnap.exists()
          ? metaSnap.data()
          : PTE.State.createInitialSeasonMeta(uid, nowMs, true);

        // 가장 먼저 가입한 유저를 방장(hostUid)으로 자동 등록
        let becameHost = false;
        if (!metaData.hostUid) {
          metaData = Object.assign({}, metaData, { hostUid: uid, updatedAtMs: nowMs });
          becameHost = true;
        }

        const startMs = metaData.startMs || nowMs;
        const elapsedSec = metaData.isPreseason
          ? Math.max(0, Math.floor((nowMs - startMs) / 1000))
          : Math.max(0, Math.min(PTE.Config.SEASON_CONFIG.durationSeconds, Math.floor((nowMs - startMs) / 1000)));

        const castles = mapSnap.exists()
          ? PTE.State.normalizeCastlesMap(mapSnap.data().castles, elapsedSec)
          : PTE.State.createInitialCastles(elapsedSec);

        // 빈 본성 탐색
        const emptySlots = PTE.Config.CAPITAL_SLOTS.filter((slot) => {
          const rt = castles[slot.capitalId];
          return !rt || !rt.ownerId;
        });

        if (emptySlots.length === 0) {
          throw makeGameError('대륙의 8개 본성이 모두 마감되었습니다! 관전 모드로 대륙을 관람할 수 있습니다.', 'FULL');
        }

        let chosenSlot = null;
        if (preferredCapitalId && preferredCapitalId !== 'auto') {
          chosenSlot = emptySlots.find((s) => s.capitalId === preferredCapitalId) || null;
          if (!chosenSlot) {
            throw makeGameError('방금 다른 영주가 선택한 본성을 차지했습니다! 다른 빈 본성을 선택해 주세요.', 'TAKEN');
          }
        } else {
          chosenSlot = emptySlots[0];
        }

        // 본성 점유 반영
        castles[chosenSlot.capitalId].ownerId = uid;
        castles[chosenSlot.capitalId].isEmptyCapital = false;
        castles[chosenSlot.capitalId].customName = valid.kingdomName;
        castles[chosenSlot.capitalId].lastCapturedAt = elapsedSec;
        castles[chosenSlot.capitalId].scoreSyncedAtSec = elapsedSec;

        const curSeasonNum = metaData.seasonNumber || 1;
        const curResetToken = metaData.seasonResetToken || 0;
        const newPlayerDoc = PTE.State.createInitialPlayerDoc({
          uid: uid,
          username: username || '',
          name: valid.playerName,
          kingdomName: valid.kingdomName,
          capitalId: chosenSlot.capitalId,
          color: chosenSlot.color,
          nowMs: nowMs,
          seasonNumber: curSeasonNum,
          seasonResetToken: curResetToken,
          settings: PTE.State.loadLocalPrefs(),
          tutorial: PTE.State.createDefaultTutorial(false, {
            seasonNumber: curSeasonNum,
            resetToken: curResetToken
          })
        });

        const logs = logsSnap.exists() && Array.isArray(logsSnap.data().entries)
          ? logsSnap.data().entries.slice(0, 29)
          : [];
        logs.unshift({
          id: 'evt_' + nowMs + '_join',
          time: elapsedSec,
          createdAtMs: nowMs,
          type: 'system',
          text: '🏰 [' + valid.kingdomName + ']의 영주 ' + valid.playerName + '이(가) ' + chosenSlot.regionLabel + '에 제국을 건국했습니다!' + (becameHost ? ' (👑 방장)' : '')
        });

        tx.set(metaSeasonRef(), stripUndefined(metaData));
        tx.set(worldMapRef(), stripUndefined({ castles: castles, updatedAtMs: nowMs }));
        tx.set(playerDocRef(uid), PTE.State.serializePlayerForFirestore(newPlayerDoc));
        tx.set(worldLogsRef(), stripUndefined({ entries: logs.slice(0, 30), updatedAtMs: nowMs }));

        return {
          ok: true,
          capitalId: chosenSlot.capitalId,
          becameHost: becameHost,
          msg: '[' + valid.kingdomName + '] 건국 완료! (' + chosenSlot.regionLabel + ')' + (becameHost ? ' · 최초 입장으로 방장 권한이 부여되었습니다.' : '')
        };
      });
      return result;
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * 최신 서버 상태 즉시 재조회 (시즌 초기화 감지 시 옛날 로컬 상태 덮어쓰기 방지용)
   */
  async fetchFreshWorldState() {
    try {
      const [metaSnap, mapSnap, logsSnap, playersSnap] = await Promise.all([
        getDoc(metaSeasonRef()),
        getDoc(worldMapRef()),
        getDoc(worldLogsRef()),
        getDocs(playersColRef())
      ]);
      const playersMap = {};
      playersSnap.forEach((d) => {
        playersMap[d.id] = d.data();
      });
      return {
        ok: true,
        meta: metaSnap.exists() ? metaSnap.data() : null,
        map: mapSnap.exists() ? mapSnap.data() : null,
        logs: logsSnap.exists() ? logsSnap.data() : { entries: [] },
        players: playersMap
      };
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  /**
   * 개인 행동 저장 (제작, 업그레이드, 충전, 광산 도전, 광물 판매, 칭호 선택 등)
   * - 트랜잭션으로 meta/season의 seasonResetToken을 대조해 시즌 초기화 직후 옛날 로컬 데이터 덮어쓰기를 원천 차단
   */
  async savePlayerState(uid, lordObj, optionalLogEntry, expectedSeasonMeta) {
    if (!uid || !lordObj) return { ok: false, msg: '플레이어 정보가 없습니다.' };
    try {
      const payload = PTE.State.serializePlayerForFirestore(lordObj);
      await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const metaData = metaSnap.exists() ? metaSnap.data() : null;
        checkSeasonTokenMatch(metaData, expectedSeasonMeta);

        const serverSeasonNum = (metaData && metaData.seasonNumber) || 1;
        const serverToken = (metaData && metaData.seasonResetToken) || 0;
        payload.seasonNumber = serverSeasonNum;
        payload.seasonResetToken = serverToken;
        if (payload.tutorial && typeof payload.tutorial === 'object') {
          payload.tutorial.seasonNumber = serverSeasonNum;
          payload.tutorial.resetToken = serverToken;
        }
        tx.set(playerDocRef(uid), payload);
      });
      if (optionalLogEntry) {
        await this.appendContinentLog(optionalLogEntry);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * 대륙 속보 추가 (최근 30건 유지)
   */
  async appendContinentLog(entry) {
    if (!entry || !entry.text) return;
    const nowMs = Date.now();
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(worldLogsRef());
        const entries = snap.exists() && Array.isArray(snap.data().entries)
          ? snap.data().entries.slice(0, 29)
          : [];
        entries.unshift(stripUndefined(entry));
        tx.set(worldLogsRef(), { entries: entries.slice(0, 30), updatedAtMs: nowMs });
      });
    } catch (e) {
      // 로그 추가 실패는 핵심 행동을 중단시키지 않음
    }
  },

  /**
   * [트랜잭션] 점령지 수비 편성 저장 (world/map + players/{uid})
   */
  async saveCastleGarrisonTransaction(uid, castleId, newTarget, expectedSeasonMeta) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const playerSnap = await tx.get(playerDocRef(uid));

        if (!metaSnap.exists() || !mapSnap.exists() || !playerSnap.exists()) {
          throw makeGameError('월드 또는 플레이어 정보를 불러올 수 없습니다.');
        }

        const metaData = metaSnap.data();
        checkSeasonTokenMatch(metaData, expectedSeasonMeta);

        const txState = buildTxState(
          metaData,
          mapSnap.data(),
          { entries: [] },
          { [uid]: playerSnap.data() },
          uid,
          nowMs
        );

        PTE.Engine.settlePlayerResourcesUpTo(txState, uid, nowMs);
        const out = PTE.Engine.setCastleGarrison(txState, uid, castleId, newTarget);
        if (!out.ok) {
          throw makeGameError(out.msg);
        }

        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(playerDocRef(uid), PTE.State.serializePlayerForFirestore(txState.lords[uid]));
        return out;
      });
      return res;
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [트랜잭션] 점령지 전체 수비 편성 일괄 저장 (world/map + players/{uid})
   * - 모든 소유 성의 초안을 한 번의 원자적 트랜잭션으로 검증·저장 (저장 순서 제약 및 경합 해소)
   */
  async saveAllCastleGarrisonsTransaction(uid, targetMap, expectedSeasonMeta) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const playerSnap = await tx.get(playerDocRef(uid));

        if (!metaSnap.exists() || !mapSnap.exists() || !playerSnap.exists()) {
          throw makeGameError('월드 또는 플레이어 정보를 불러올 수 없습니다.');
        }

        const metaData = metaSnap.data();
        checkSeasonTokenMatch(metaData, expectedSeasonMeta);

        const txState = buildTxState(
          metaData,
          mapSnap.data(),
          { entries: [] },
          { [uid]: playerSnap.data() },
          uid,
          nowMs
        );

        PTE.Engine.settlePlayerResourcesUpTo(txState, uid, nowMs);
        const out = PTE.Engine.setAllCastleGarrisons(txState, uid, targetMap);
        if (!out.ok) {
          throw makeGameError(out.msg);
        }

        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(playerDocRef(uid), PTE.State.serializePlayerForFirestore(txState.lords[uid]));
        return out;
      });
      return res;
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [트랜잭션] 대륙 공성전 및 성 점령
   * - 상대방 players/{targetUid}의 최신 장비/연구 스펙과 world/map의 수비 병력(경과 회복 반영)을 불러와 정확히 계산
   */
  async attackCastleTransaction(uid, castleId, expectedSeasonMeta, attackOptions) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());
        const atkSnap = await tx.get(playerDocRef(uid));

        if (!metaSnap.exists() || !mapSnap.exists() || !atkSnap.exists()) {
          throw makeGameError('월드 또는 플레이어 정보를 찾을 수 없습니다.');
        }

        const metaData = metaSnap.data();
        checkSeasonTokenMatch(metaData, expectedSeasonMeta);

        const mapData = mapSnap.data();
        const targetRt = mapData && mapData.castles ? mapData.castles[castleId] : null;
        const targetUid = targetRt && targetRt.ownerId && targetRt.ownerId !== uid ? targetRt.ownerId : null;

        let defSnap = null;
        if (targetUid) {
          defSnap = await tx.get(playerDocRef(targetUid));
        }

        const lordsMap = { [uid]: atkSnap.data() };
        if (targetUid && defSnap && defSnap.exists()) {
          lordsMap[targetUid] = defSnap.data();
        }

        const txState = buildTxState(
          metaData,
          mapData,
          logsSnap.exists() ? logsSnap.data() : { entries: [] },
          lordsMap,
          uid,
          nowMs
        );

        const battleOut = PTE.Engine.attackCastle(txState, uid, castleId, nowMs, attackOptions || {});
        if (!battleOut.ok) {
          throw makeGameError(battleOut.msg);
        }

        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(playerDocRef(uid), PTE.State.serializePlayerForFirestore(txState.lords[uid]));
        if (targetUid && txState.lords[targetUid]) {
          tx.set(playerDocRef(targetUid), PTE.State.serializePlayerForFirestore(txState.lords[targetUid]));
        }
        tx.set(worldLogsRef(), stripUndefined({ entries: txState.chronicle.slice(0, 30), updatedAtMs: nowMs }));

        return battleOut;
      });
      return res;
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [트랜잭션] 아군 점령 성에 당일 제작한 성벽 보강재 설치 (world/map + players/{uid})
   */
  async installWallReinforcementTransaction(uid, castleId, expectedSeasonMeta) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const playerSnap = await tx.get(playerDocRef(uid));

        if (!metaSnap.exists() || !mapSnap.exists() || !playerSnap.exists()) {
          throw makeGameError('월드 또는 플레이어 정보를 불러올 수 없습니다.');
        }

        const metaData = metaSnap.data();
        checkSeasonTokenMatch(metaData, expectedSeasonMeta);

        const txState = buildTxState(
          metaData,
          mapSnap.data(),
          { entries: [] },
          { [uid]: playerSnap.data() },
          uid,
          nowMs
        );

        PTE.Engine.settlePlayerResourcesUpTo(txState, uid, nowMs);
        const out = PTE.Engine.installWallReinforcement(txState, uid, castleId, nowMs);
        if (!out.ok) {
          throw makeGameError(out.msg);
        }

        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(playerDocRef(uid), PTE.State.serializePlayerForFirestore(txState.lords[uid]));
        return out;
      });
      return res;
    } catch (err) {
      return { ok: false, code: err.gameCode || null, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [트랜잭션] 시즌 종료 정산 (금요일 23:00 자동 또는 방장 테스트)
   */
  async settleSeasonTransaction(forceByHost) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());
        if (!metaSnap.exists() || !mapSnap.exists()) {
          throw makeGameError('월드 데이터가 존재하지 않습니다.');
        }

        const metaData = metaSnap.data();
        if (metaData.status === 'offseason' && metaData.pendingSettlement) {
          return { ok: true, alreadySettled: true, record: metaData.pendingSettlement };
        }
        const effectiveEndMs = resolveCanonicalEndMs(metaData, nowMs);
        if (!forceByHost && (metaData.isPreseason || nowMs < effectiveEndMs)) {
          return { ok: false, skipped: true };
        }

        const mapData = mapSnap.data();
        const uids = collectPlayerUidsFromMap(mapData);
        const lordsMap = {};
        for (let i = 0; i < uids.length; i++) {
          const pSnap = await tx.get(playerDocRef(uids[i]));
          if (pSnap.exists()) lordsMap[uids[i]] = pSnap.data();
        }

        const txState = buildTxState(metaData, mapData, logsSnap.exists() ? logsSnap.data() : { entries: [] }, lordsMap, null, nowMs);
        uids.forEach((id) => {
          if (txState.lords[id]) PTE.Engine.settlePlayerResourcesUpTo(txState, id, nowMs);
        });

        const record = PTE.Engine.settleCurrentSeason(txState, nowMs);

        tx.set(metaSeasonRef(), serializeSeasonMeta(txState, nowMs));
        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(worldLogsRef(), stripUndefined({ entries: txState.chronicle.slice(0, 30), updatedAtMs: nowMs }));
        uids.forEach((id) => {
          if (txState.lords[id]) {
            tx.set(playerDocRef(id), PTE.State.serializePlayerForFirestore(txState.lords[id]));
          }
        });

        return { ok: true, record, msg: '제' + record.seasonNumber + '시즌 정산이 완료되었습니다!' };
      });
      return res;
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [트랜잭션] 다음 시즌 개막 (월요일 08:00 자동 또는 방장 테스트)
   */
  async launchNextSeasonTransaction(forceByHost) {
    const nowMs = Date.now();
    try {
      const res = await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());
        if (!metaSnap.exists() || !mapSnap.exists()) {
          throw makeGameError('월드 데이터가 존재하지 않습니다.');
        }

        const metaData = metaSnap.data();
        if (!forceByHost && (metaData.isPreseason || metaData.status !== 'offseason' || nowMs < metaData.nextStartMs)) {
          return { ok: false, skipped: true };
        }

        const mapData = mapSnap.data();
        const uids = collectPlayerUidsFromMap(mapData);
        const lordsMap = {};
        for (let i = 0; i < uids.length; i++) {
          const pSnap = await tx.get(playerDocRef(uids[i]));
          if (pSnap.exists()) lordsMap[uids[i]] = pSnap.data();
        }

        const txState = buildTxState(metaData, mapData, logsSnap.exists() ? logsSnap.data() : { entries: [] }, lordsMap, null, nowMs);
        const weekInfo = PTE.Config.getKstWeekInfo(nowMs);
        const out = PTE.Engine.launchNextSeasonAtWeek(txState, weekInfo.weekIndex, nowMs);

        tx.set(metaSeasonRef(), serializeSeasonMeta(txState, nowMs));
        tx.set(worldMapRef(), stripUndefined({ castles: txState.castles, updatedAtMs: nowMs }));
        tx.set(worldLogsRef(), stripUndefined({ entries: txState.chronicle.slice(0, 30), updatedAtMs: nowMs }));
        Object.keys(txState.lords).forEach((id) => {
          tx.set(playerDocRef(id), PTE.State.serializePlayerForFirestore(txState.lords[id]));
        });

        return { ok: true, seasonNumber: out.seasonNumber, msg: '제' + out.seasonNumber + '시즌이 개막했습니다!' };
      });
      return res;
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  // ========================
  // 방장(Host) 전용 관리 액션
  // ========================

  async syncMinClientVersion(clientVer) {
    const ver = String(clientVer || (PTE.Config && PTE.Config.CLIENT_VERSION) || '').trim();
    if (!ver) return { ok: false };
    try {
      await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        if (!metaSnap.exists()) return;
        const cur = metaSnap.data().minClientVersion || '';
        if (compareVersionStr(ver, cur) > 0) {
          tx.update(metaSeasonRef(), { minClientVersion: ver, updatedAtMs: Date.now() });
        }
      });
      return { ok: true };
    } catch (e) {
      return { ok: false };
    }
  },

  async hostToggleCheatPanel(uid, enabled) {
    const nowMs = Date.now();
    try {
      return await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        if (!metaSnap.exists()) throw makeGameError('시즌 정보를 찾을 수 없습니다.');
        const meta = metaSnap.data();
        if (meta.hostUid !== uid) throw makeGameError('방장만 변경할 수 있는 설정입니다.');
        tx.update(metaSeasonRef(), { cheatPanelEnabled: !!enabled, updatedAtMs: nowMs });
        return { ok: true, enabled: !!enabled, msg: '테스트용 치트 패널: ' + (enabled ? 'ON (방장 화면 표시)' : 'OFF (숨김)') };
      });
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  async hostToggleSeasonMode(uid, isPreseason) {
    const nowMs = Date.now();
    try {
      return await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        const logsSnap = await tx.get(worldLogsRef());
        if (!metaSnap.exists() || !mapSnap.exists()) throw makeGameError('월드 정보를 찾을 수 없습니다.');

        const meta = metaSnap.data();
        if (meta.hostUid !== uid) throw makeGameError('방장만 시즌 모드를 전환할 수 있습니다.');

        const weekInfo = PTE.Config.getKstWeekInfo(nowMs);
        const nextPre = !!isPreseason;
        const nextStatus = nextPre ? 'active' : weekInfo.phase;
        const nextStartMs = nextPre
          ? (meta.startMs || (weekInfo.phase === 'active' ? weekInfo.seasonStartMs : nowMs))
          : weekInfo.seasonStartMs;

        const updatedMeta = Object.assign({}, meta, {
          isPreseason: nextPre,
          status: nextStatus,
          weekIndex: weekInfo.weekIndex,
          startMs: nextStartMs,
          endMs: weekInfo.seasonEndMs,
          nextStartMs: weekInfo.nextStartMs,
          updatedAtMs: nowMs
        });

        const msgText = nextPre
          ? '🧪 방장이 [프리시즌(테스트 모드)]로 전환했습니다! 오프시즌 제한 없이 자유롭게 테스트할 수 있습니다.'
          : (nextStatus === 'offseason'
            ? '🏆 방장이 [정규 시즌 모드]로 전환했습니다! 현재 오프시즌 시간대이므로 월요일 08:00(KST) 자동 개막을 대기합니다.'
            : '🏆 방장이 [정규 시즌 모드]로 전환했습니다! KST 월 08:00 ~ 금 23:00 주간 시즌 및 토·일 주말 자동 정비 스케줄이 적용됩니다.');

        const entries = logsSnap.exists() && Array.isArray(logsSnap.data().entries)
          ? logsSnap.data().entries.slice(0, 29)
          : [];
        entries.unshift({
          id: 'evt_' + nowMs + '_mode',
          time: Math.max(0, Math.floor((nowMs - nextStartMs) / 1000)),
          createdAtMs: nowMs,
          type: 'system',
          text: msgText
        });

        tx.set(metaSeasonRef(), stripUndefined(updatedMeta));
        tx.set(worldLogsRef(), stripUndefined({ entries: entries.slice(0, 30), updatedAtMs: nowMs }));
        return { ok: true, isPreseason: nextPre, msg: msgText };
      });
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  async hostClearAllShields(uid) {
    const nowMs = Date.now();
    try {
      return await runTransaction(db, async (tx) => {
        const metaSnap = await tx.get(metaSeasonRef());
        const mapSnap = await tx.get(worldMapRef());
        if (!metaSnap.exists() || !mapSnap.exists()) throw makeGameError('월드 정보를 찾을 수 없습니다.');
        if (metaSnap.data().hostUid !== uid) throw makeGameError('방장만 사용할 수 있는 기능입니다.');

        const castles = PTE.State.normalizeCastlesMap(mapSnap.data().castles, 0);
        Object.keys(castles).forEach((cId) => {
          castles[cId].shieldExpiresAtSec = 0;
        });
        tx.set(worldMapRef(), stripUndefined({ castles: castles, updatedAtMs: nowMs }));
        return { ok: true, msg: '[방장 테스트] 대륙 모든 성의 점령 보호막을 즉시 해제했습니다.' };
      });
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  /**
   * [Firestore Batch] 방장 전용: 시즌 수동 초기화 (2가지 모드)
   * - mode === 'advance': [🏆 현재 시즌 마감 → 다음 시즌(+1) 즉시 개막]
   *   (현재 랭킹 1위를 명예의 전당 및 직전 시즌 '제국의 황제'로 기록, seasonNumber + 1, 즉시 개막)
   * - mode === 'clean': [🔄 기록 없이 현재 시즌 처음부터 깔끔 초기화]
   *   (기존 명예의 전당 유지 · 새 기록 없이 현재 시즌 번호 또는 시즌 1로 게임 상태만 깔끔 리셋)
   * - Firestore writeBatch로 meta/season, world/map, world/logs 및 등록된 모든 players/{uid} 문서를 원자적 일괄 초기화
   */
  async hostManualSeasonReset(uid, mode, options) {
    const nowMs = Date.now();
    try {
      const [metaSnap, mapSnap, logsSnap, playersSnap] = await Promise.all([
        getDoc(metaSeasonRef()),
        getDoc(worldMapRef()),
        getDoc(worldLogsRef()),
        getDocs(playersColRef())
      ]);

      if (!metaSnap.exists() || !mapSnap.exists()) {
        throw makeGameError('월드 정보를 찾을 수 없습니다.');
      }

      const metaData = metaSnap.data();
      if (metaData.hostUid !== uid) {
        throw makeGameError('방장만 시즌 초기화를 실행할 수 있습니다.');
      }

      const mapData = mapSnap.data();
      const lordsMap = {};
      playersSnap.forEach((d) => {
        lordsMap[d.id] = d.data();
      });

      const txState = buildTxState(
        metaData,
        mapData,
        logsSnap.exists() ? logsSnap.data() : { entries: [] },
        lordsMap,
        uid,
        nowMs
      );

      const resetPack = mode === 'advance'
        ? PTE.Engine.buildHostAdvanceNextSeason(txState, nowMs)
        : PTE.Engine.buildHostCleanResetCurrentSeason(txState, nowMs, options || {});

      const batch = writeBatch(db);
      batch.set(metaSeasonRef(), stripUndefined(resetPack.meta));
      batch.set(worldMapRef(), stripUndefined({ castles: resetPack.castles, updatedAtMs: nowMs }));
      batch.set(worldLogsRef(), stripUndefined({ entries: resetPack.logs, updatedAtMs: nowMs }));
      Object.keys(resetPack.lords).forEach((pUid) => {
        batch.set(playerDocRef(pUid), PTE.State.serializePlayerForFirestore(resetPack.lords[pUid]));
      });
      await batch.commit();

      return {
        ok: true,
        mode: mode,
        seasonNumber: resetPack.seasonNumber,
        seasonResetToken: resetPack.meta.seasonResetToken,
        msg: resetPack.msg
      };
    } catch (err) {
      return { ok: false, msg: translateFirebaseError(err) };
    }
  },

  async hostResetToSeasonOne(uid) {
    return this.hostManualSeasonReset(uid, 'clean', {
      resetToSeasonOne: true,
      switchToRegularMode: true
    });
  }
};

PTE.Firebase = FirebaseMP;
window.dispatchEvent(new CustomEvent('pte-firebase-ready'));
