/**
 * Local-First GHWT:DE Training Coach Engine (100% browser-side).
 * - Works out-of-the-box with ZERO API key (deterministic D-Level + skill progression).
 * - Unlocks optional BYOK AI coaching (gemini-decision-1 + gemini-2.5-flash) when user pastes a free AI Studio key.
 */
import {
  alnum,
  normArtist,
  normTitle,
  computeDLevelSummary,
  expectedResult,
  getSongChartMetrics,
  resolveSong
} from './dLevelEngine.js';

export const DEFAULT_SKILLS = {
  'Alt-Strumming': 3.0,
  'Rhythm & Syncopation': 3.0,
  'Orange Fret Shifting': 3.0,
  'HOPOs & Anchoring': 3.0,
  'Chord Transitions': 3.0,
  'Soloing & Finger Speed': 2.5,
  'Stamina & Endurance': 3.0,
  'Star Power & Pathing': 3.0
};

export const ALL_PACKS = [
  { id: 'ghwt', name: 'World Tour' },
  { id: 'ghm', name: 'Metallica' },
  { id: 'ghwor', name: 'Warriors of Rock' },
  { id: 'gh1', name: 'GH1' },
  { id: 'gh2', name: 'GH2' },
  { id: 'gh80s', name: 'Rocks the 80s' },
  { id: 'gh3', name: 'GH3' },
  { id: 'gha', name: 'Aerosmith' },
  { id: 'ghsh', name: 'Smash Hits' },
  { id: 'gh5', name: 'GH5' },
  { id: 'ghvh', name: 'Van Halen' },
  { id: 'bh', name: 'Band Hero' },
  { id: 'custom', name: 'Custom' }
];

const SKILL_TAG_MAP = {
  'alt-strumming': 'Alt-Strumming',
  'fast-strumming': 'Alt-Strumming',
  'chord-strumming': 'Alt-Strumming',
  rhythm: 'Rhythm & Syncopation',
  syncopation: 'Rhythm & Syncopation',
  groove: 'Rhythm & Syncopation',
  'orange-fret': 'Orange Fret Shifting',
  shifting: 'Orange Fret Shifting',
  hopos: 'HOPOs & Anchoring',
  'hammer-ons': 'HOPOs & Anchoring',
  arpeggios: 'HOPOs & Anchoring',
  chords: 'Chord Transitions',
  'chord-changes': 'Chord Transitions',
  'power-chords': 'Chord Transitions',
  solos: 'Soloing & Finger Speed',
  tapping: 'Soloing & Finger Speed',
  trills: 'Soloing & Finger Speed',
  endurance: 'Stamina & Endurance',
  stamina: 'Stamina & Endurance',
  'star-power': 'Star Power & Pathing'
};

const DECISION_RATIONALES = {
  isolate_bottleneck: 'Isolate current bottleneck skill with a targeted chart',
  push_ceiling: 'Push difficulty ceiling after consecutive strong runs',
  tempo_consolidation: 'Consolidate accuracy & 4x streak stability at current tier',
  endurance_rep: 'Build strumming stamina & relaxed wrist endurance',
  rematch_redemption: 'Rematch a previously underperformed chart for +D gain',
  warmup_calibration: 'Warm-up calibration after a long session break',
  skill_pivot: 'Pivot to a fresh core skill to balance player profile'
};

export function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getStoredApiKey() {
  try {
    return (localStorage.getItem('gh_gemini_api_key') || '').trim();
  } catch {
    return '';
  }
}

export function setStoredApiKey(key) {
  try {
    const clean = (key || '').trim();
    if (clean) localStorage.setItem('gh_gemini_api_key', clean);
    else localStorage.removeItem('gh_gemini_api_key');
  } catch {}
}

export function createInitialState(songs) {
  const first = songs.find((s) => s.pack === 'ghwt' && (s.tier || 0) <= 2) || songs[0] || {
    title: 'Float On',
    artist: 'Modest Mouse',
    pack: 'ghwt',
    tier: 1,
    difficulty: 9.0,
    skills: ['rhythm', 'chord-changes']
  };
  return {
    player: 'Player',
    target_difficulty: 'Hard',
    focus_skill: 'Orange Fret Shifting',
    skills: { ...DEFAULT_SKILLS },
    enabled_packs: ['ghwt', 'ghm', 'ghwor'],
    player_memory: '',
    coach_note: 'Local-first telemetry ready. Play a song in GHWT:DE or log a run to calibrate your D-Level.',
    history: [],
    retrospectives: [],
    last_debrief: null,
    seen_run_ids: [],
    playlist: [
      {
        title: first.title,
        artist: first.artist,
        pack: first.pack || 'ghwt',
        tier: first.tier || 1,
        difficulty: first.difficulty || 9.0,
        recommended_level: 'Hard',
        focus: 'Calibrate your baseline accuracy & 4x streak stability.',
        skills: first.skills || [],
        reflection_question: 'Did any fret-hand shifts or strumming bursts feel tense?'
      }
    ]
  };
}

export function parseWeakSections(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  const out = [];
  for (const part of String(raw).split(';')) {
    const seg = part.trim();
    if (!seg) continue;
    const colon = seg.lastIndexOf(':');
    if (colon < 0) continue;
    const name = seg.slice(0, colon).trim();
    const frac = seg.slice(colon + 1).trim();
    const [hStr, tStr] = frac.split('/');
    const hit = Number(hStr || 0);
    const total = Number(tStr || 0);
    if (name && total > 0) {
      out.push({ name, hit, total, pct: Math.round((hit / total) * 100) });
    }
  }
  out.sort((a, b) => a.pct - b.pct || (b.total - b.hit) - (a.total - a.hit));
  return out;
}

export function hoursSinceLastRun(history) {
  if (!history?.length) return 0;
  const last = history[history.length - 1];
  if (!last?.logged_at) return 0;
  const ms = Date.parse(String(last.logged_at).replace(' ', 'T'));
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, (Date.now() - ms) / 3600000);
}

export function analyzeStreakEfficiency(outcome, accuracy, noteStreak) {
  if (outcome === 'Failed') return 'FAILED — chart overwhelmed current ceiling';
  if (outcome === 'FC (100%)') return 'PERFECT FC — 100% unbroken combo';
  const acc = Number(accuracy || 0);
  const stars = outcome?.startsWith('5') ? 5 : outcome?.startsWith('4') ? 4 : 3;
  if (acc >= 95 && stars <= 4) {
    return `STREAK LEAK (${acc}% but ${stars}★ — likely overstrums or scattered combo breaks)`;
  }
  if (acc <= 92 && stars === 5) {
    return `CLEAN GROOVE (${acc}% with 5★ — strong 4x streaks, isolated tough section)`;
  }
  if (noteStreak >= 200) {
    return `STRONG COMBO (${noteStreak} note streak · ${acc}% ${stars}★)`;
  }
  return `BALANCED (${acc}% · ${stars}★)`;
}

export function resolveSongKeyForPlay(song, installedSongs, baseGhwtKeys) {
  if (!song?.title) return '';
  if (song.song_key) return song.song_key;

  const qNorm = normTitle(song.title);
  const qAlnum = alnum(song.title);
  const qArt = normArtist(song.artist || '');

  // 1. Check installed custom/mod songs scanned from DATA/MODS
  if (Array.isArray(installedSongs) && installedSongs.length) {
    let best = null;
    let bestScore = 0;
    for (const isong of installedSongs) {
      let sc = 0;
      const tNorm = normTitle(isong.title || '');
      const tAlnum = alnum(isong.title || '');
      if (tAlnum === qAlnum) sc += 500;
      else if (tNorm === qNorm) sc += 350;
      else continue;
      if (qArt) {
        const iArt = normArtist(isong.artist || '');
        if (iArt === qArt) sc += 300;
        else if (iArt && (iArt.includes(qArt) || qArt.includes(iArt))) sc += 150;
      }
      if (sc > bestScore) {
        bestScore = sc;
        best = isong;
      }
    }
    if (best?.song_key) return best.song_key;
  }

  // 2. Fallback to built-in GHWT base setlist keys
  if (baseGhwtKeys && typeof baseGhwtKeys === 'object') {
    if (baseGhwtKeys[song.title]) return baseGhwtKeys[song.title];
    for (const [kTitle, kKey] of Object.entries(baseGhwtKeys)) {
      if (normTitle(kTitle) === qNorm || alnum(kTitle) === qAlnum) return kKey;
    }
  }
  return '';
}

function isInstalled(song, installedSongs, baseGhwtKeys) {
  if (!installedSongs?.length) return true; // If no mod scan yet, allow all enabled packs
  return Boolean(resolveSongKeyForPlay(song, installedSongs, baseGhwtKeys));
}

function buildCandidates(state, songs, installedSongs, baseGhwtKeys) {
  const enabled = new Set(state.enabled_packs || ['ghwt', 'ghm', 'ghwor']);
  const recent = new Set((state.history || []).slice(-3).map((h) => normTitle(h.title || '')));
  const dLevel = state.d_level;

  const picked = [];
  const seen = new Set();
  const addSong = (s, level, tag) => {
    if (!s || !s.title) return;
    const key = normTitle(s.title);
    if (seen.has(key) || recent.has(key)) return;
    if (!enabled.has(s.pack || 'ghwt')) return;
    if (!isInstalled(s, installedSongs, baseGhwtKeys)) return;
    seen.add(key);
    picked.push({ song: s, level: level || state.target_difficulty || 'Hard', tag });
  };

  // Prioritize D-Level smart buckets first
  if (dLevel) {
    for (const r of (dLevel.next_up || []).slice(0, 12)) {
      const s = songs.find((x) => x.title === r.title);
      addSong(s, r.level, `sweet-spot (${r.expected_text})`);
    }
    for (const r of (dLevel.below_expected || []).slice(0, 6)) {
      const s = songs.find((x) => x.title === r.title);
      addSong(s, r.level, `rematch (+${r.adds}D)`);
    }
    for (const r of (dLevel.stretch || []).slice(0, 6)) {
      const s = songs.find((x) => x.title === r.title);
      addSong(s, r.level, `stretch (${r.expected_text})`);
    }
    if (dLevel.step_up?.ready && dLevel.step_up?.picks?.length) {
      for (const r of dLevel.step_up.picks.slice(0, 6)) {
        const s = songs.find((x) => x.title === r.title);
        addSong(s, r.level, `step-up ${r.level}`);
      }
    }
  }

  // Fill remainder up to 36 shuffled songs from enabled packs
  const pool = songs.filter(
    (s) => enabled.has(s.pack || 'ghwt') && !seen.has(normTitle(s.title)) && !recent.has(normTitle(s.title))
  );
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (const s of pool) {
    if (picked.length >= 36) break;
    addSong(s, state.target_difficulty || 'Hard', 'variety');
  }
  return picked;
}

function applyDeterministicSkillUpdate(state, run, song, coldHands) {
  const skills = { ...DEFAULT_SKILLS, ...(state.skills || {}) };
  const affected = new Set();
  for (const tag of song?.skills || []) {
    const mapped = SKILL_TAG_MAP[tag.toLowerCase()];
    if (mapped) affected.add(mapped);
  }
  if (!affected.size && state.focus_skill && skills[state.focus_skill] != null) {
    affected.add(state.focus_skill);
  }

  const acc = Number(run.exact_accuracy ?? run.accuracy ?? 0);
  const playerD = Number(state.d_level?.value || 0);
  const metrics = getSongChartMetrics(song, run.difficulty_played || state.target_difficulty || 'Hard');
  const chartD = Number(metrics?.D || song?.difficulty || 0);

  // Difficulty weight: charts near/above your D-Level count 1.0x–1.35x; easy farm charts (<0.65x D) scale down to 0.2x
  let diffWeight = 1.0;
  if (playerD > 0 && chartD > 0) {
    const ratio = chartD / playerD;
    if (ratio < 0.65) diffWeight = Math.max(0.15, ratio * 0.45);
    else if (ratio < 0.85) diffWeight = 0.65;
    else if (ratio > 1.15) diffWeight = Math.min(1.35, 1.0 + (ratio - 1.15) * 0.5);
  }

  let delta = 0;
  if (run.outcome === 'Failed') {
    delta = coldHands ? 0 : -0.15;
  } else if (playerD > 0 && chartD > 0) {
    const exp = expectedResult(chartD, playerD, metrics?.notes);
    const expPct = exp ? Number(exp.pct) : 92;
    const gap = acc - expPct;
    if (run.outcome === 'FC (100%)') {
      delta = 0.42 * diffWeight;
    } else if (gap >= 3) {
      delta = Math.min(0.45, (0.22 + (gap - 3) * 0.04) * diffWeight);
    } else if (gap >= 0) {
      delta = (0.12 + gap * 0.03) * diffWeight;
    } else if (gap >= -3) {
      delta = 0.03 * diffWeight;
    } else {
      delta = coldHands ? 0 : Math.max(-0.2, gap * 0.025);
    }
  } else {
    // Pre-calibration fallback (<3 graded charts)
    if (run.outcome === 'FC (100%)') delta = 0.4;
    else if (acc >= 96) delta = 0.3;
    else if (acc >= 92) delta = 0.18;
    else if (acc >= 86) delta = 0.05;
    else delta = coldHands ? 0 : -0.1;
  }

  for (const sk of affected) {
    const cur = Number(skills[sk] ?? 3.0);
    // Gentle diminishing returns above 7.5/10 unless chart is genuinely tough
    const headroom = delta > 0 && cur > 7.5 ? Math.max(0.35, (10.5 - cur) / 3.0) : 1.0;
    skills[sk] = Number(Math.min(10.0, Math.max(1.0, cur + delta * headroom)).toFixed(2));
  }
  state.skills = skills;
}

function pickDeterministicNextSong(state, candidates) {
  if (!candidates.length) return state.playlist?.[0] || null;
  const focus = (state.focus_skill || '').toLowerCase();
  // Prefer a candidate whose skill tags align with focus_skill
  const aligned = candidates.find((c) =>
    (c.song.skills || []).some((t) => (SKILL_TAG_MAP[t.toLowerCase()] || '').toLowerCase() === focus)
  );
  const chosen = aligned || candidates[0];
  return {
    title: chosen.song.title,
    artist: chosen.song.artist,
    pack: chosen.song.pack || 'ghwt',
    tier: chosen.song.tier || 0,
    difficulty: chosen.song.difficulty || 10,
    recommended_level: chosen.level || state.target_difficulty || 'Hard',
    focus: `Target ${state.focus_skill} · ${chosen.tag}`,
    skills: chosen.song.skills || [],
    reflection_question: 'Which section broke your multiplier or felt fastest?'
  };
}

// --- Optional BYOK Gemini Decision-1 (0 output tokens, ~250ms direct from browser) ---
async function callGeminiDecision1(apiKey, inputText, candidates, state) {
  if (!apiKey || !candidates.length) return null;
  const songCriteria = {};
  const byTitle = new Map();
  for (const c of candidates) {
    songCriteria[c.song.title] = `${c.song.artist} | T${c.song.tier || 0} ${c.level} | ${(c.song.skills || []).join(',')} | ${c.tag}`;
    byTitle.set(c.song.title, c);
  }
  const skillCriteria = {};
  for (const [k, v] of Object.entries(state.skills || DEFAULT_SKILLS)) {
    skillCriteria[k] = `Current rating ${Number(v).toFixed(1)}/10`;
  }

  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      model: 'models/gemini-decision-1',
      input: inputText,
      questions: {
        next_song: {
          type: 'choice',
          instructions: 'Pick the single best next song for progression from the candidate pool.',
          criteria: songCriteria
        },
        next_level: {
          type: 'choice',
          instructions: 'Choose the recommended difficulty for the next song.',
          criteria: {
            Easy: 'Beginner 3-fret',
            Medium: '4-fret',
            Hard: '5-fret orange shifting',
            Expert: 'Full chart'
          }
        },
        next_focus_skill: {
          type: 'choice',
          instructions: 'Choose which core Guitar Hero skill to focus on next.',
          criteria: skillCriteria
        },
        pick_rationale: {
          type: 'choice',
          instructions: 'Why is this next song the right coaching choice?',
          criteria: DECISION_RATIONALES
        },
        needs_drill: {
          type: 'noul',
          instructions: 'Did the player struggle enough to need a GHWT Practice Mode speed drill?'
        }
      }
    })
  });
  if (!res.ok) return null;
  const data = await res.json();
  const ans = data.answers || {};
  const pickedTitle = ans.next_song?.choice;
  const picked = byTitle.get(pickedTitle) || candidates[0];
  const probs = ans.next_song?.probabilities || {};
  const sortedProbs = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  const runnerUp = sortedProbs.length > 1 ? sortedProbs[1][0] : '';
  const rationaleKey = ans.pick_rationale?.choice || 'tempo_consolidation';

  return {
    chosen: picked,
    level: ans.next_level?.choice || picked.level || state.target_difficulty || 'Hard',
    focusSkill: ans.next_focus_skill?.choice || state.focus_skill,
    needsDrill: Number(ans.needs_drill?.noul || 0) >= 0.55,
    decisionMeta: {
      confidence: Math.round(Number(ans.next_song?.confidence || 0) * 100),
      runner_up: runnerUp,
      rationale: DECISION_RATIONALES[rationaleKey] || rationaleKey
    }
  };
}

// --- Optional BYOK Gemini 2.5 Flash (direct from browser for deep coaching & retros) ---
async function callGeminiFlashJson(apiKey, prompt) {
  if (!apiKey) return null;
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.4
        }
      })
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  try {
    return JSON.parse(txt);
  } catch {
    const m = txt.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  }
}

export async function testGeminiApiKey(apiKey) {
  if (!apiKey?.trim()) return { ok: false, message: 'Enter an API key first.' };
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
      body: JSON.stringify({
        model: 'models/gemini-decision-1',
        input: 'Test key ping',
        questions: { ok: { type: 'noul', instructions: 'Return true' } }
      })
    });
    if (res.ok) return { ok: true, message: 'Connected! gemini-decision-1 + Gemini 2.5 Flash active.' };
    const err = await res.json().catch(() => ({}));
    return { ok: false, message: err?.error?.message || `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

function pickCalibrationSong(state, songs, installedSongs, baseGhwtKeys, targetD, level) {
  const enabled = new Set(state.enabled_packs || ['ghwt', 'ghm', 'ghwor']);
  const played = new Set((state.history || []).slice(-8).map((h) => normTitle(h.title || '')));
  let best = null;
  let bestDist = Infinity;
  for (const s of songs) {
    if (!enabled.has(s.pack || 'ghwt')) continue;
    if (played.has(normTitle(s.title))) continue;
    if (!isInstalled(s, installedSongs, baseGhwtKeys)) continue;
    const m = getSongChartMetrics(s, level);
    if (!m || !m.D || m.D <= 0) continue;
    const dist = Math.abs(Math.log(m.D / targetD));
    if (dist < bestDist) {
      bestDist = dist;
      best = { song: s, D: m.D, level };
    }
  }
  if (!best) return null;
  const step = state.calibration?.step || 1;
  const total = state.calibration?.total || 5;
  return {
    title: best.song.title,
    artist: best.song.artist,
    pack: best.song.pack || 'ghwt',
    tier: best.song.tier || 0,
    difficulty: best.song.difficulty || best.D,
    recommended_level: best.level,
    focus: `Placement ${step}/${total} — probing D ${best.D.toFixed(2)} (${best.level}) to bracket your true ceiling`,
    skills: best.song.skills || [],
    source_bucket: 'calibration',
    reflection_question: 'Did this chart feel comfortable, stretched, or way past your speed?'
  };
}

export function startCalibrationMode(state, songs, installedSongs, baseGhwtKeys, startDiff = 'Hard') {
  const level = startDiff || state.target_difficulty || 'Hard';
  const curD = Number(state.d_level?.value || 0);
  const initialD =
    curD > 0 ? curD * 1.05 : level === 'Expert' ? 10.5 : level === 'Hard' ? 6.5 : level === 'Medium' ? 4.2 : 2.5;
  state.calibration = {
    active: true,
    step: 1,
    total: 5,
    level,
    target_d: Number(initialD.toFixed(2))
  };
  const pick = pickCalibrationSong(state, songs, installedSongs, baseGhwtKeys, initialD, level);
  if (pick) state.playlist = [pick];
  state.d_level = computeDLevelSummary(state, songs);
  return state;
}

export async function processLoggedRun(
  state,
  runInput,
  songs,
  installedSongs,
  baseGhwtKeys,
  { onDecided = null } = {}
) {
  const apiKey = getStoredApiKey();
  const coldHands = hoursSinceLastRun(state.history) >= 8.0;

  const song = resolveSong(songs, runInput.title, {
    artist: runInput.artist || '',
    difficulty: runInput.difficulty_played || state.target_difficulty || 'Hard',
    totalNotes: Number(runInput.total_notes || 0),
    songKey: runInput.song_key || '',
    enabledPacks: state.enabled_packs,
    queuedTitle: state.playlist?.[0]?.title || ''
  });

  const canonTitle = song?.title || runInput.title;
  const canonArtist = song?.artist || runInput.artist || '';
  const canonPack = song?.pack || runInput.pack || 'ghwt';
  const diffPlayed = runInput.difficulty_played || state.target_difficulty || 'Hard';
  const streakSignal = analyzeStreakEfficiency(runInput.outcome, runInput.accuracy, runInput.note_streak);

  const runNum = (state.history?.length || 0) + 1;
  const entry = {
    song_number: runNum,
    title: canonTitle,
    artist: canonArtist,
    pack: canonPack,
    tier: song?.tier ?? runInput.tier ?? 0,
    difficulty_played: diffPlayed,
    outcome: runInput.outcome,
    accuracy: runInput.outcome === 'Failed' ? 0 : Number(runInput.accuracy || 0),
    exact_accuracy: runInput.exact_accuracy ?? null,
    notes_hit: runInput.notes_hit ?? null,
    total_notes: runInput.total_notes ?? null,
    note_streak: runInput.note_streak ? Number(runInput.note_streak) : null,
    score: runInput.score ? Number(runInput.score) : null,
    avg_multiplier: runInput.avg_multiplier ?? null,
    sp_hit: runInput.sp_hit ?? null,
    sp_tot: runInput.sp_tot ?? null,
    feel: runInput.feel || '',
    struggles: runInput.struggles || [],
    notes: runInput.notes || '',
    weak_sections: parseWeakSections(runInput.weak_sections),
    streak_signal: streakSignal,
    logged_at: nowStamp(),
    auto_logged: Boolean(runInput.auto_logged),
    run_id: runInput.run_id || null
  };

  state.history = [...(state.history || []), entry];
  if (entry.run_id) {
    state.seen_run_ids = [...new Set([...(state.seen_run_ids || []), entry.run_id])].slice(-200);
  }

  applyDeterministicSkillUpdate(state, entry, song, coldHands);
  state.d_level = computeDLevelSummary(state, songs);
  if (state.d_level?.derived_target_difficulty) {
    state.target_difficulty = state.d_level.derived_target_difficulty;
  }

  const candidates = buildCandidates(state, songs, installedSongs, baseGhwtKeys);
  const isRetro = state.history.length % 5 === 0;

  // Adaptive 5-Song D-Level Calibration Binary Search (overrides normal pick while active)
  let nextSong = null;
  let needsDrill = entry.outcome === 'Failed' || (entry.accuracy > 0 && entry.accuracy < 88);
  let decisionMeta = null;

  if (state.calibration?.active) {
    const cal = state.calibration;
    const playedMetrics = getSongChartMetrics(song, diffPlayed);
    const playedD = Number(playedMetrics?.D || cal.target_d || 6.5);
    const acc = Number(entry.exact_accuracy ?? entry.accuracy ?? 0);
    let nextD = playedD;
    if (entry.outcome === 'Failed' || acc < 88) nextD = playedD * 0.72;
    else if (acc < 92) nextD = playedD * 0.88;
    else if (acc < 96) nextD = playedD * 1.06;
    else if (acc < 98) nextD = playedD * 1.24;
    else nextD = playedD * 1.48;
    nextD = Math.max(2.0, Math.min(28.0, nextD));

    if (cal.step >= cal.total) {
      state.calibration = { ...cal, active: false, completed_at: nowStamp() };
      state.coach_note = `Calibration complete! Locked D-Level at ${state.d_level?.value ?? '—'} D across ${state.d_level?.n ?? 0} charts.`;
    } else {
      state.calibration = {
        ...cal,
        step: cal.step + 1,
        target_d: Number(nextD.toFixed(2))
      };
      nextSong = pickCalibrationSong(state, songs, installedSongs, baseGhwtKeys, nextD, cal.level);
    }
  }

  // Stage 1: Instant pick (Decision-1 if BYOK key exists, else deterministic D-Level coach)
  if (!nextSong) {
    nextSong = pickDeterministicNextSong(state, candidates);
  }

  if (apiKey && !state.calibration?.active) {
    try {
      const ctx = [
        `Player D-Level: ${state.d_level?.value ?? 'calibrating'} | Target: ${state.target_difficulty}`,
        `Focus Skill: ${state.focus_skill} | Cold Hands: ${coldHands}`,
        `Just Played: ${entry.title} (${entry.difficulty_played}) -> ${entry.outcome} ${entry.accuracy}% | Feel: ${entry.feel} | ${streakSignal}`,
        entry.notes ? `Player Notes: ${entry.notes}` : '',
        entry.weak_sections?.length
          ? `Weak Sections: ${entry.weak_sections.slice(0, 4).map((s) => `${s.name} ${s.pct}%`).join(', ')}`
          : '',
        state.player_memory ? `Memory: ${state.player_memory}` : ''
      ]
        .filter(Boolean)
        .join('\n');
      const dec = await callGeminiDecision1(apiKey, ctx, candidates, state);
      if (dec) {
        state.focus_skill = dec.focusSkill;
        needsDrill = dec.needsDrill;
        decisionMeta = dec.decisionMeta;
        nextSong = {
          title: dec.chosen.song.title,
          artist: dec.chosen.song.artist,
          pack: dec.chosen.song.pack || 'ghwt',
          tier: dec.chosen.song.tier || 0,
          difficulty: dec.chosen.song.difficulty || 10,
          recommended_level: dec.level,
          focus: dec.decisionMeta.rationale,
          skills: dec.chosen.song.skills || [],
          decision_meta: dec.decisionMeta,
          reflection_question: 'Which section broke your multiplier or felt fastest?'
        };
      }
    } catch (e) {
      console.warn('Decision-1 fallback to local coach:', e);
    }
  }

  state.playlist = nextSong ? [nextSong] : [];
  state.d_level = computeDLevelSummary(state, songs);

  // Build baseline immediate debrief
  const baseDebrief = {
    song_number: runNum,
    title: entry.title,
    artist: entry.artist,
    pack: entry.pack,
    difficulty_played: entry.difficulty_played,
    outcome: entry.outcome,
    accuracy: entry.accuracy,
    exact_accuracy: entry.exact_accuracy,
    notes_hit: entry.notes_hit,
    total_notes: entry.total_notes,
    note_streak: entry.note_streak,
    avg_multiplier: entry.avg_multiplier,
    sp_hit: entry.sp_hit,
    sp_tot: entry.sp_tot,
    auto_logged: entry.auto_logged,
    feel: entry.feel,
    wins: [],
    struggles: entry.struggles || [],
    notes: entry.notes || '',
    streak_signal: streakSignal,
    logged_at: entry.logged_at,
    weak_sections: entry.weak_sections,
    debrief:
      entry.outcome === 'Failed'
        ? `Chart overwhelmed current ceiling on ${entry.difficulty_played}. Next target dials back to rebuild rhythm and fret-hand confidence.`
        : `${entry.outcome} (${entry.accuracy}%) logged. ${streakSignal}.`,
    practice_drill: needsDrill
      ? `Run the toughest section of "${entry.title}" in GHWT Practice Mode at 70% → 85% speed for 3 clean reps.`
      : null,
    reflection_question: 'Did any fret-hand shift, HOPO chain, or strum burst break your combo?',
    quick_tags: [
      'Panicked and strummed everything',
      'Reaching Orange threw my hand off',
      'Added an extra strum by mistake',
      'Little misses kept resetting my streak'
    ],
    has_feedback: Boolean(entry.notes || entry.struggles?.length)
  };
  state.last_debrief = baseDebrief;
  if (onDecided) onDecided(JSON.parse(JSON.stringify(state)));

  // Stage 2: Optional BYOK Gemini 2.5 Flash deep coaching (only when key is set + meaningful context/retro)
  const wantDeep =
    Boolean(apiKey) &&
    (isRetro || needsDrill || Boolean(entry.notes) || Boolean(entry.struggles?.length) || entry.accuracy < 92);

  if (wantDeep) {
    try {
      const prompt = `You are an elite Guitar Hero World Tour coach. Never give generic Star Power clichés. Focus on physical fret-hand positioning, alt-strumming economy, HOPO anchoring, and real chart mechanics.
Player D-Level: ${state.d_level?.value ?? 'calibrating'} (${state.target_difficulty})
Focus Skill: ${state.focus_skill}
Just Played: "${entry.title}" by ${entry.artist} on ${entry.difficulty_played} -> ${entry.outcome}, ${entry.accuracy}%, Feel: ${entry.feel}, ${streakSignal}
${entry.weak_sections?.length ? `Weak Sections: ${entry.weak_sections.slice(0, 5).map((s) => `${s.name} ${s.pct}% (${s.hit}/${s.total})`).join(', ')}` : ''}
${entry.struggles?.length ? `Miss Types: ${entry.struggles.join(', ')}` : ''}
${entry.notes ? `Player Notes: ${entry.notes}` : ''}
Next Queued Song: "${nextSong?.title}" by ${nextSong?.artist} (${nextSong?.recommended_level})
${isRetro ? `THIS IS A 5-SONG RETROSPECTIVE (Run #${state.history.length}). Recent 5 runs: ${JSON.stringify(state.history.slice(-5).map((h) => ({ t: h.title, d: h.difficulty_played, o: h.outcome, a: h.accuracy, f: h.feel })))}` : ''}

Return strict JSON:
{
  "debrief": "2 concise, surgical sentences diagnosing this exact run",
  "practice_drill": ${needsDrill ? '"Specific GHWT Practice Mode drill for the weak section at Slow/Slower speed"' : 'null'},
  "coach_note": "1-sentence focus note for the player profile",
  "reflection_question": "1 sharp mechanical question about the next song",
  "tutorial_query": "short YouTube search query ONLY if a technique tutorial genuinely helps, else null"${
    isRetro
      ? `,
  "retrospective": {
    "summary": "2-3 sentence 5-song block recap",
    "biggest_win": "1 concrete win",
    "next_block_focus": "1 concrete mechanical goal for next 5 songs",
    "player_memory": "2-sentence durable summary of player progression"
  }`
      : ''
  }
}`;
      const ai = await callGeminiFlashJson(apiKey, prompt);
      if (ai) {
        if (ai.debrief) state.last_debrief.debrief = ai.debrief;
        if (ai.practice_drill) state.last_debrief.practice_drill = ai.practice_drill;
        if (ai.reflection_question) state.last_debrief.reflection_question = ai.reflection_question;
        if (ai.tutorial_query) {
          state.last_debrief.tutorial = {
            query: ai.tutorial_query,
            search_url: `https://www.youtube.com/results?search_query=${encodeURIComponent(ai.tutorial_query)}`
          };
        }
        if (ai.coach_note) state.coach_note = ai.coach_note;
        if (isRetro && ai.retrospective) {
          if (ai.retrospective.player_memory) state.player_memory = ai.retrospective.player_memory;
          const funPick = candidates[candidates.length - 1]?.song;
          state.retrospectives = [
            ...(state.retrospectives || []),
            {
              at_song_count: state.history.length,
              logged_at: nowStamp(),
              summary: ai.retrospective.summary || '',
              biggest_win: ai.retrospective.biggest_win || '',
              next_block_focus: ai.retrospective.next_block_focus || '',
              fun_song: null
            }
          ];
        }
      }
    } catch (e) {
      console.warn('Gemini 2.5 Flash deep coach fallback:', e);
    }
  }

  return state;
}

export async function generateRetroNow(state, songs, { blockSize = 5, userNote = '' } = {}) {
  const apiKey = getStoredApiKey();
  if (!apiKey) throw new Error('Gemini API key not configured in Settings');
  const hist = state.history || [];
  if (!hist.length) throw new Error('Play at least 1 song before generating a retro');

  const count = Math.max(1, Math.min(hist.length, Number(blockSize) || 5));
  const recent = hist.slice(-count);
  const startNum = hist.length - recent.length + 1;
  const endNum = hist.length;
  state.d_level = computeDLevelSummary(state, songs);

  const runLines = recent.map((h, i) => ({
    run: startNum + i,
    title: h.title,
    artist: h.artist || '',
    diff: h.difficulty_played,
    outcome: h.outcome,
    acc: h.exact_accuracy ?? h.accuracy,
    streak: h.note_streak || 0,
    feel: h.feel || '',
    weak: (h.weak_sections || []).slice(0, 3).map((s) => `${s.name} ${s.pct}%`),
    notes: h.notes || ''
  }));

  const prompt = `You are an elite Guitar Hero World Tour coach. Analyze this ${recent.length}-song training block (Runs #${startNum}–#${endNum}) and produce a sharp, honest retrospective grounded strictly in the telemetry below. Never give generic Star Power clichés.
Current D-Level: ${state.d_level?.value ?? 'calibrating'} | Focus Skill: ${state.focus_skill || 'General'} | Target Difficulty: ${state.target_difficulty || 'Hard'}
${userNote ? `Player Session Note: "${userNote}"` : ''}
Runs: ${JSON.stringify(runLines)}

Return strict JSON:
{
  "title": "Short punchy block title (max 6 words)",
  "summary": "2-3 crisp sentences diagnosing patterns across these runs",
  "biggest_win": "1 concrete highlight from the block",
  "next_block_focus": "1 specific physical/chart focus for the next session",
  "player_memory": "Optional 1-sentence durable coaching note to remember"
}`;

  const ai = await callGeminiFlashJson(apiKey, prompt);
  if (!ai) throw new Error('Gemini did not return a valid retrospective JSON');

  if (ai.player_memory) state.player_memory = ai.player_memory;
  const retro = {
    title: ai.title || `Session Retro · Runs #${startNum}–#${endNum}`,
    at_song_count: endNum,
    block_size: recent.length,
    logged_at: nowStamp(),
    user_note: userNote.trim() || '',
    summary: ai.summary || '',
    biggest_win: ai.biggest_win || '',
    next_block_focus: ai.next_block_focus || '',
    fun_song: null
  };
  state.retrospectives = [...(state.retrospectives || []), retro];
  return state;
}

const skippedInSession = new Set();

export async function pickNextSongOnly(state, songs, installedSongs, baseGhwtKeys, { focusSkill = null } = {}) {
  if (focusSkill) state.focus_skill = focusSkill;
  const currentTitle = state.playlist?.[0]?.title;
  if (currentTitle && !focusSkill) {
    skippedInSession.add(normTitle(currentTitle));
  }
  state.d_level = computeDLevelSummary(state, songs);
  const allCandidates = buildCandidates(state, songs, installedSongs, baseGhwtKeys);
  let candidates = allCandidates.filter((c) => !skippedInSession.has(normTitle(c.song.title)));
  if (!candidates.length && allCandidates.length) {
    // Cycled through all candidates — reset skip memory except the currently displayed song
    skippedInSession.clear();
    if (currentTitle) skippedInSession.add(normTitle(currentTitle));
    candidates = allCandidates.filter((c) => !skippedInSession.has(normTitle(c.song.title)));
    if (!candidates.length) candidates = allCandidates;
  }
  const apiKey = getStoredApiKey();
  let nextSong = pickDeterministicNextSong(state, candidates);

  if (apiKey && candidates.length) {
    try {
      const ctx = `Player D-Level: ${state.d_level?.value ?? 'calibrating'} | Focus Skill: ${state.focus_skill} | Target: ${state.target_difficulty}`;
      const dec = await callGeminiDecision1(apiKey, ctx, candidates, state);
      if (dec) {
        if (!focusSkill) state.focus_skill = dec.focusSkill;
        nextSong = {
          title: dec.chosen.song.title,
          artist: dec.chosen.song.artist,
          pack: dec.chosen.song.pack || 'ghwt',
          tier: dec.chosen.song.tier || 0,
          difficulty: dec.chosen.song.difficulty || 10,
          recommended_level: dec.level,
          focus: dec.decisionMeta.rationale,
          skills: dec.chosen.song.skills || [],
          decision_meta: dec.decisionMeta,
          reflection_question: 'Which section broke your multiplier or felt fastest?'
        };
      }
    } catch (e) {
      console.warn('Decision-1 skip fallback:', e);
    }
  }
  state.playlist = nextSong ? [nextSong] : [];
  state.d_level = computeDLevelSummary(state, songs);
  return state;
}

export function queueSongManually(state, songs, { title, level = null, source_bucket = null }) {
  const s = resolveSong(songs, title, { enabledPacks: state.enabled_packs });
  const chosenLevel = level || state.target_difficulty || 'Hard';
  state.playlist = [
    {
      title: s?.title || title,
      artist: s?.artist || '',
      pack: s?.pack || 'ghwt',
      tier: s?.tier || 0,
      difficulty: s?.difficulty || 10,
      recommended_level: chosenLevel,
      focus: source_bucket ? `Queued from ${source_bucket.replace('_', ' ')}` : 'Manually queued target',
      skills: s?.skills || [],
      reflection_question: 'Did any section break your 4x streak?'
    }
  ];
  state.d_level = computeDLevelSummary(state, songs);
  return state;
}

export function exportHistoryToCsv(history) {
  const cols = [
    'song_number',
    'logged_at',
    'title',
    'artist',
    'pack',
    'tier',
    'difficulty_played',
    'outcome',
    'accuracy',
    'note_streak',
    'score',
    'feel',
    'streak_signal',
    'notes'
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.join(',')];
  for (const h of history || []) {
    lines.push(cols.map((c) => esc(h[c])).join(','));
  }
  return lines.join('\n');
}
