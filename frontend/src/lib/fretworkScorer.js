// Staycation44 Fretwork v3 5-Fret Guitar D-Score engine + GHWT:DE .pak.xen / .mid.qb.xen parser.
// Formula ported directly from github.com/Staycation44/fretwork (MIT):
//   D = (N + V) * COV * STAM

import { qbKey } from './savImporter.js';

const WINDOW_MS = 1000;
const STEP_MS = 250;
const BASE_D = 7.101;
const LN_INC = 0.1792;
const T_REF = 230.0;
const S_STAM = 0.2;

const POPCOUNT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = 0;
  for (let b = i; b; b &= b - 1) c++;
  POPCOUNT[i] = c;
}

export function calcTier(D) {
  if (!Number.isFinite(D) || D < BASE_D) return 0;
  return Math.floor(Math.log(D / BASE_D) / LN_INC) + 1;
}

function lowerBound(arr, target) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function computeFretworkDScore(timesMs, lanesMask) {
  const n = timesMs.length;
  if (n < 5) return null;

  // Sort stably by timestamp if out of order
  let times = timesMs;
  let masks = lanesMask;
  let sorted = true;
  for (let i = 1; i < n; i++) {
    if (times[i] < times[i - 1]) {
      sorted = false;
      break;
    }
  }
  if (!sorted) {
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
    times = new Float64Array(n);
    masks = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      times[i] = timesMs[idx[i]];
      masks[i] = lanesMask[idx[i]];
    }
  }

  const endMs = times[n - 1];
  const durS = endMs / 1000.0;
  if (durS <= 0) return null;

  // Per-note fret variability (max of lanes added or removed vs previous note)
  const changes = new Uint8Array(n);
  changes[0] = POPCOUNT[masks[0]];
  let totalChanges = changes[0];
  for (let i = 1; i < n; i++) {
    const prev = masks[i - 1];
    const curr = masks[i];
    const removed = POPCOUNT[prev & ~curr & 0xff];
    const added = POPCOUNT[curr & ~prev & 0xff];
    const v = removed > added ? removed : added;
    changes[i] = v;
    totalChanges += v;
  }

  // Prefix sums for O(log N) windowed sums
  const prefN = new Float64Array(n + 1);
  const prefV = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefN[i + 1] = prefN[i] + 1;
    prefV[i + 1] = prefV[i] + changes[i];
  }

  const gridLen = Math.floor(endMs / STEP_MS) + 1;
  const windowS = WINDOW_MS / 1000.0;
  const activeNPS = [];
  const activeVPS = [];
  let pNPS = 0;
  let pVPS = 0;

  for (let g = 0; g < gridLen; g++) {
    const start = g * STEP_MS;
    const l = lowerBound(times, start);
    const r = lowerBound(times, start + WINDOW_MS);
    const nps = (prefN[r] - prefN[l]) / windowS;
    const vps = (prefV[r] - prefV[l]) / windowS;
    if (nps > pNPS) pNPS = nps;
    if (vps > pVPS) pVPS = vps;
    if (nps > 0) {
      activeNPS.push(nps);
      activeVPS.push(vps);
    }
  }

  if (!activeNPS.length) return null;

  const stats = (arr) => {
    const sortedArr = arr.slice().sort((a, b) => a - b);
    const mid = sortedArr.length >>> 1;
    const med =
      sortedArr.length % 2 === 1
        ? sortedArr[mid]
        : (sortedArr[mid - 1] + sortedArr[mid]) / 2;
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i];
    const mean = sum / arr.length;
    let varSum = 0;
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / arr.length);
    return { med, std };
  };

  const aNPS = n / durS;
  const aVPS = totalChanges / durS;
  const nStats = stats(activeNPS);
  const vStats = stats(activeVPS);

  const epsN = aNPS * 0.05;
  const N = Math.cbrt((nStats.med + epsN) * aNPS * pNPS);
  const cvN = nStats.med + aNPS > 0 ? nStats.std / (nStats.med + aNPS) : 0;

  const epsV = aVPS * 0.05;
  const V = Math.cbrt((vStats.med + epsV) * aVPS * pVPS);
  const cvV = vStats.med + aVPS > 0 ? vStats.std / (vStats.med + aVPS) : 0;

  const COV = 1 + Math.sqrt(Math.max(0, cvN * cvV));
  const STAM = Math.pow(durS / T_REF, S_STAM);
  const D = (N + V) * COV * STAM;

  if (!Number.isFinite(D) || D <= 0) return null;
  return {
    D: Math.round(D * 100) / 100,
    notes: n,
    duration: Math.round(durS),
    tier: calcTier(D)
  };
}

// Extract QB payloads from an uncompressed GHWT .pak.xen archive (32-byte big-endian entries)
const PAK_END_KEYS = new Set([0xb524565f, 0x2cb3ef3b]); // 'last' / '.last'
const QB_EXT_KEY = qbKey('.qb');

function extractQbBuffersFromPak(buffer) {
  const view = new DataView(buffer);
  const byteLen = buffer.byteLength;
  const entries = [];
  let off = 0;
  while (off + 32 <= byteLen) {
    const extKey = view.getUint32(off, false);
    const dataOff = view.getUint32(off + 4, false);
    const dataSize = view.getUint32(off + 8, false);
    if (PAK_END_KEYS.has(extKey) || extKey === 0) break;
    if (dataSize > 0 && off + dataOff + dataSize <= byteLen) {
      entries.push({ extKey, absStart: off + dataOff, size: dataSize });
    }
    off += 32;
    if (entries.length > 256) break;
  }

  // Prefer .qb entries (usually the first/largest is the main song .mid.qb.xen)
  const qbs = entries
    .filter((e) => e.extKey === QB_EXT_KEY || e.size > 128)
    .sort((a, b) => b.size - a.size);

  return qbs.map((e) => buffer.slice(e.absStart, e.absStart + e.size));
}

// Decompress GHWT CHNK-compressed .pak.xen using browser-native DecompressionStream('deflate-raw')
async function maybeDecompressChnk(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 32 || view.getUint32(0, false) !== 0x43484e4b) {
    return buffer; // Not CHNK compressed
  }
  if (typeof DecompressionStream === 'undefined') return buffer;

  const chunks = [];
  let totalOut = 0;
  let off = 0;
  while (off + 28 <= buffer.byteLength) {
    if (view.getUint32(off, false) !== 0x43484e4b) break;
    const dataOff = view.getUint32(off + 4, false);
    const compLen = view.getUint32(off + 8, false);
    const nextOff = view.getUint32(off + 12, false);
    const nextLen = view.getUint32(off + 16, false);
    const uncompLen = view.getUint32(off + 20, false);
    const start = off + dataOff;
    if (start + compLen > buffer.byteLength) break;

    const slice = buffer.slice(start, start + compLen);
    if (compLen === 0 || compLen === uncompLen) {
      const u8 = new Uint8Array(slice);
      chunks.push(u8);
      totalOut += u8.byteLength;
    } else {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(new Uint8Array(slice));
      writer.close();
      const outBuf = await new Response(ds.readable).arrayBuffer();
      const u8 = new Uint8Array(outBuf);
      chunks.push(u8);
      totalOut += u8.byteLength;
    }
    if (nextOff === 0xffffffff || nextLen === 0) break;
    off += nextOff;
  }

  if (!chunks.length) return buffer;
  const merged = new Uint8Array(totalOut);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.byteLength;
  }
  return merged.buffer;
}

// Parse big-endian GHWT .mid.qb.xen for <songKey>_song_<diff> SectionArray integer pairs
function extractDifficultyTracksFromQb(buffer, songKey) {
  const view = new DataView(buffer);
  const byteLen = buffer.byteLength;
  if (byteLen < 48) return {};

  const keyLower = String(songKey || '').toLowerCase();
  const targetMap = new Map([
    [qbKey(`${keyLower}_song_easy`), 'Easy'],
    [qbKey(`${keyLower}_song_medium`), 'Medium'],
    [qbKey(`${keyLower}_song_hard`), 'Hard'],
    [qbKey(`${keyLower}_song_expert`), 'Expert']
  ]);

  const found = {};
  // Scan 4-byte aligned offsets for SectionArray header (0x00200C00 in GHWT, 0x000C0400 in GH3/legacy)
  for (let off = 28; off + 24 <= byteLen; off += 4) {
    const hdr = view.getUint32(off, false);
    if (hdr !== 0x00200c00 && hdr !== 0x000c0400) continue;
    const secId = view.getUint32(off + 4, false);
    const diffLabel = targetMap.get(secId);
    if (!diffLabel) continue;

    // SectionArray layout (big-endian):
    // +0: 0x00200C00 (type)
    // +4: secId (QBKey)
    // +8: fileId (QBKey)
    // +12: ptr to Array header (relative to start of QB buffer)
    const arrPtr = view.getUint32(off + 12, false);
    if (arrPtr < 28 || arrPtr + 12 > byteLen) continue;
    const arrType = view.getUint32(arrPtr, false);
    if (arrType !== 0x00010100 && arrType !== 0x00010101) continue; // ArrayInteger
    const count = view.getUint32(arrPtr + 4, false);
    if (count < 10 || count % 2 !== 0 || count > 200000) continue;

    const firstElemPtr = count === 1 ? arrPtr + 8 : view.getUint32(arrPtr + 8, false);
    if (firstElemPtr < 28 || firstElemPtr + count * 4 > byteLen) continue;

    const noteCount = count >>> 1;
    const times = new Float64Array(noteCount);
    const masks = new Uint8Array(noteCount);
    let valid = 0;
    for (let i = 0; i < noteCount; i++) {
      const tMs = view.getUint32(firstElemPtr + i * 8, false);
      const packed = view.getUint32(firstElemPtr + i * 8 + 4, false);
      const numA = (packed >>> 16) & 0xffff;
      const laneMask = (numA & 0x1f) | ((numA & 0x20) ? 0x80 : 0);
      if (laneMask === 0) continue;
      times[valid] = tMs;
      masks[valid] = laneMask;
      valid++;
    }
    if (valid >= 5) {
      found[diffLabel] = {
        times: times.subarray(0, valid),
        masks: masks.subarray(0, valid)
      };
    }
  }
  return found;
}

// Parse Clone Hero / Moonscraper notes.chart text format -> { Easy, Medium, Hard, Expert }
function extractDifficultyTracksFromChart(buffer) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer).replace(/^\uFEFF/, '');
  let resolution = 192;
  const tempoEvents = []; // { tick, bpm }
  const sectionNotes = { Easy: new Map(), Medium: new Map(), Hard: new Map(), Expert: new Map() };
  const sectionNameMap = {
    easysingle: 'Easy',
    mediumsingle: 'Medium',
    hardsingle: 'Hard',
    expertsingle: 'Expert'
  };

  let curSection = '';
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line === '{' || line === '}') continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      curSection = line.slice(1, -1).trim().toLowerCase();
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const lhs = line.slice(0, eq).trim();
    const rhs = line.slice(eq + 1).trim();

    if (curSection === 'song') {
      if (lhs.toLowerCase() === 'resolution') {
        const r = parseInt(rhs.replace(/"/g, ''), 10);
        if (r > 0) resolution = r;
      }
    } else if (curSection === 'synctrack') {
      const tick = parseInt(lhs, 10);
      const parts = rhs.split(/\s+/);
      if (Number.isFinite(tick) && parts[0] === 'B' && parts.length >= 2) {
        const milliBpm = parseInt(parts[1], 10);
        if (milliBpm > 0) tempoEvents.push({ tick, bpm: milliBpm / 1000.0 });
      }
    } else if (sectionNameMap[curSection]) {
      const diff = sectionNameMap[curSection];
      const tick = parseInt(lhs, 10);
      const parts = rhs.split(/\s+/);
      if (Number.isFinite(tick) && parts[0] === 'N' && parts.length >= 2) {
        const fret = parseInt(parts[1], 10);
        let bit = 0;
        if (fret >= 0 && fret <= 4) bit = 1 << fret;
        else if (fret === 7) bit = 0x80; // open note
        if (bit) {
          const m = sectionNotes[diff];
          m.set(tick, (m.get(tick) || 0) | bit);
        }
      }
    }
  }

  tempoEvents.sort((a, b) => a.tick - b.tick);
  if (!tempoEvents.length || tempoEvents[0].tick > 0) {
    tempoEvents.unshift({ tick: 0, bpm: 120.0 });
  }

  // Precompute cumulative ms at each tempo change
  const tempoMs = [{ tick: 0, ms: 0, bpm: tempoEvents[0].bpm }];
  for (let i = 1; i < tempoEvents.length; i++) {
    const prev = tempoMs[tempoMs.length - 1];
    const dtTicks = tempoEvents[i].tick - prev.tick;
    const msPerTick = 60000.0 / (prev.bpm * resolution);
    tempoMs.push({
      tick: tempoEvents[i].tick,
      ms: prev.ms + dtTicks * msPerTick,
      bpm: tempoEvents[i].bpm
    });
  }

  const tickToMs = (tick) => {
    let lo = 0;
    let hi = tempoMs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (tempoMs[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const seg = tempoMs[lo];
    return seg.ms + (tick - seg.tick) * (60000.0 / (seg.bpm * resolution));
  };

  const found = {};
  for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
    const m = sectionNotes[diff];
    if (m.size < 5) continue;
    const ticks = Array.from(m.keys()).sort((a, b) => a - b);
    const times = new Float64Array(ticks.length);
    const masks = new Uint8Array(ticks.length);
    for (let i = 0; i < ticks.length; i++) {
      times[i] = tickToMs(ticks[i]);
      masks[i] = m.get(ticks[i]);
    }
    found[diff] = { times, masks };
  }
  return found;
}

// Parse Standard MIDI File (notes.mid) for PART GUITAR -> { Easy, Medium, Hard, Expert }
function extractDifficultyTracksFromMid(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const len = buffer.byteLength;
  if (len < 14 || view.getUint32(0, false) !== 0x4d546864) return {}; // 'MThd'

  const hdrLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  if (division & 0x8000) return {}; // SMPTE not supported
  const tpq = division || 480;

  let off = 8 + hdrLen;
  const tempoEvents = []; // { tick, usPerBeat }
  const sectionNotes = { Easy: new Map(), Medium: new Map(), Hard: new Map(), Expert: new Map() };

  const readVlq = (posObj) => {
    let val = 0;
    for (let i = 0; i < 4 && posObj.p < len; i++) {
      const b = bytes[posObj.p++];
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  };

  for (let trk = 0; trk < numTracks && off + 8 <= len; trk++) {
    if (view.getUint32(off, false) !== 0x4d54726b) break; // 'MTrk'
    const trkLen = view.getUint32(off + 4, false);
    const trkEnd = Math.min(len, off + 8 + trkLen);
    const pos = { p: off + 8 };
    off = trkEnd;

    let tick = 0;
    let runningStatus = 0;
    let trackName = '';
    const tempNotes = []; // { tick, note }

    while (pos.p < trkEnd) {
      tick += readVlq(pos);
      if (pos.p >= trkEnd) break;
      let status = bytes[pos.p];
      if (status & 0x80) {
        pos.p++;
        if (status < 0xf0) runningStatus = status;
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        if (pos.p >= trkEnd) break;
        const metaType = bytes[pos.p++];
        const mLen = readVlq(pos);
        if (metaType === 0x03 && pos.p + mLen <= trkEnd) {
          trackName = new TextDecoder('latin1').decode(bytes.subarray(pos.p, pos.p + mLen)).trim().toUpperCase();
        } else if (metaType === 0x51 && mLen === 3 && pos.p + 3 <= trkEnd) {
          const us = (bytes[pos.p] << 16) | (bytes[pos.p + 1] << 8) | bytes[pos.p + 2];
          if (us > 0) tempoEvents.push({ tick, usPerBeat: us });
        }
        pos.p += mLen;
      } else if (status === 0xf0 || status === 0xf7) {
        const sLen = readVlq(pos);
        pos.p += sLen;
      } else {
        const type = status & 0xf0;
        const d1 = pos.p < trkEnd ? bytes[pos.p++] : 0;
        const d2 = (type !== 0xc0 && type !== 0xd0 && pos.p < trkEnd) ? bytes[pos.p++] : 0;
        if (type === 0x90 && d2 > 0) {
          tempNotes.push({ tick, note: d1 });
        }
      }
    }

    if (trackName === 'PART GUITAR' || trackName === 'T1 GEMS') {
      for (let i = 0; i < tempNotes.length; i++) {
        const { tick: t, note } = tempNotes[i];
        let diff = null;
        let bit = 0;
        if (note >= 60 && note <= 64) { diff = 'Easy'; bit = 1 << (note - 60); }
        else if (note >= 72 && note <= 76) { diff = 'Medium'; bit = 1 << (note - 72); }
        else if (note >= 84 && note <= 88) { diff = 'Hard'; bit = 1 << (note - 84); }
        else if (note >= 96 && note <= 100) { diff = 'Expert'; bit = 1 << (note - 96); }
        if (diff && bit) {
          const m = sectionNotes[diff];
          m.set(t, (m.get(t) || 0) | bit);
        }
      }
    }
  }

  tempoEvents.sort((a, b) => a.tick - b.tick);
  if (!tempoEvents.length || tempoEvents[0].tick > 0) {
    tempoEvents.unshift({ tick: 0, usPerBeat: 500000 });
  }
  const tempoMs = [{ tick: 0, ms: 0, usPerBeat: tempoEvents[0].usPerBeat }];
  for (let i = 1; i < tempoEvents.length; i++) {
    const prev = tempoMs[tempoMs.length - 1];
    const dtTicks = tempoEvents[i].tick - prev.tick;
    const msPerTick = prev.usPerBeat / (1000.0 * tpq);
    tempoMs.push({
      tick: tempoEvents[i].tick,
      ms: prev.ms + dtTicks * msPerTick,
      usPerBeat: tempoEvents[i].usPerBeat
    });
  }
  const tickToMs = (tick) => {
    let lo = 0;
    let hi = tempoMs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (tempoMs[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const seg = tempoMs[lo];
    return seg.ms + (tick - seg.tick) * (seg.usPerBeat / (1000.0 * tpq));
  };

  const found = {};
  for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
    const m = sectionNotes[diff];
    if (m.size < 5) continue;
    const ticks = Array.from(m.keys()).sort((a, b) => a - b);
    const times = new Float64Array(ticks.length);
    const masks = new Uint8Array(ticks.length);
    for (let i = 0; i < ticks.length; i++) {
      times[i] = tickToMs(ticks[i]);
      masks[i] = m.get(ticks[i]);
    }
    found[diff] = { times, masks };
  }
  return found;
}

export async function scoreChartBuffer(buffer, songKey, formatHint = 'pak') {
  if (formatHint === 'chart' || formatHint === 'mid') {
    const tracks =
      formatHint === 'chart'
        ? extractDifficultyTracksFromChart(buffer)
        : extractDifficultyTracksFromMid(buffer);
    const emhx = {};
    for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
      if (!tracks[diff]) continue;
      const scored = computeFretworkDScore(tracks[diff].times, tracks[diff].masks);
      if (scored) emhx[diff] = scored;
    }
    return Object.keys(emhx).length > 0 ? emhx : null;
  }

  const raw = await maybeDecompressChnk(buffer);
  const candidates = formatHint === 'qb' ? [raw] : [...extractQbBuffersFromPak(raw), raw];
  for (const qbBuf of candidates) {
    const tracks = extractDifficultyTracksFromQb(qbBuf, songKey);
    const emhx = {};
    for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
      if (!tracks[diff]) continue;
      const scored = computeFretworkDScore(tracks[diff].times, tracks[diff].masks);
      if (scored) emhx[diff] = scored;
    }
    if (Object.keys(emhx).length > 0) {
      return emhx;
    }
  }
  return null;
}
