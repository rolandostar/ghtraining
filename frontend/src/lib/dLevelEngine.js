/**
 * Pure-JS D-Level skill model for GHTraining (100% browser-side).
 * Ported from Staycation44's d-level-tracker (GPL-3.0) and fretwork (MIT).
 */

const AT = 98;
const MISS_CUT = 0.25;
const SPREAD = 1.0;
const SLOPE = 1.0 / Math.log(1.0 / (1.0 - MISS_CUT));
const SCALE = (SPREAD * Math.sqrt(3.0)) / Math.PI;
const ANCHOR = Math.log2(100 - AT);
const NOTES_DEFAULT = 1000.0;
const _LO = Math.log(0.5);
const _HI = Math.log(500.0);
const FADE = [0.5, 0.7];
const FC_MAX_RATIO = 2.5;
const FC_FLOOR = ANCHOR - SLOPE * Math.log(FC_MAX_RATIO);
const MIN_COUNTED = 40;
const TAIL_MAX = 1.25;
const TAIL_MIN_PCT = 95;
const _TOL = 1e-9;

export const LEVELS = ['Easy', 'Medium', 'Hard', 'Expert'];
export const LEVEL_RANK = { Easy: 0, Medium: 1, Hard: 2, Expert: 3 };
export const STEP_UP = { Easy: 3.43, Medium: 5.43, Hard: 8.16 };
const READY_AT = 95;
const MARGIN = 0.5;
const BASE_D = 7.101;
const LN_INC = 0.1792;

const GENERIC_PARENS_RE =
  /^(live|cover|co[\s-]*op|original|master|album version|radio edit|career version|vault version|unplugged.*|.*remix.*|20\d\d|19\d\d)$/i;

function stripLoc(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/^\\+[A-Za-z]/, '')
    .trim();
}

function normConj(s) {
  return s
    .toLowerCase()
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\b'n'\b|\bn'\b|\b'n\b/g, ' and ');
}

export function alnum(s) {
  return normConj(stripLoc(s)).replace(/[^a-z0-9]+/g, '');
}

function isCoopTitle(s) {
  return /\(\s*co[\s-]*op\s*\)/i.test(stripLoc(s));
}

export function normArtist(s) {
  const raw = stripLoc(s)
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^\s*the\s+/i, '');
  return alnum(raw);
}

export function normTitle(s) {
  const raw = stripLoc(s).toLowerCase();
  const coop = isCoopTitle(s) ? 'coop' : '';
  const stripped = raw.replace(/\s*[(\[][^)\]]*[)\]]/g, '').trim();
  const base = alnum(stripped) || alnum(raw);
  return coop ? `${base}_${coop}` : base;
}

export function titleCandidateKeys(s) {
  const raw = stripLoc(s);
  if (!raw) return [];
  const keys = [];
  const add = (k) => {
    if (k && k.length >= 2 && !keys.includes(k)) keys.push(k);
  };
  add(alnum(raw));
  add(normTitle(raw));
  const noParens = raw.replace(/\s*[(\[][^)\]]*[)\]]/g, '').trim();
  add(alnum(noParens));
  for (const part of raw.split(/\s*\/\s*|\s+-\s+/)) {
    const pClean = part.replace(/\s*[(\[][^)\]]*[)\]]/g, '').trim();
    if (alnum(pClean).length >= 4) add(alnum(pClean));
    if (alnum(part).length >= 4) add(alnum(part));
  }
  const parenRe = /\(([^)]+)\)/g;
  let m;
  while ((m = parenRe.exec(raw)) !== null) {
    const inner = m[1].trim();
    if (!GENERIC_PARENS_RE.test(inner) && alnum(inner).length >= 5) {
      add(alnum(inner));
    }
  }
  return keys;
}

export function calcTier(d) {
  if (d == null || d < BASE_D) return 0;
  return Math.floor(Math.log(d / BASE_D) / LN_INC) + 1;
}

export function levelAbove(level) {
  const idx = LEVELS.indexOf(level);
  return idx >= 0 && idx + 1 < LEVELS.length ? LEVELS[idx + 1] : null;
}

function oneNote(n) {
  const v = Number.isFinite(n) && n > 0 ? n : NOTES_DEFAULT;
  return Math.log2(100.0 / v);
}

function computeBounds(pctArr, fcArr, notesArr, exactArr = null) {
  const n = pctArr.length;
  const low = new Float64Array(n);
  const high = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pct = pctArr[i];
    const fc = fcArr[i];
    const one = oneNote(notesArr[i]);
    const ex = exactArr ? exactArr[i] : NaN;
    const hasExact = Number.isFinite(ex);
    const missed = 100.0 - ex;
    const perfect = fc || pct >= 100 || (hasExact && missed <= 1e-9);
    const point = hasExact && !perfect;
    if (point) {
      const at = Math.max(Math.log2(Math.max(missed, 1e-12)), FC_FLOOR);
      low[i] = at;
      high[i] = at;
    } else if (perfect) {
      low[i] = -Infinity;
      high[i] = Math.max(Math.min(one, 0.0), FC_FLOOR);
    } else {
      const below = pct >= 99 ? (one < 0 ? one : -Infinity) : Math.log2(Math.max(99.0 - pct, 1e-12));
      const top = Math.log2(Math.max(100.0 - pct, 1.0));
      low[i] = below;
      high[i] = top;
    }
  }
  return [low, high];
}

function cdf(x) {
  if (x > 40) return 1.0;
  if (x < -40) return 0.0;
  return 1.0 / (1.0 + Math.exp(-x));
}

function computeWeights(lnD, x) {
  const lo = x + Math.log(FADE[0]);
  const hi = x + Math.log(FADE[1]);
  const span = hi - lo;
  const w = new Float64Array(lnD.length);
  for (let i = 0; i < lnD.length; i++) {
    const t = (lnD[i] - lo) / span;
    w[i] = t <= 0 ? 0.0 : t >= 1 ? 1.0 : t;
  }
  return w;
}

function computeScores(lnD, low, high, x) {
  const n = lnD.length;
  const out = new Float64Array(n);
  const k = SLOPE / SCALE;
  for (let i = 0; i < n; i++) {
    const mu = ANCHOR + SLOPE * (lnD[i] - x);
    const a = (low[i] - mu) / SCALE;
    const c = (high[i] - mu) / SCALE;
    const fa = cdf(a);
    const fc = cdf(c);
    if (Number.isFinite(low[i]) && low[i] === high[i]) {
      out[i] = k * (1.0 - 2.0 * fa);
    } else {
      const p = Math.max(fc - fa, 1e-300);
      out[i] = k * ((fc * (1.0 - fc) - fa * (1.0 - fa)) / p);
    }
  }
  return out;
}

function weightedSum(w, arr) {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * arr[i];
  return s;
}

function anyPositive(w) {
  for (let i = 0; i < w.length; i++) if (w[i] > 0) return true;
  return false;
}

function bisect(lnD, low, high, w, loX = _LO, hiX = _HI) {
  if (
    !anyPositive(w) ||
    weightedSum(w, computeScores(lnD, low, high, hiX)) > 0 ||
    weightedSum(w, computeScores(lnD, low, high, loX)) < 0
  ) {
    return NaN;
  }
  let lo = loX;
  let hi = hiX;
  while (hi - lo > _TOL) {
    const mid = (lo + hi) / 2.0;
    if (weightedSum(w, computeScores(lnD, low, high, mid)) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2.0;
}

function computeCap(lnD) {
  const need = Math.min(MIN_COUNTED, 0.5 * lnD.length);
  let lo = _LO;
  let hi = _HI;
  while (hi - lo > _TOL) {
    const mid = (lo + hi) / 2.0;
    const w = computeWeights(lnD, mid);
    let s = 0;
    for (let i = 0; i < w.length; i++) s += w[i];
    if (s >= need) lo = mid;
    else hi = mid;
  }
  return lo;
}

function bisectCapped(lnD, low, high, w, cap) {
  if (!anyPositive(w)) return NaN;
  if (weightedSum(w, computeScores(lnD, low, high, cap)) > 0) return cap;
  return bisect(lnD, low, high, w, _LO, cap);
}

function refit(lnD, low, high, x, cap) {
  const t = bisectCapped(lnD, low, high, computeWeights(lnD, x), cap);
  return Number.isNaN(t) ? _LO : t;
}

function solveChecked(lnD, low, high) {
  if (!lnD.length) return [NaN, new Float64Array(0), false];
  const cap = computeCap(lnD);
  if (refit(lnD, low, high, cap, cap) >= cap - 1e-12) {
    return [cap, computeWeights(lnD, cap), true];
  }
  let lo = _LO;
  let hi = cap;
  while (hi - lo > _TOL) {
    const mid = (lo + hi) / 2.0;
    if (refit(lnD, low, high, mid, cap) > mid) lo = mid;
    else hi = mid;
  }
  const x = (lo + hi) / 2.0;
  return [x, computeWeights(lnD, x), false];
}

function tailTop(lnD, high, cap) {
  const limit = Math.log2(100 - TAIL_MIN_PCT) + 1e-12;
  let top = -Infinity;
  let any = false;
  for (let i = 0; i < lnD.length; i++) {
    if (high[i] <= limit) {
      any = true;
      if (lnD[i] > top) top = lnD[i];
    }
  }
  const raw = any ? top : cap;
  return Math.min(raw, cap + Math.log(TAIL_MAX));
}

function applyTail(lnD, low, high, cap, fcLow, fcHigh) {
  const w = computeWeights(lnD, cap);
  const push = weightedSum(w, computeScores(lnD, low, high, cap));
  const full = weightedSum(w, computeScores(lnD, fcLow, fcHigh, cap));
  const share = full > 0 ? Math.min(Math.max(push / full, 0.0), 1.0) : 0.0;
  return cap + Math.max(tailTop(lnD, high, cap) - cap, 0.0) * share;
}

function curvature(lnD, low, high, x, w) {
  const h = 1e-4;
  return (
    (weightedSum(w, computeScores(lnD, low, high, x - h)) -
      weightedSum(w, computeScores(lnD, low, high, x + h))) /
    (2.0 * h)
  );
}

export function fitPlays(plays) {
  const out = { value: null, floor: false, bound: false, se: null, n: plays.length };
  if (!plays.length) return out;
  const n = plays.length;
  const lnD = new Float64Array(n);
  const notesArr = new Float64Array(n);
  const pctArr = new Float64Array(n);
  const fcArr = new Array(n);
  const exactArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = plays[i];
    lnD[i] = Math.log(Number(p.D));
    notesArr[i] = Number(p.notes || NOTES_DEFAULT);
    pctArr[i] = Number(p.pct);
    fcArr[i] = Boolean(p.fc);
    exactArr[i] = p.exact == null ? NaN : Number(p.exact);
  }
  const [low, high] = computeBounds(pctArr, fcArr, notesArr, exactArr);
  let allPerfect = true;
  let maxLnD = -Infinity;
  for (let i = 0; i < n; i++) {
    if (low[i] !== -Infinity) allPerfect = false;
    else if (lnD[i] > maxLnD) maxLnD = lnD[i];
  }
  if (allPerfect) {
    out.value = Number(Math.exp(maxLnD).toFixed(2));
    out.floor = true;
    return out;
  }
  let [x, w, pinned] = solveChecked(lnD, low, high);
  out.bound = Boolean(pinned);
  if (!Number.isNaN(x)) {
    const info = curvature(lnD, low, high, x, w);
    if (pinned) {
      const onesPct = new Float64Array(n).fill(100.0);
      const onesFc = new Array(n).fill(true);
      const [fcLow, fcHigh] = computeBounds(onesPct, onesFc, notesArr);
      x = applyTail(lnD, low, high, x, fcLow, fcHigh);
    }
    out.value = Number(Math.exp(x).toFixed(2));
    out.se = info > 0 ? Number((1.0 / Math.sqrt(info)).toFixed(4)) : null;
  }
  return out;
}

export function expectedResult(d, level, notes = null) {
  if (level == null || d == null || level <= 0 || d <= 0) return null;
  const y = ANCHOR + SLOPE * Math.log(Number(d) / Number(level));
  const one = oneNote(notes != null ? Number(notes) : NaN);
  if (y <= one) return { pct: 100, fc: true, text: 'FC' };
  const pct = Math.max(Math.floor(100.0 - Math.pow(2.0, y)), 0);
  return { pct, fc: false, text: `${pct}%` };
}

function gainsToTarget(plays, targetsPct, targetsFc, valid) {
  const n = plays.length;
  const out = new Float64Array(n).fill(NaN);
  if (!n) return out;
  const lnD = new Float64Array(n);
  const notesArr = new Float64Array(n);
  const pctArr = new Float64Array(n);
  const fcArr = new Array(n);
  for (let i = 0; i < n; i++) {
    lnD[i] = Math.log(Number(plays[i].D));
    notesArr[i] = Number(plays[i].notes || NOTES_DEFAULT);
    pctArr[i] = Number(plays[i].pct);
    fcArr[i] = Boolean(plays[i].fc);
  }
  const [low, high] = computeBounds(pctArr, fcArr, notesArr);
  if (Array.from(low).every((v) => v === -Infinity)) return out;
  const [x, w, pinned] = solveChecked(lnD, low, high);
  if (Number.isNaN(x)) return out;
  const [low2, high2] = computeBounds(targetsPct, targetsFc, notesArr);

  if (pinned) {
    const onesPct = new Float64Array(n).fill(100.0);
    const onesFc = new Array(n).fill(true);
    const [fcLow, fcHigh] = computeBounds(onesPct, onesFc, notesArr);
    const wc = computeWeights(lnD, x);
    const sc1 = computeScores(lnD, low, high, x);
    const sc2 = computeScores(lnD, low2, high2, x);
    const scFc = computeScores(lnD, fcLow, fcHigh, x);
    let mineSum = 0;
    let full = 0;
    for (let i = 0; i < n; i++) {
      mineSum += wc[i] * sc1[i];
      full += wc[i] * scFc[i];
    }
    const span = Math.max(tailTop(lnD, high, x) - x, 0.0);
    for (let i = 0; i < n; i++) {
      if (!valid[i]) continue;
      if (full <= 0 || span === 0) {
        out[i] = 0.0;
        continue;
      }
      const moved = wc[i] * (sc2[i] - sc1[i]);
      const share = Math.min(Math.max(mineSum / full, 0.0), 1.0);
      const share2 = Math.min(Math.max((mineSum + moved) / full, 0.0), 1.0);
      out[i] = Math.exp(x + span * share) * Math.expm1(span * (share2 - share));
    }
    return out;
  }

  const curv = curvature(lnD, low, high, x, w);
  if (curv <= 0) return out;
  const sc1 = computeScores(lnD, low, high, x);
  const sc2 = computeScores(lnD, low2, high2, x);
  for (let i = 0; i < n; i++) {
    if (!valid[i]) continue;
    const diff = (w[i] * (sc2[i] - sc1[i])) / curv;
    out[i] = Math.exp(x) * Math.expm1(diff);
  }
  return out;
}

export function getSongChartMetrics(song, difficulty) {
  if (!song) return null;
  const emhx = song.emhx || {};
  if (emhx[difficulty]) return emhx[difficulty];
  if (difficulty === 'Expert' && song.difficulty) {
    return {
      D: Number(song.difficulty),
      notes: NOTES_DEFAULT,
      duration: 230,
      tier: Number(song.tier || 0)
    };
  }
  return null;
}

export function buildSongIndex(songs) {
  const idx = new Map();
  const ordered = [...songs].sort(
    (a, b) => (isCoopTitle(a.title || '') ? 0 : 1) - (isCoopTitle(b.title || '') ? 0 : 1)
  );
  for (const s of ordered) {
    if (!s.title) continue;
    idx.set(s.title.toLowerCase(), s);
    for (const k of titleCandidateKeys(s.title)) idx.set(k, s);
  }
  return idx;
}

export function resolveSong(
  songs,
  title,
  { artist = '', difficulty = '', totalNotes = 0, songKey = '', enabledPacks = null, queuedTitle = '' } = {}
) {
  const cleanTitle = stripLoc(title);
  if (!cleanTitle && !songKey) return null;

  const sameTitle = songs.filter((s) => (s.title || '').toLowerCase() === cleanTitle.toLowerCase());
  if (sameTitle.length === 1) return sameTitle[0];

  const normRaw = alnum(cleanTitle);
  const normArt = normArtist(artist);
  const queryKeys = new Set(titleCandidateKeys(cleanTitle));
  if (songKey) {
    const skNorm = alnum(songKey);
    if (skNorm.length >= 3) queryKeys.add(skNorm);
  }
  const queryCoop = isCoopTitle(cleanTitle);
  const allowedPacks = new Set(enabledPacks || []);
  const qQueuedNorm = queuedTitle ? normTitle(queuedTitle) : '';

  const candidates = [];
  const seen = new Set();
  for (const s of songs) {
    const sKeys = titleCandidateKeys(s.title || '');
    if (sKeys.some((k) => queryKeys.has(k))) {
      candidates.push(s);
      seen.add(s);
    }
  }
  if (normArt) {
    const qStem = normTitle(cleanTitle);
    for (const s of songs) {
      if (seen.has(s)) continue;
      const sArt = normArtist(s.artist || '');
      if (!sArt || (sArt !== normArt && !sArt.includes(normArt) && !normArt.includes(sArt))) continue;
      const sStem = normTitle(s.title || '');
      if (qStem && sStem && Math.min(qStem.length, sStem.length) >= 4 && (qStem.includes(sStem) || sStem.includes(qStem))) {
        candidates.push(s);
        seen.add(s);
        continue;
      }
      if (totalNotes >= 50 && difficulty) {
        const m = getSongChartMetrics(s, difficulty);
        if (m && Number(m.notes || 0) === Number(totalNotes)) {
          candidates.push(s);
          seen.add(s);
        }
      }
    }
  }
  if (!candidates.length) return null;

  const scoreCandidate = (s) => {
    let sc = 0;
    const sTitle = s.title || '';
    const sCoop = isCoopTitle(sTitle);
    if (sCoop === queryCoop) sc += 200;
    else if (sCoop && !queryCoop) sc -= 600;

    if (alnum(sTitle) === normRaw) sc += 500;
    else if (normTitle(sTitle) === normTitle(cleanTitle)) sc += 380;

    if (normArt && normArt !== 'unknown') {
      const sArt = normArtist(s.artist || '');
      if (sArt === normArt) sc += 650;
      else if (sArt && (normArt.includes(sArt) || sArt.includes(normArt))) sc += 420;
      else if (sArt) sc -= 250;
    }

    if (totalNotes > 0 && difficulty) {
      const m = getSongChartMetrics(s, difficulty);
      if (m && m.notes) {
        const diffNotes = Math.abs(Number(m.notes) - Number(totalNotes));
        if (diffNotes === 0) sc += 1000;
        else if (diffNotes <= 2) sc += 450;
      }
    }
    if (qQueuedNorm && normTitle(sTitle) === qQueuedNorm) sc += 140;
    if (allowedPacks.size && allowedPacks.has(s.pack || 'ghwt')) sc += 60;
    return sc;
  };

  candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
  return scoreCandidate(candidates[0]) > 0 ? candidates[0] : null;
}

function historyToBestPlays(history, songIndex, songs) {
  const best = new Map();
  for (const h of history) {
    if (h.outcome === 'Failed') continue;
    const acc = Number(h.accuracy || 0);
    if (acc <= 0) continue;
    const title = h.title || '';
    const lvl = h.difficulty_played || 'Hard';
    let song = songIndex.get(title.toLowerCase()) || songIndex.get(normTitle(title));
    if (!song && songs) {
      song = resolveSong(songs, title, {
        artist: h.artist || '',
        difficulty: lvl,
        totalNotes: Number(h.total_notes || 0)
      });
    }
    const metrics = getSongChartMetrics(song, lvl);
    if (!metrics || !metrics.D || metrics.D <= 0) continue;
    const pct = Math.round(acc);
    const exactAcc = h.exact_accuracy != null ? Number(h.exact_accuracy) : null;
    const fc = h.outcome === 'FC (100%)';
    const canonT = song ? song.title : title;
    const key = `${normTitle(canonT)}::${lvl}`;
    const prev = best.get(key);
    const prevCmp = prev ? (prev.exact != null ? prev.exact : prev.pct) : -1;
    const curCmp = exactAcc != null ? exactAcc : pct;
    if (!prev || (fc && !prev.fc) || (fc === prev.fc && curCmp > prevCmp)) {
      best.set(key, {
        title: canonT,
        artist: song ? song.artist : h.artist || '',
        pack: song ? song.pack || 'ghwt' : 'ghwt',
        level: lvl,
        D: Number(metrics.D),
        notes: Number(metrics.notes || NOTES_DEFAULT),
        tier: Number(metrics.tier ?? (song ? song.tier : 0) ?? 0),
        pct,
        exact: exactAcc,
        fc,
        logged_at: h.logged_at || ''
      });
    }
  }
  return Array.from(best.values());
}

export function computeDLevelSummary(state, songs) {
  const songIndex = buildSongIndex(songs);
  const history = state.history || [];
  let targetDiff = state.target_difficulty || 'Hard';
  const enabledPacks = new Set(state.enabled_packs || ['ghwt', 'ghm', 'ghwor']);

  const plays = historyToBestPlays(history, songIndex, songs);
  const playedKeys = new Set(plays.map((p) => `${normTitle(p.title)}::${p.level}`));
  const fitted = fitPlays(plays);
  const dVal = fitted.value;
  const se = fitted.se;

  const basisEst = dVal != null && se != null ? dVal * Math.exp(-MARGIN * se) : dVal;
  let mathDiff = 'Easy';
  if (basisEst != null) {
    if (basisEst >= STEP_UP.Hard) mathDiff = 'Expert';
    else if (basisEst >= STEP_UP.Medium) mathDiff = 'Hard';
    else if (basisEst >= STEP_UP.Easy) mathDiff = 'Medium';
  }
  const recentDiffs = history
    .slice(-5)
    .map((h) => h.difficulty_played)
    .filter((d) => d in LEVEL_RANK);
  const playedDiff = recentDiffs.length
    ? recentDiffs.reduce((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a))
    : targetDiff;
  if ((LEVEL_RANK[mathDiff] || 0) >= (LEVEL_RANK[playedDiff] || 0)) {
    targetDiff = mathDiff;
  } else {
    targetDiff =
      playedDiff === 'Expert' && (basisEst == null || basisEst < STEP_UP.Hard) ? 'Hard' : playedDiff;
  }

  // Trend
  const trend = [];
  const runningBest = new Map();
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (h.outcome === 'Failed' || !h.accuracy || Number(h.accuracy) <= 0) continue;
    const title = h.title || '';
    const lvl = h.difficulty_played || 'Hard';
    const song =
      songIndex.get(title.toLowerCase()) ||
      songIndex.get(normTitle(title)) ||
      resolveSong(songs, title, {
        artist: h.artist || '',
        difficulty: lvl,
        totalNotes: Number(h.total_notes || 0)
      });
    const metrics = getSongChartMetrics(song, lvl);
    if (!metrics || !metrics.D || metrics.D <= 0) continue;
    const pct = Math.round(Number(h.accuracy));
    const fc = h.outcome === 'FC (100%)';
    const canonT = song ? song.title : title;
    const key = `${normTitle(canonT)}::${lvl}`;
    const prev = runningBest.get(key);
    if (!prev || (fc && !prev.fc) || (fc === prev.fc && pct > prev.pct)) {
      runningBest.set(key, {
        D: Number(metrics.D),
        notes: Number(metrics.notes || NOTES_DEFAULT),
        pct,
        fc
      });
    }
    if (runningBest.size >= 3) {
      const fStep = fitPlays(Array.from(runningBest.values()));
      if (fStep.value != null) {
        trend.push({
          run: i + 1,
          title,
          level: lvl,
          logged_at: h.logged_at || '',
          value: fStep.value,
          n: runningBest.size
        });
      }
    }
  }

  const deltaLast =
    trend.length >= 2 ? Number((trend[trend.length - 1].value - trend[trend.length - 2].value).toFixed(2)) : null;

  // Step-Up
  let stepUpInfo = null;
  if (targetDiff in STEP_UP) {
    const nxt = levelAbove(targetDiff);
    const threshold = STEP_UP[targetDiff];
    let basis = null;
    if (dVal != null && se != null) basis = Number((dVal * Math.exp(-MARGIN * se)).toFixed(2));
    else if (dVal != null && fitted.floor) basis = dVal;
    const ready = Boolean(basis != null && basis >= threshold);
    const progressPct = basis != null ? Number(Math.min(100, Math.max(0, (basis / threshold) * 100)).toFixed(1)) : 0;

    let covers = 0;
    const stepCandidates = [];
    if (dVal != null && nxt) {
      const targetD = dVal * Math.exp((Math.log2(100 - READY_AT) - ANCHOR) / SLOPE);
      for (const s of songs) {
        if (!enabledPacks.has(s.pack || 'ghwt')) continue;
        const m = getSongChartMetrics(s, nxt);
        if (!m || !m.D) continue;
        const exp = expectedResult(m.D, dVal, m.notes);
        if (!exp) continue;
        if (exp.fc || exp.pct >= READY_AT) covers++;
        if (playedKeys.has(`${normTitle(s.title)}::${nxt}`)) continue;
        stepCandidates.push({
          title: s.title,
          artist: s.artist,
          pack: s.pack || 'ghwt',
          level: nxt,
          D: m.D,
          notes: m.notes || 0,
          tier: s.tier || 0,
          skills: s.skills || [],
          expected_pct: exp.pct,
          expected_text: exp.text,
          _dist: Math.abs(Math.log(m.D / targetD))
        });
      }
      stepCandidates.sort((a, b) => a._dist - b._dist);
    }
    const stepTop = stepCandidates.slice(0, 12).map(({ _dist, ...r }) => r);
    if (dVal != null && plays.length) {
      for (const r of stepTop) {
        const useFc = (r.expected_pct || 0) >= 97;
        const tgtPct = useFc ? 100.0 : 98.0;
        const sim = fitPlays([...plays, { D: r.D, pct: tgtPct, fc: useFc, notes: r.notes || 0 }]);
        if (sim.value != null) {
          r.upside_adds = Number(Math.max(0, sim.value - dVal).toFixed(2));
          r.upside_label = useFc ? 'FC' : '98%';
        }
      }
    }
    stepUpInfo = {
      current_level: targetDiff,
      next_level: nxt,
      threshold,
      basis,
      ready,
      progress_pct: progressPct,
      covers,
      picks: stepTop
    };
  }

  // Below Expected
  const belowExpected = [];
  const minRank = LEVEL_RANK[targetDiff] || 0;
  if (dVal != null && plays.length) {
    const expList = plays.map((p) => expectedResult(p.D, dVal, p.notes));
    const targetsPct = new Float64Array(plays.length);
    const targetsFc = new Array(plays.length);
    const valid = new Array(plays.length);
    for (let i = 0; i < plays.length; i++) {
      const e = expList[i];
      targetsPct[i] = e ? e.pct : NaN;
      targetsFc[i] = Boolean(e && e.fc);
      valid[i] =
        Boolean(e) &&
        !plays[i].fc &&
        (e.pct > plays[i].pct || (e.fc && plays[i].pct < 100));
    }
    const gains = gainsToTarget(plays, targetsPct, targetsFc, valid);
    for (let i = 0; i < plays.length; i++) {
      if (!valid[i] || !expList[i]) continue;
      if ((LEVEL_RANK[plays[i].level] || 0) < minRank) continue;
      const e = expList[i];
      belowExpected.push({
        title: plays[i].title,
        artist: plays[i].artist,
        pack: plays[i].pack,
        level: plays[i].level,
        D: plays[i].D,
        actual_pct: plays[i].pct,
        expected_pct: e.pct,
        expected_text: e.text,
        gap: Math.round(e.pct - plays[i].pct),
        adds: Number.isFinite(gains[i]) ? Number(gains[i].toFixed(2)) : 0.0
      });
    }
    belowExpected.sort((a, b) => b.adds - a.adds || b.gap - a.gap);
  }

  // Next Up & Stretch
  let nextUp = [];
  let stretch = [];
  if (dVal != null) {
    const sweetTargetD = dVal * Math.exp((Math.log2(100 - 94.5) - ANCHOR) / SLOPE);
    const stretchTargetD = dVal * Math.exp((Math.log2(100 - 90.8) - ANCHOR) / SLOPE);
    for (const s of songs) {
      if (!enabledPacks.has(s.pack || 'ghwt')) continue;
      if (playedKeys.has(`${normTitle(s.title)}::${targetDiff}`)) continue;
      const m = getSongChartMetrics(s, targetDiff);
      if (!m || !m.D) continue;
      const exp = expectedResult(m.D, dVal, m.notes);
      if (!exp) continue;
      const baseRow = {
        title: s.title,
        artist: s.artist,
        pack: s.pack || 'ghwt',
        level: targetDiff,
        D: m.D,
        notes: m.notes || 0,
        tier: s.tier || 0,
        skills: s.skills || [],
        expected_pct: exp.pct,
        expected_text: exp.text
      };
      nextUp.push({ ...baseRow, _dist: Math.abs(Math.log(m.D / sweetTargetD)) });
      if (exp.pct >= 87 && exp.pct <= 92 && !exp.fc) {
        stretch.push({ ...baseRow, _dist: Math.abs(Math.log(m.D / stretchTargetD)) });
      }
    }
    nextUp.sort((a, b) => a._dist - b._dist);
    nextUp = nextUp.slice(0, 12).map(({ _dist, ...r }) => r);
    stretch.sort((a, b) => a._dist - b._dist);
    stretch = stretch.slice(0, 10).map(({ _dist, ...r }) => r);

    if (plays.length) {
      for (const r of nextUp) {
        const useFc = (r.expected_pct || 0) >= 97;
        const tgtPct = useFc ? 100.0 : 98.0;
        const sim = fitPlays([...plays, { D: r.D, pct: tgtPct, fc: useFc, notes: r.notes || 0 }]);
        if (sim.value != null) {
          r.upside_adds = Number(Math.max(0, sim.value - dVal).toFixed(2));
          r.upside_label = useFc ? 'FC' : '98%';
        }
      }
      for (const r of stretch) {
        const tgtPct = Math.min(98.0, (r.expected_pct || 90) + 4);
        const sim = fitPlays([...plays, { D: r.D, pct: tgtPct, fc: false, notes: r.notes || 0 }]);
        if (sim.value != null) {
          r.upside_adds = Number(Math.max(0, sim.value - dVal).toFixed(2));
          r.upside_label = `${Math.round(tgtPct)}%`;
        }
      }
    }
  }

  let upNextExpected = null;
  if (dVal != null && state.playlist?.length) {
    const cur = state.playlist[0];
    const curLvl = cur.recommended_level || targetDiff;
    const sObj =
      songIndex.get((cur.title || '').toLowerCase()) || songIndex.get(normTitle(cur.title || ''));
    const m = getSongChartMetrics(sObj, curLvl);
    if (m && m.D) {
      const exp = expectedResult(m.D, dVal, m.notes);
      if (exp) {
        const useFc = exp.fc || exp.pct >= 97;
        const beatPct = useFc ? 100.0 : Math.min(99.0, Math.max(98.0, exp.pct + 3));
        const missPct = Math.max(70.0, exp.pct - 4);
        let beatDelta = null;
        let missDelta = null;
        if (plays.length) {
          const simBeat = fitPlays([...plays, { D: m.D, pct: beatPct, fc: useFc, notes: m.notes || 0 }]);
          const simMiss = fitPlays([...plays, { D: m.D, pct: missPct, fc: false, notes: m.notes || 0 }]);
          if (simBeat.value != null) beatDelta = Number((simBeat.value - dVal).toFixed(2));
          if (simMiss.value != null) missDelta = Number((simMiss.value - dVal).toFixed(2));
        }
        upNextExpected = {
          level: curLvl,
          chart_D: m.D,
          notes: m.notes || 0,
          beat_label: useFc ? 'FC' : `${Math.round(beatPct)}%`,
          beat_delta: beatDelta,
          miss_label: `${Math.round(missPct)}%`,
          miss_delta: missDelta,
          ...exp
        };
      }
    }
  }

  return {
    value: dVal,
    se,
    floor: fitted.floor,
    bound: fitted.bound,
    n: fitted.n,
    delta_last: deltaLast,
    calc_tier: dVal != null ? calcTier(dVal) : null,
    trend,
    step_up: stepUpInfo,
    below_expected: belowExpected.slice(0, 12),
    next_up: nextUp.slice(0, 12),
    stretch: stretch.slice(0, 10),
    up_next_expected: upNextExpected,
    derived_target_difficulty: targetDiff
  };
}
