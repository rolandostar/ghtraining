import { PACK_LABELS, PACK_STYLES, normSongName } from './glossary.js';
import { buildSongKeyIndex, parseWtdeSav } from './savImporter.js';
import { scoreChartBuffer } from './fretworkScorer.js';
import { computeDLevelSummary } from './dLevelEngine.js';
import {
  ALL_PACKS,
  createInitialState,
  exportHistoryToCsv,
  getStoredApiKey,
  parseWeakSections,
  pickNextSongOnly,
  processLoggedRun,
  queueSongManually,
  generateRetroNow,
  resolveSongKeyForPlay,
  startCalibrationMode
} from './coachEngine.js';

const LS_STATE_KEY = 'gh_local_state_v3';

function getBridgeBase() {
  try {
    const saved = (localStorage.getItem('gh_bridge_url') || '').trim();
    if (saved) return saved.replace(/\/+$/, '');
  } catch {}
  if (typeof location === 'undefined') return '';
  const h = location.hostname;
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return '';
  }
  return 'http://127.0.0.1:8765';
}

function bridgeUrl(path) {
  return `${getBridgeBase()}${path}`;
}

function capitalizeDiff(d) {
  const s = String(d || 'hard').toLowerCase();
  if (s === 'easy') return 'Easy';
  if (s === 'medium') return 'Medium';
  if (s === 'expert') return 'Expert';
  return 'Hard';
}

function outcomeFromAutoRun(run) {
  if (!run.won) return 'Failed';
  const hit = Number(run.notes_hit || 0);
  const tot = Number(run.total_notes || 0);
  if (tot > 0 && hit >= tot && Number(run.best_streak || 0) >= tot) return 'FC (100%)';
  const stars = Math.max(3, Math.min(5, Number(run.stars || 3)));
  return `${stars} Stars`;
}

class TelemetryStore {
  appState = $state(null);
  songs = $state([]);
  #baseSongs = [];
  customScan = $state({ running: false, done: 0, total: 0, scored: 0, status: '' });
  packs = $state(ALL_PACKS);
  installedSongs = $state([]);
  baseGhwtKeys = $state({});
  client = $state({ online: false, status: 'offline', title: '', difficulty: '' });
  remotePlay = $state({ status: 'idle', title: '', cmdId: 0 });
  appVersion = $state('1.0.0');
  generatingRetro = $state(false);
  pendingHistoryJump = $state(null);
  #lastRecentRunIds = [];
  autoLogEnabled = $state(
    typeof localStorage !== 'undefined' ? localStorage.getItem('gh_autolog_enabled') !== '0' : true
  );
  updateInfo = $state(null);
  checkingUpdates = $state(false);
  updatingAssets = $state(false);
  dismissedUpdateVer = $state('');
  activeTab = $state('upnext');
  settingsOpen = $state(false);
  loadingMsg = $state('');
  toastMsg = $state('');
  skillDeltas = $state({});
  targetJustUpdated = $state(false);
  targetUpdating = $state(false);
  hasApiKey = $state(Boolean(getStoredApiKey()));
  dismissedRetroCount = $state(
    typeof localStorage !== 'undefined' ? Number(localStorage.getItem('gh_dismissed_retro') || 0) : 0
  );

  #prevSkills = null;
  #lastTargetKey = null;
  #initialized = false;
  #pollTimer = null;
  #toastTimer = null;
  #targetGlowTimer = null;
  #targetUpdatingTimer = null;
  #remotePlayTimer = null;
  #lastAckCmdId = 0;
  #ingesting = false;

  songByTitle = $derived.by(() => {
    const m = new Map();
    for (const s of this.songs) {
      if (!s.title) continue;
      const low = s.title.toLowerCase();
      const stem = normSongName(s.title);
      if (stem && !m.has(stem)) m.set(stem, s);
      m.set(low, s);
    }
    return m;
  });

  packCounts = $derived.by(() => {
    const counts = {};
    for (const s of this.songs) {
      const pk = s.pack || 'ghwt';
      counts[pk] = (counts[pk] || 0) + 1;
    }
    return counts;
  });

  history = $derived(this.appState?.history ?? []);
  retrospectives = $derived(this.appState?.retrospectives ?? []);
  upNextSong = $derived(this.appState?.playlist?.[0] ?? null);
  lastDebrief = $derived(this.appState?.last_debrief ?? null);
  dLevel = $derived(this.appState?.d_level ?? null);
  focusSkill = $derived(this.appState?.focus_skill ?? 'Orange Fret Shifting');
  coachNote = $derived(this.appState?.coach_note ?? '');
  skills = $derived(this.appState?.skills ?? {});
  enabledPacks = $derived(this.appState?.enabled_packs ?? ['ghwt', 'ghm', 'ghwor']);

  personalBestMap = $derived.by(() => {
    const map = {};
    for (const h of this.history) {
      const rawTitle = h.title || '';
      if (!rawTitle) continue;
      const matchedSong = this.findSong(rawTitle);
      const canonLow = (matchedSong?.title || rawTitle).toLowerCase();
      const stem = normSongName(matchedSong?.title || rawTitle);
      const acc = h.outcome === 'Failed' ? 0 : Number(h.accuracy || 0);
      const existing = map[canonLow] || (stem ? map[stem] : null);
      const nextEntry =
        !existing || acc >= existing.acc
          ? {
              count: (existing ? existing.count : 0) + 1,
              acc,
              outcome: h.outcome,
              diff: h.difficulty_played
            }
          : { ...existing, count: existing.count + 1 };
      map[canonLow] = nextEntry;
      if (stem) map[stem] = nextEntry;
    }
    return map;
  });

  sessionStats = $derived.by(() => {
    const hist = this.history;
    const played = hist.length;

    let handsClass = 'stat-pill';
    let handsText = `${played} runs`;
    if (played > 0 && hist[played - 1].logged_at) {
      const rawTs = hist[played - 1].logged_at.replace(' ', 'T');
      const lastMs = Date.parse(rawTs);
      if (!Number.isNaN(lastMs)) {
        const hrs = Math.max(0, (Date.now() - lastMs) / 3600000);
        if (hrs >= 8) {
          handsClass = 'stat-pill cold';
          handsText = `❄️ COLD GRACE (${hrs.toFixed(0)}h)`;
        } else if (hrs <= 2.5) {
          handsClass = 'stat-pill warm';
          handsText = `🟢 WARM HANDS (${played})`;
        } else {
          handsText = `${played} runs · ${hrs.toFixed(1)}h ago`;
        }
      }
    }

    const graded = hist.filter((h) => h.outcome !== 'Failed' && Number(h.accuracy) > 0);
    let avgAccText = '';
    if (graded.length > 0) {
      const avg = graded.reduce((s, h) => s + Number(h.accuracy || 0), 0) / graded.length;
      let trendTxt = '';
      if (graded.length >= 4) {
        const last3 = graded.slice(-3).reduce((s, h) => s + Number(h.accuracy || 0), 0) / 3;
        const diff = last3 - avg;
        if (Math.abs(diff) >= 0.3) {
          trendTxt = diff > 0 ? ` ▲+${diff.toFixed(1)}%` : ` ▼${diff.toFixed(1)}%`;
        }
      }
      avgAccText = `${avg.toFixed(1)}% AVG${trendTxt}`;
    }

    const pbStreak = hist.reduce((m, h) => Math.max(m, Number(h.note_streak || 0)), 0);
    const inBlock = played % 5;
    const pips = Array.from({ length: 5 }, (_, i) => (inBlock === 0 && played > 0) || i < inBlock);
    const retroLabel = inBlock === 0 && played > 0 ? 'RETRO!' : `${5 - inBlock} TO RETRO`;

    const retros = this.retrospectives;
    const latestRetro = retros.length > 0 ? retros[retros.length - 1] : null;
    const rCount = Number(latestRetro?.at_song_count || 0);
    const milestoneRetro =
      latestRetro &&
      rCount > 0 &&
      played >= rCount &&
      played - rCount < 5 &&
      rCount !== this.dismissedRetroCount
        ? latestRetro
        : null;

    return {
      played,
      handsClass,
      handsText,
      avgAccText,
      pbStreak,
      pips,
      retroLabel,
      milestoneRetro
    };
  });

  // Gap-based Session Stats: consecutive runs separated by <= 2 hours
  currentSessionStats = $derived.by(() => {
    const hist = this.history;
    if (!hist.length) {
      return { runs: 0, avgAcc: null, bestStreak: 0, deltaD: 0, fiveStars: 0, fourStars: 0, fails: 0, fcs: 0, durationMin: 0 };
    }
    const GAP_MS = 2 * 3600 * 1000;
    const parseTs = (h) => {
      if (!h?.logged_at) return NaN;
      return Date.parse(String(h.logged_at).replace(' ', 'T'));
    };
    const slice = [hist[hist.length - 1]];
    let prevMs = parseTs(hist[hist.length - 1]);
    for (let i = hist.length - 2; i >= 0; i--) {
      const curMs = parseTs(hist[i]);
      if (Number.isNaN(prevMs) || Number.isNaN(curMs)) break;
      if (prevMs - curMs <= GAP_MS) {
        slice.unshift(hist[i]);
        prevMs = curMs;
      } else {
        break;
      }
    }
    const graded = slice.filter((h) => h.outcome !== 'Failed' && Number(h.exact_accuracy ?? h.accuracy) > 0);
    const avgAcc = graded.length
      ? graded.reduce((s, h) => s + Number(h.exact_accuracy ?? h.accuracy ?? 0), 0) / graded.length
      : null;
    const bestStreak = slice.reduce((m, h) => Math.max(m, Number(h.note_streak || 0)), 0);
    let fiveStars = 0, fourStars = 0, fails = 0, fcs = 0;
    for (const h of slice) {
      const out = String(h.outcome || '');
      if (out === 'Failed') fails++;
      else if (out.includes('FC') || Number(h.exact_accuracy) >= 100) { fcs++; fiveStars++; }
      else if (out.includes('5')) fiveStars++;
      else if (out.includes('4')) fourStars++;
    }
    const firstMs = parseTs(slice[0]);
    const lastMs = parseTs(slice[slice.length - 1]);
    const durationMin =
      !Number.isNaN(firstMs) && !Number.isNaN(lastMs)
        ? Math.max(1, Math.round((lastMs - firstMs) / 60000))
        : 0;

    // Session D-Level delta from dl.trend over the session's run numbers
    let deltaD = 0;
    const trend = this.dLevel?.trend || [];
    if (trend.length >= 2 && slice.length > 0) {
      const startRun = Number(slice[0].song_number || 0);
      const before = trend.filter((p) => Number(p.run) < startRun);
      const baseVal = before.length ? Number(before[before.length - 1].value) : Number(trend[0].value);
      const endVal = Number(trend[trend.length - 1].value);
      deltaD = endVal - baseVal;
    }

    return { runs: slice.length, avgAcc, bestStreak, deltaD, fiveStars, fourStars, fails, fcs, durationMin };
  });

  findSong(title) {
    if (!title) return null;
    return this.songByTitle.get(title.toLowerCase()) ?? this.songByTitle.get(normSongName(title)) ?? null;
  }

  getPackLabel(song) {
    if (song?.pack && PACK_LABELS[song.pack]) return PACK_LABELS[song.pack];
    const m = song?.title ? this.findSong(song.title) : null;
    if (m?.pack && PACK_LABELS[m.pack]) return PACK_LABELS[m.pack];
    return 'World Tour';
  }

  getPackMeta(song) {
    let pk = song?.pack;
    if (!pk || !PACK_STYLES[pk]) {
      const m = song?.title ? this.findSong(song.title) : null;
      pk = m?.pack || 'ghwt';
    }
    return PACK_STYLES[pk] || PACK_STYLES.ghwt;
  }

  dismissRetro(atSongCount) {
    const c = Number(atSongCount || 0);
    this.dismissedRetroCount = c;
    try {
      localStorage.setItem('gh_dismissed_retro', String(c));
    } catch {}
  }

  showToast(msg, durationMs = 2600) {
    this.toastMsg = msg;
    if (this.#toastTimer) clearTimeout(this.#toastTimer);
    this.#toastTimer = setTimeout(() => {
      this.toastMsg = '';
    }, durationMs);
  }

  startTargetUpdating() {
    this.targetUpdating = true;
    if (this.#targetUpdatingTimer) clearTimeout(this.#targetUpdatingTimer);
    this.#targetUpdatingTimer = setTimeout(() => {
      this.targetUpdating = false;
    }, 8000);
  }

  stopTargetUpdating() {
    this.targetUpdating = false;
    if (this.#targetUpdatingTimer) {
      clearTimeout(this.#targetUpdatingTimer);
      this.#targetUpdatingTimer = null;
    }
  }

  triggerTargetFlair() {
    this.stopTargetUpdating();
    this.targetJustUpdated = false;
    if (this.#targetGlowTimer) clearTimeout(this.#targetGlowTimer);
    requestAnimationFrame(() => {
      this.targetJustUpdated = true;
      this.#targetGlowTimer = setTimeout(() => {
        this.targetJustUpdated = false;
      }, 4200);
    });
  }

  #checkTargetChanged(playlist) {
    const first = playlist?.[0];
    const nextKey = first ? `${normSongName(first.title)}::${first.recommended_level || ''}` : '';
    if (!this.#initialized) {
      this.#lastTargetKey = nextKey;
      return;
    }
    if (nextKey && nextKey !== this.#lastTargetKey) {
      this.#lastTargetKey = nextKey;
      this.triggerTargetFlair();
    }
  }

  #cleanLoc(s) {
    return typeof s === 'string' ? s.replace(/^\\+[a-z]/i, '').trim() : s;
  }

  #sanitizeStateStrings(st) {
    if (!st || typeof st !== 'object') return;
    const cleanObj = (o) => {
      if (!o || typeof o !== 'object') return;
      if (typeof o.title === 'string') o.title = this.#cleanLoc(o.title);
      if (typeof o.artist === 'string') o.artist = this.#cleanLoc(o.artist);
    };
    cleanObj(st.last_debrief);
    if (Array.isArray(st.history)) st.history.forEach(cleanObj);
    if (Array.isArray(st.playlist)) st.playlist.forEach(cleanObj);
  }

  applyNewState(newState) {
    if (!newState) return;
    this.#sanitizeStateStrings(newState);
    if (this.#prevSkills && newState.skills) {
      const deltas = {};
      for (const [k, v] of Object.entries(newState.skills)) {
        const diff = Number(v || 0) - Number(this.#prevSkills[k] || 0);
        if (Math.abs(diff) >= 0.05) deltas[k] = diff;
      }
      if (Object.keys(deltas).length) this.skillDeltas = deltas;
    }
    if (newState.skills) {
      this.#prevSkills = { ...newState.skills };
    }
    this.#syncCustomSongsIntoCatalog(newState);
    this.#checkTargetChanged(newState.playlist);
    this.appState = newState;
  }

  #syncCustomSongsIntoCatalog(st) {
    if (!this.#baseSongs.length) return;
    const customMap = st?.custom_dscores || {};
    const keys = Object.keys(customMap);
    if (!keys.length) {
      this.songs = this.#baseSongs;
      return;
    }
    const known = new Set(this.#baseSongs.map((s) => normSongName(s.title)));
    const extras = [];
    for (const k of keys) {
      const c = customMap[k];
      if (!c?.title || !c?.emhx) continue;
      if (known.has(normSongName(c.title))) continue;
      const top = c.emhx.Expert || c.emhx.Hard || c.emhx.Medium || c.emhx.Easy;
      if (!top) continue;
      extras.push({
        title: c.title,
        artist: c.artist || '',
        pack: 'custom',
        key: k,
        difficulty: top.D,
        tier: top.tier ?? 0,
        skills: [],
        emhx: c.emhx,
        isCustom: true
      });
    }
    this.songs = extras.length ? [...this.#baseSongs, ...extras] : this.#baseSongs;
  }

  async persistState(st) {
    const json = JSON.stringify(st);
    try {
      localStorage.setItem(LS_STATE_KEY, json);
    } catch {}
    try {
      await fetch(bridgeUrl('/api/local/state'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json
      });
    } catch {}
  }

  async init() {
    // 1. Load static catalog + base GHWT keys + local manifest version
    const [songsRes, keysRes, manRes] = await Promise.all([
      fetch('/songs.json').catch(() => null),
      fetch('/base_ghwt_keys.json').catch(() => null),
      fetch('/manifest.json').catch(() => null)
    ]);
    if (songsRes?.ok) {
      const data = await songsRes.json();
      this.#baseSongs = Array.isArray(data) ? data : data.songs || [];
      this.songs = this.#baseSongs;
    }
    if (keysRes?.ok) {
      this.baseGhwtKeys = await keysRes.json();
    }
    if (manRes?.ok) {
      const man = await manRes.json().catch(() => null);
      if (man?.version) this.appVersion = man.version;
    }

    // 2. Load player state from .asi local disk first, else localStorage, else fresh
    let loaded = null;
    try {
      const r = await fetch(bridgeUrl('/api/local/state'));
      if (r.ok) {
        const j = await r.json();
        if (j && Object.keys(j).length > 0 && Array.isArray(j.history)) {
          loaded = j;
        }
      }
    } catch {}
    if (!loaded) {
      try {
        const raw = localStorage.getItem(LS_STATE_KEY);
        if (raw) loaded = JSON.parse(raw);
      } catch {}
    }
    if (!loaded) {
      loaded = createInitialState(this.songs);
    }
    if (loaded.last_debrief && typeof loaded.last_debrief.weak_sections === 'string') {
      loaded.last_debrief.weak_sections = parseWeakSections(loaded.last_debrief.weak_sections);
    }
    for (const h of loaded.history || []) {
      if (typeof h.weak_sections === 'string') h.weak_sections = parseWeakSections(h.weak_sections);
    }
    loaded.d_level = computeDLevelSummary(loaded, this.songs);
    this.applyNewState(loaded);
    this.#initialized = true;

    // 3. Start polling the embedded .asi game bridge
    await this.pollLocalGame();
    this.#pollTimer = setInterval(() => this.pollLocalGame(), 1200);
  }

  jumpToHistoryRun(num) {
    this.pendingHistoryJump = Number(num);
    this.activeTab = 'history';
  }

  toggleAutoLog() {
    this.autoLogEnabled = !this.autoLogEnabled;
    try {
      localStorage.setItem('gh_autolog_enabled', this.autoLogEnabled ? '1' : '0');
    } catch {}
    this.showToast(this.autoLogEnabled ? '● AUTO-LOG ON' : '○ AUTO-LOG PAUSED', 2200);
  }

  async pollLocalGame() {
    try {
      const r = await fetch(bridgeUrl('/api/local/game'));
      if (!r.ok) {
        this.client = { online: false, status: 'offline', title: '', difficulty: '' };
        return;
      }
      const data = await r.json();
      const cleanLoc = (s) => String(s || '').replace(/^\\+[a-z]/i, '').trim();
      this.client = {
        online: true,
        asi_version: data.asi_version || null,
        status: data.status || 'idle',
        title: cleanLoc(data.title),
        artist: cleanLoc(data.artist),
        difficulty: capitalizeDiff(data.difficulty),
        part: data.part || 'guitar',
        catalog: Array.isArray(data.installed_songs) ? data.installed_songs : this.installedSongs
      };
      if (Array.isArray(data.installed_songs) && data.installed_songs.length !== this.installedSongs.length) {
        this.installedSongs = data.installed_songs;
      }
      if (data.update) {
        this.updateInfo = data.update;
      }

      // Handle Remote Play acks from GHWT:DE
      const ackId = Number(data.ack_cmd_id || 0);
      const ackStatus = data.ack_status || '';
      if (ackId > this.#lastAckCmdId && ackStatus) {
        this.#lastAckCmdId = ackId;
        this.remotePlay = { status: ackStatus, title: this.remotePlay.title, cmdId: ackId };
        if (this.#remotePlayTimer) clearTimeout(this.#remotePlayTimer);
        if (ackStatus === 'launching') {
          this.showToast(`🚀 LAUNCHING ${(this.remotePlay.title || 'SONG').toUpperCase()} ON GHWT:DE`);
        } else if (ackStatus === 'not_ready') {
          this.showToast('🎸 PRESS START ON YOUR GUITAR TO REACH MAIN MENU FIRST', 4000);
        } else if (ackStatus === 'busy') {
          this.showToast('⏳ FINISH OR EXIT THE CURRENT SONG FIRST');
        } else if (ackStatus === 'not_found') {
          this.showToast('⚠️ SONG NOT FOUND IN YOUR GHWT:DE INSTALL');
        }
        this.#remotePlayTimer = setTimeout(() => {
          this.remotePlay = { status: 'idle', title: '', cmdId: 0 };
        }, 3500);
      }

      // Auto-ingest any new runs captured by GHTrainingSubmitter.asi
      const runs = Array.isArray(data.recent_runs) ? data.recent_runs : [];
      if (runs.length) {
        this.#lastRecentRunIds = runs.map((x) => x.run_id).filter(Boolean);
      }
      if (runs.length && this.appState && !this.#ingesting) {
        const seen = new Set(this.appState.seen_run_ids || []);
        const fresh = runs.filter((x) => x.run_id && !seen.has(x.run_id));
        if (fresh.length && !this.autoLogEnabled) {
          // Mark runs as seen while Auto-Log is paused so they won't backfill when re-enabled
          const draft = JSON.parse(JSON.stringify(this.appState));
          draft.seen_run_ids = [...new Set([...(draft.seen_run_ids || []), ...fresh.map((x) => x.run_id)])].slice(-200);
          this.appState = draft;
          await this.persistState(draft);
        } else if (fresh.length) {
          this.#ingesting = true;
          try {
            for (const run of fresh) {
              const tot = Number(run.total_notes || 0);
              const hit = Number(run.notes_hit || 0);
              const sco = Number(run.score || 0);
              const bas = Number(run.base_score || 0);
              const exactAcc = tot > 0 ? Number(((hit / tot) * 100).toFixed(2)) : 0;
              const avgMult = bas > 0 && sco > 0 ? Number(Math.max(1.0, sco / bas).toFixed(2)) : null;
              const outcome = outcomeFromAutoRun(run);
              const cleanTitle = String(run.title || '').replace(/^\\+[a-z]/i, '').trim();
              const cleanArtist = String(run.artist || '').replace(/^\\+[a-z]/i, '').trim();
              this.startTargetUpdating();
              this.showToast(`🎸 AUTO-LOGGED: ${(cleanTitle || 'SONG').toUpperCase()} (${outcome})`);
              const nextState = await processLoggedRun(
                JSON.parse(JSON.stringify(this.appState)),
                {
                  title: cleanTitle,
                  artist: cleanArtist,
                  song_key: run.song_key || '',
                  difficulty_played: capitalizeDiff(run.difficulty),
                  outcome,
                  accuracy: Math.round(exactAcc),
                  exact_accuracy: exactAcc,
                  notes_hit: hit,
                  total_notes: tot,
                  note_streak: Number(run.best_streak || 0),
                  score: sco,
                  avg_multiplier: avgMult,
                  sp_hit: Number(run.sp_hit || 0),
                  sp_tot: Number(run.sp_tot || 0),
                  feel: '',
                  weak_sections: run.weak_sections || '',
                  auto_logged: true,
                  run_id: run.run_id
                },
                this.songs,
                this.installedSongs,
                this.baseGhwtKeys,
                {
                  onDecided: (decided) => this.applyNewState(decided)
                }
              );
              this.applyNewState(nextState);
              await this.persistState(nextState);
            }
          } catch (ingestErr) {
            console.error('Auto-run ingest error:', ingestErr);
            this.showToast(`⚠️ Auto-log error: ${ingestErr.message}`, 4000);
          } finally {
            this.stopTargetUpdating();
            this.#ingesting = false;
          }
        }
      }
    } catch {
      this.client = { online: false, status: 'offline', title: '', difficulty: '' };
    }
  }

  async playOnClient(song, difficulty = 'Hard', part = 'guitar') {
    if (!song?.title) return false;
    if (this.client?.status === 'booting') {
      this.showToast('🎸 PRESS START ON YOUR GUITAR TO REACH MAIN MENU FIRST', 4000);
      return false;
    }
    const songKey = resolveSongKeyForPlay(song, this.installedSongs, this.baseGhwtKeys) || song.key || 'title_lookup';
    if (this.#remotePlayTimer) clearTimeout(this.#remotePlayTimer);
    this.remotePlay = { status: 'sending', title: song.title, cmdId: 0 };
    try {
      const res = await fetch(bridgeUrl('/api/local/play'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          song_key: songKey,
          title: song.title,
          difficulty: (difficulty || song.recommended_level || 'Hard').toLowerCase(),
          part
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        this.remotePlay = { status: 'idle', title: '', cmdId: 0 };
        this.showToast(`⚠️ ${data.error || 'GHWT:DE NOT CONNECTED'}`, 3500);
        return false;
      }
      this.remotePlay = { status: 'queued', title: song.title, cmdId: data.id || 0 };
      this.#remotePlayTimer = setTimeout(() => {
        if (this.remotePlay.status === 'queued' || this.remotePlay.status === 'sending') {
          this.remotePlay = { status: 'idle', title: '', cmdId: 0 };
        }
      }, 15000);
      return true;
    } catch (err) {
      this.remotePlay = { status: 'idle', title: '', cmdId: 0 };
      this.showToast(`⚠️ Local bridge offline: ${err.message}`, 3500);
      return false;
    }
  }

  async apiPost(path, body, loadingLabel = 'UPDATING TELEMETRY...') {
    if (!this.appState) return false;
    this.loadingMsg = loadingLabel;
    try {
      const draft = JSON.parse(JSON.stringify(this.appState));

      if (path === '/api/packs') {
        draft.enabled_packs = body.enabled_packs || ['ghwt'];
        draft.d_level = computeDLevelSummary(draft, this.songs);
        this.applyNewState(draft);
        await this.persistState(draft);
        return true;
      }

      if (path === '/api/queue') {
        const next = queueSongManually(draft, this.songs, body || {});
        this.applyNewState(next);
        await this.persistState(next);
        return true;
      }

      if (path === '/api/new-session') {
        const next = await pickNextSongOnly(draft, this.songs, this.installedSongs, this.baseGhwtKeys);
        this.applyNewState(next);
        await this.persistState(next);
        return true;
      }

      if (path === '/api/focus-skill') {
        const next = await pickNextSongOnly(draft, this.songs, this.installedSongs, this.baseGhwtKeys, {
          focusSkill: body?.focus_skill
        });
        this.applyNewState(next);
        await this.persistState(next);
        return true;
      }

      if (path === '/api/feedback') {
        const next = await processLoggedRun(
          draft,
          body || {},
          this.songs,
          this.installedSongs,
          this.baseGhwtKeys,
          {
            onDecided: (decided) => {
              this.applyNewState(decided);
              if (getStoredApiKey()) this.loadingMsg = 'NEXT TARGET LOCKED — WRITING DEBRIEF...';
            }
          }
        );
        this.applyNewState(next);
        await this.persistState(next);
        return true;
      }

      // Patch notes/feel on an existing history run (/api/history/:num/feedback)
      const histMatch = path.match(/^\/api\/history\/(\d+)\/feedback$/);
      if (histMatch) {
        const num = Number(histMatch[1]);
        const idx = (draft.history || []).findIndex((h, i) => (h.song_number || i + 1) === num);
        if (idx >= 0) {
          if (body?.feel) draft.history[idx].feel = body.feel;
          if (body?.notes !== undefined) draft.history[idx].notes = body.notes;
          if (body?.wins) draft.history[idx].wins = body.wins;
          if (body?.struggles) draft.history[idx].struggles = body.struggles;
          if (draft.last_debrief?.song_number === num) {
            draft.last_debrief.feel = draft.history[idx].feel;
            draft.last_debrief.notes = draft.history[idx].notes;
            draft.last_debrief.wins = draft.history[idx].wins || [];
            draft.last_debrief.struggles = draft.history[idx].struggles || [];
            draft.last_debrief.has_feedback = true;
          }
          this.applyNewState(draft);
          await this.persistState(draft);
          this.showToast('✓ RUN FEEDBACK SAVED');
          return true;
        }
      }

      return false;
    } catch (err) {
      alert('Local engine error: ' + err.message);
      return false;
    } finally {
      this.loadingMsg = '';
    }
  }

  dismissUpdate() {
    if (this.updateInfo?.latest_version) {
      this.dismissedUpdateVer = this.updateInfo.latest_version;
    }
  }

  async checkForUpdatesNow() {
    if (this.checkingUpdates) return null;
    this.checkingUpdates = true;
    try {
      const res = await fetch(bridgeUrl('/api/local/check-update'), { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, message: `Check failed (HTTP ${res.status})` };
      }
      if (data.update) {
        this.updateInfo = data.update;
        this.dismissedUpdateVer = '';
      }
      if (data.update?.available) {
        return { ok: true, available: true, message: `Update v${data.update.latest_version} available!` };
      }
      return { ok: true, available: false, message: `Up to date (v${this.appVersion}).` };
    } catch (err) {
      return { ok: false, message: `Could not reach local mod: ${err.message}` };
    } finally {
      this.checkingUpdates = false;
    }
  }

  async applyLocalUpdate() {
    if (this.updatingAssets) return;
    if (this.updateInfo?.asi_update_required) {
      this.showToast(
        `This update requires GHTrainingSubmitter.asi v${this.updateInfo.min_asi_version}. Download the full mod release.`,
        5000
      );
      return;
    }
    this.updatingAssets = true;
    this.loadingMsg = 'DOWNLOADING UPDATED ASSETS...';
    try {
      const res = await fetch(bridgeUrl('/api/local/update'), { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (data.asi_update_required && this.updateInfo) {
          this.updateInfo = { ...this.updateInfo, asi_update_required: true };
        }
        this.showToast(`⚠️ Update blocked: ${data.error || `HTTP ${res.status}`}`, 5000);
        return;
      }
      this.showToast(`✓ UPDATED TO v${data.version} — RELOADING...`, 2000);
      setTimeout(() => location.reload(), 700);
    } catch (err) {
      this.showToast(`⚠️ Update error: ${err.message}`, 4000);
    } finally {
      this.updatingAssets = false;
      this.loadingMsg = '';
    }
  }

  async scanCustomDScores() {
    if (this.customScan.running) return;
    if (!this.client?.online) {
      this.customScan = { running: false, done: 0, total: 0, scored: 0, status: 'Launch GHWT:DE first to scan custom charts.' };
      return;
    }
    const known = new Set(this.#baseSongs.map((s) => normSongName(s.title)));
    const customMap = { ...(this.appState?.custom_dscores || {}) };
    const targets = (this.installedSongs || []).filter((item) => {
      const k = String(item?.song_key || item?.key || '').toLowerCase();
      const t = String(item?.title || '').trim();
      return k && t && !known.has(normSongName(t)) && !customMap[k];
    });

    if (!targets.length) {
      const existingCount = Object.keys(customMap).length;
      this.customScan = {
        running: false,
        done: 0,
        total: 0,
        scored: existingCount,
        status: existingCount
          ? `All custom charts scored (${existingCount} cached).`
          : 'No unscored custom songs found in DATA/MODS.'
      };
      return;
    }

    this.customScan = { running: true, done: 0, total: targets.length, scored: 0, status: `Scanning 0/${targets.length} custom charts...` };
    let newlyScored = 0;
    let notFound = 0;
    let parseFailed = 0;

    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      const key = String(item.song_key || item.key || '').toLowerCase();
      try {
        const res = await fetch(bridgeUrl(`/api/local/chart?key=${encodeURIComponent(key)}`));
        if (!res.ok) {
          notFound++;
        } else {
          const fmt = res.headers.get('X-Chart-Format') || 'pak';
          const buf = await res.arrayBuffer();
          const emhx = await scoreChartBuffer(buf, key, fmt);
          if (emhx) {
            customMap[key] = {
              title: item.title,
              artist: item.artist || '',
              emhx
            };
            newlyScored++;
          } else {
            parseFailed++;
          }
        }
      } catch {
        parseFailed++;
      }
      this.customScan = {
        running: true,
        done: i + 1,
        total: targets.length,
        scored: newlyScored,
        status: `Scanning ${i + 1}/${targets.length} (${newlyScored} scored)...`
      };
    }

    const draft = JSON.parse(JSON.stringify(this.appState || { history: [], retrospectives: [] }));
    draft.custom_dscores = customMap;
    this.#syncCustomSongsIntoCatalog(draft);
    draft.d_level = computeDLevelSummary(draft, this.songs);
    this.applyNewState(draft);
    await this.persistState(draft);

    const totalCached = Object.keys(customMap).length;
    const detail = [
      `${newlyScored} scored`,
      notFound ? `${notFound} chart file not found` : '',
      parseFailed ? `${parseFailed} unreadable` : ''
    ].filter(Boolean).join(' · ');
    this.customScan = {
      running: false,
      done: targets.length,
      total: targets.length,
      scored: totalCached,
      status: `✓ ${detail} (${totalCached} total cached for D-Level).`
    };
    this.showToast(`✓ SCORED ${newlyScored} CUSTOM CHARTS`);
  }

  async deleteHistoryRun(songNumber) {
    if (!this.appState) return false;
    const draft = JSON.parse(JSON.stringify(this.appState));
    const hist = draft.history || [];
    const idx = hist.findIndex((h, i) => (h.song_number || i + 1) === Number(songNumber));
    if (idx < 0) return false;
    const [removed] = hist.splice(idx, 1);
    if (removed?.run_id) {
      draft.seen_run_ids = [...new Set([...(draft.seen_run_ids || []), removed.run_id])].slice(-200);
    }
    draft.history = hist;
    if (draft.last_debrief?.song_number === Number(songNumber)) {
      const prev = hist.length ? hist[hist.length - 1] : null;
      draft.last_debrief = prev
        ? {
            song_number: prev.song_number || hist.length,
            title: prev.title,
            artist: prev.artist,
            pack: prev.pack,
            difficulty_played: prev.difficulty_played,
            outcome: prev.outcome,
            accuracy: prev.accuracy,
            exact_accuracy: prev.exact_accuracy ?? null,
            notes_hit: prev.notes_hit ?? null,
            total_notes: prev.total_notes ?? null,
            note_streak: prev.note_streak ?? null,
            avg_multiplier: prev.avg_multiplier ?? null,
            sp_hit: prev.sp_hit ?? null,
            sp_tot: prev.sp_tot ?? null,
            auto_logged: Boolean(prev.auto_logged),
            feel: prev.feel || '',
            wins: prev.wins || [],
            struggles: prev.struggles || [],
            notes: prev.notes || '',
            streak_signal: prev.streak_signal || '',
            logged_at: prev.logged_at || '',
            weak_sections: prev.weak_sections || [],
            has_feedback: Boolean(prev.notes || prev.struggles?.length || prev.wins?.length)
          }
        : null;
    }
    draft.d_level = computeDLevelSummary(draft, this.songs);
    this.applyNewState(draft);
    await this.persistState(draft);
    this.showToast(`🗑️ DELETED "${(removed?.title || 'RUN').toUpperCase()}"`);
    return true;
  }

  async startCalibration(startDiff = 'Hard') {
    if (!this.appState) return;
    const draft = JSON.parse(JSON.stringify(this.appState));
    const next = startCalibrationMode(draft, this.songs, this.installedSongs, this.baseGhwtKeys, startDiff);
    this.applyNewState(next);
    await this.persistState(next);
    this.settingsOpen = false;
    this.activeTab = 'upnext';
    this.showToast(`🎯 5-SONG CALIBRATION STARTED (${startDiff.toUpperCase()})`);
  }

  async cancelCalibration() {
    if (!this.appState) return;
    const draft = JSON.parse(JSON.stringify(this.appState));
    if (draft.calibration) draft.calibration.active = false;
    this.applyNewState(draft);
    await this.persistState(draft);
    this.showToast('Calibration cancelled');
  }

  exportStateJson() {
    if (!this.appState) return;
    const blob = new Blob([JSON.stringify(this.appState, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ghtraining_state.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  exportRunsCsv() {
    if (!this.appState) return;
    const csv = exportHistoryToCsv(this.appState.history || []);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ghtraining_runs.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async importStateJson(file) {
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.history)) {
      throw new Error('Invalid state.json (missing history array)');
    }
    parsed.d_level = computeDLevelSummary(parsed, this.songs);
    this.applyNewState(parsed);
    await this.persistState(parsed);
    this.showToast(`✓ IMPORTED ${parsed.history.length} RUNS`);
  }

  async importSavFile(file) {
    if (!file) return { ok: false, error: 'No file selected' };
    const buf = await file.arrayBuffer();
    const songIndex = buildSongKeyIndex(this.songs, this.baseGhwtKeys, this.client?.catalog || []);
    const res = parseWtdeSav(buf, songIndex);
    if (!res.ok) return res;

    const draft = JSON.parse(JSON.stringify(this.appState || { history: [], retrospectives: [] }));
    const hist = Array.isArray(draft.history) ? draft.history : [];
    const existingKeys = new Set(
      hist.map((h) => `${normSongName(h.title)}::${String(h.difficulty_played || '').toLowerCase()}`)
    );

    const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ');
    let added = 0;
    let skipped = 0;
    for (const r of res.records) {
      const k = `${normSongName(r.title)}::${String(r.difficulty_played || '').toLowerCase()}`;
      if (existingKeys.has(k)) {
        skipped++;
        continue;
      }
      existingKeys.add(k);
      hist.push({
        song_number: hist.length + 1,
        title: r.title,
        artist: r.artist,
        pack: r.pack,
        difficulty_played: r.difficulty_played,
        outcome: r.outcome,
        stars: r.stars,
        score: r.score,
        accuracy: r.accuracy,
        exact_accuracy: r.exact_accuracy,
        imported_from_sav: true,
        auto_logged: false,
        logged_at: nowIso
      });
      added++;
    }

    draft.history = hist;
    draft.d_level = computeDLevelSummary(draft, this.songs);
    this.applyNewState(draft);
    await this.persistState(draft);
    this.showToast(`✓ IMPORTED ${added} CHARTS FROM .SAV`);
    return {
      ok: true,
      added,
      skipped,
      fcCount: res.fcCount,
      matchedSongs: res.matchedSongs,
      unmatchedSongs: res.unmatchedSongs,
      totalSongsInSave: res.totalSongsInSave
    };
  }

  async generateRetro(blockSize = 5, userNote = '') {
    if (this.generatingRetro || !this.appState) return false;
    this.generatingRetro = true;
    this.loadingMsg = 'GENERATING AI RETROSPECTIVE...';
    try {
      const draft = JSON.parse(JSON.stringify(this.appState));
      const next = await generateRetroNow(draft, this.songs, { blockSize, userNote });
      this.applyNewState(next);
      await this.persistState(next);
      this.showToast('✓ RETROSPECTIVE GENERATED');
      return true;
    } catch (err) {
      this.showToast(`⚠️ Retro failed: ${err.message}`, 4500);
      return false;
    } finally {
      this.generatingRetro = false;
      this.loadingMsg = '';
    }
  }

  async deleteRetro(target) {
    if (!this.appState || !target) return false;
    const draft = JSON.parse(JSON.stringify(this.appState));
    const list = Array.isArray(draft.retrospectives) ? draft.retrospectives : [];
    const idx = list.findIndex(
      (r) =>
        (target.logged_at && r.logged_at === target.logged_at) ||
        (target.created_at && r.created_at === target.created_at) ||
        (r.at_song_count === target.at_song_count && r.summary === target.summary)
    );
    if (idx < 0) return false;
    list.splice(idx, 1);
    draft.retrospectives = list;
    this.applyNewState(draft);
    await this.persistState(draft);
    this.showToast('✓ RETRO DELETED');
    return true;
  }

  async resetState() {
    const prevSeen = Array.isArray(this.appState?.seen_run_ids) ? this.appState.seen_run_ids : [];
    const mergedSeen = [...new Set([...prevSeen, ...this.#lastRecentRunIds])].slice(-200);
    const fresh = createInitialState(this.songs);
    fresh.enabled_packs = [...(this.appState?.enabled_packs || this.enabledPacks || ['ghwt'])];
    fresh.target_difficulty = this.appState?.target_difficulty || 'Hard';
    fresh.seen_run_ids = mergedSeen;
    if (this.appState?.custom_dscores) {
      fresh.custom_dscores = JSON.parse(JSON.stringify(this.appState.custom_dscores));
    }
    fresh.d_level = computeDLevelSummary(fresh, this.songs);
    const next = await pickNextSongOnly(fresh, this.songs, this.installedSongs, this.baseGhwtKeys);
    this.applyNewState(next);
    await this.persistState(next);
    this.showToast('✓ STATE CLEARED');
  }
}

export const telemetry = new TelemetryStore();
