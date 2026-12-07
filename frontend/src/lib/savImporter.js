// Client-side GHWT:DE .sav parser supporting:
// 1. GHWTDESaveFile.bt (GlobalTag[] + WrittenBuffer — active GHWT:DE .sav format)
// 2. WTDESav.bt (legacy SongEntry/SongInstrument/SongScore table)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[i] = c >>> 0;
  }
  return t;
})();

export function qbKey(str) {
  const s = String(str || '').toLowerCase();
  let crc = 0xffffffff;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code > 127) continue;
    crc = CRC_TABLE[(crc ^ code) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

const GUITAR_KEY = qbKey('guitar');
const TR_PERCENT100_KEY = 0x5b37f1f6;
const DIFF_LIST = [
  { key: 'easy', label: 'Easy' },
  { key: 'medium', label: 'Medium' },
  { key: 'hard', label: 'Hard' },
  { key: 'expert', label: 'Expert' }
];
const DIFF_NAMES = ['Easy', 'Medium', 'Hard', 'Expert', 'Beginner'];

export function buildSongKeyIndex(songs, baseGhwtKeys, clientCatalog) {
  const bySongKey = new Map();
  const byTagId = new Map();
  const seenKeys = new Set();

  const registerKey = (keyStr, songObj) => {
    if (!keyStr || !songObj) return;
    const clean = String(keyStr).toLowerCase().trim();
    if (!clean) return;
    const sk = qbKey(clean);
    if (!bySongKey.has(sk)) bySongKey.set(sk, songObj);
    if (seenKeys.has(clean)) return;
    seenKeys.add(clean);
    for (const d of DIFF_LIST) {
      const tagHash = qbKey(`${clean}guitar${d.key}`);
      if (!byTagId.has(tagHash)) {
        byTagId.set(tagHash, { song: songObj, difficulty: d.label, songKey: clean });
      }
    }
  };

  const byNormTitle = new Map();
  for (const s of songs || []) {
    const norm = String(s.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm && !byNormTitle.has(norm)) byNormTitle.set(norm, s);
  }

  for (const [title, key] of Object.entries(baseGhwtKeys || {})) {
    const norm = String(title).toLowerCase().replace(/[^a-z0-9]/g, '');
    const song = byNormTitle.get(norm) || { title, artist: '', pack: 'ghwt' };
    registerKey(key, song);
  }

  for (const item of clientCatalog || []) {
    if (!item?.key) continue;
    const norm = String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const song = byNormTitle.get(norm) || {
      title: item.title || item.key,
      artist: item.artist || '',
      pack: 'mod'
    };
    registerKey(item.key, song);
  }

  for (const s of songs || []) {
    if (s.key) registerKey(s.key, s);
    const slug = String(s.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (slug) registerKey(slug, s);
  }

  return { bySongKey, byTagId };
}

function parseWrittenBuffer(bytes, start, length) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, length);
  let pos = 0;
  let bestscore = 0;
  let beststars = 0;
  let percent100 = 0;
  let trPercent100 = 0;
  let goldstar = 0;

  while (pos < length) {
    const t = view.getUint8(pos++);
    if (t === 0) break;

    const hasComp = (t & 0x80) !== 0;
    const vtype = t & 0x7f;
    let compId = -1;
    let qbId = 0;

    if (hasComp) {
      if (pos >= length) break;
      compId = view.getUint8(pos++);
    } else {
      if (pos + 4 > length) break;
      qbId = view.getUint32(pos, true);
      pos += 4;
    }

    let numVal = null;
    if (vtype === 0x01) {
      if (pos + 4 > length) break;
      numVal = view.getInt32(pos, true);
      pos += 4;
    } else if (vtype === 0x02) {
      if (pos + 4 > length) break;
      pos += 4;
    } else if (vtype === 0x03) {
      while (pos < length && view.getUint8(pos) !== 0) pos++;
      if (pos < length) pos++;
    } else if (vtype === 0x04) {
      while (pos + 2 <= length) {
        const ch = view.getUint16(pos, true);
        pos += 2;
        if (ch === 0) break;
      }
    } else if (vtype === 0x05) {
      pos += 8;
    } else if (vtype === 0x06) {
      pos += 12;
    } else if (vtype === 0x0c) {
      if (pos + 3 > length) break;
      const et = view.getUint8(pos);
      const cnt = view.getUint16(pos + 1, true);
      pos += 3;
      for (let i = 0; i < cnt; i++) {
        if (et === 0x01 || et === 0x02 || et === 0x0d) {
          pos += 4;
        } else if (et === 0x10) {
          pos += 1;
        } else if (et === 0x11) {
          pos += 2;
        } else if (et === 0x04) {
          while (pos + 2 <= length) {
            const ch = view.getUint16(pos, true);
            pos += 2;
            if (ch === 0) break;
          }
        } else {
          return { bestscore, beststars, percent100, trPercent100, goldstar };
        }
        if (pos > length) return { bestscore, beststars, percent100, trPercent100, goldstar };
      }
    } else if (vtype === 0x0d) {
      pos += 4;
    } else if (vtype === 0x10) {
      if (pos >= length) break;
      numVal = view.getInt8(pos++);
    } else if (vtype === 0x11) {
      if (pos + 2 > length) break;
      numVal = view.getInt16(pos, true);
      pos += 2;
    } else if (vtype === 0x12) {
      numVal = 0;
    } else if (vtype === 0x13) {
      numVal = 1;
    } else {
      break;
    }

    if (numVal !== null) {
      if (hasComp) {
        if (compId === 0xcd) bestscore = numVal;
        else if (compId === 0xce) beststars = numVal;
        else if (compId === 0xcf) percent100 = numVal;
        else if (compId === 0xcc) goldstar = numVal;
      } else if (qbId === TR_PERCENT100_KEY) {
        trPercent100 = numVal;
      }
    }
  }

  return { bestscore, beststars, percent100, trPercent100, goldstar };
}

function tryParseGlobalTagsSav(buffer, index) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const byteLen = buffer.byteLength;
  if (byteLen < 16) return null;

  const version = view.getUint32(0, true);
  const numTags = view.getUint32(4, true);
  if (numTags === 0 || numTags > 250000) return null;

  let off = 8;
  const tagOffsets = [];
  for (let i = 0; i < numTags; i++) {
    if (off + 8 > byteLen) return null;
    const tid = view.getUint32(off, true);
    const tsz = view.getUint32(off + 4, true);
    off += 8;
    if (off + tsz > byteLen) return null;
    tagOffsets.push([tid, off, tsz]);
    off += tsz;
  }
  if (off !== byteLen) return null;

  const records = [];
  let totalPlayedTags = 0;
  let matchedSongs = 0;
  let unmatchedSongs = 0;
  let fcCount = 0;

  for (let i = 0; i < tagOffsets.length; i++) {
    const [tid, start, tsz] = tagOffsets[i];
    if (tsz < 16) continue;
    const parsed = parseWrittenBuffer(bytes, start, tsz);
    if (parsed.bestscore <= 0 && parsed.beststars <= 0) continue;

    totalPlayedTags++;
    const hit = index.byTagId.get(tid);
    if (!hit) {
      unmatchedSongs++;
      continue;
    }

    matchedSongs++;
    const isFC = parsed.percent100 === 1 || parsed.trPercent100 === 1;
    if (isFC) fcCount++;
    const stars = Math.min(5, Math.max(1, parsed.beststars || (isFC ? 5 : 3)));

    records.push({
      title: hit.song.title,
      artist: hit.song.artist || '',
      pack: hit.song.pack || 'ghwt',
      difficulty_played: hit.difficulty,
      stars,
      score: parsed.bestscore,
      isFC,
      goldstar: parsed.goldstar === 1,
      exact_accuracy: isFC ? 100 : null,
      accuracy: isFC ? 100 : null,
      outcome: isFC ? '5 Stars (FC)' : `${stars} Stars`
    });
  }

  return {
    ok: true,
    format: 'GHWTDESaveFile',
    version,
    totalSongsInSave: totalPlayedTags,
    matchedSongs,
    unmatchedSongs,
    fcCount,
    records
  };
}

function readWideString(view, offset, maxLen) {
  if (offset + 4 > maxLen) throw new Error('EOF reading WideString length');
  const len = view.getUint32(offset, true);
  let pos = offset + 4;
  if (len > 4096) throw new Error('Invalid WideString length');
  const chars = [];
  while (pos + 2 <= maxLen) {
    const code = view.getUint16(pos, true);
    pos += 2;
    if (code === 0) break;
    chars.push(String.fromCharCode(code));
    if (chars.length > 4096) break;
  }
  return { text: chars.join(''), nextOffset: pos };
}

export function parseWtdeSav(buffer, songIndex) {
  const globalRes = tryParseGlobalTagsSav(buffer, songIndex);
  if (globalRes) return globalRes;

  const view = new DataView(buffer);
  const byteLen = buffer.byteLength;
  if (byteLen < 8) {
    return { ok: false, error: 'File too small to be a GHWT:DE .sav file.' };
  }

  const version = view.getUint32(0, true);
  const numSongs = view.getUint32(4, true);
  if (numSongs === 0 || numSongs > 50000) {
    return {
      ok: false,
      error: `Unrecognized .sav header (version=${version}, count=${numSongs}).`
    };
  }

  let off = 8;
  const records = [];
  let matchedSongs = 0;
  let unmatchedSongs = 0;
  let fcCount = 0;

  try {
    for (let s = 0; s < numSongs; s++) {
      if (off + 8 > byteLen) break;
      const songId = view.getUint32(off, true);
      const numInstruments = view.getUint32(off + 4, true);
      off += 8;
      if (numInstruments > 16) throw new Error(`Invalid instrument count (${numInstruments})`);

      const songMeta = songIndex.bySongKey.get(songId) || null;
      if (songMeta) matchedSongs++;
      else unmatchedSongs++;

      for (let inst = 0; inst < numInstruments; inst++) {
        if (off + 8 > byteLen) throw new Error('EOF reading instrument header');
        const instId = view.getUint32(off, true);
        const numDiffs = view.getUint32(off + 4, true);
        off += 8;
        if (numDiffs > 10) throw new Error(`Invalid difficulty count (${numDiffs})`);

        for (let d = 0; d < numDiffs; d++) {
          if (off + 4 > byteLen) throw new Error('EOF reading maxScores');
          const maxScores = view.getInt32(off, true);
          off += 4;
          if (maxScores < 0 || maxScores > 64) throw new Error(`Invalid maxScores (${maxScores})`);

          for (let m = 0; m < maxScores; m++) {
            const ws = readWideString(view, off, byteLen);
            off = ws.nextOffset;
          }
          off += maxScores * 4 * 2;
          if (off + 20 > byteLen) throw new Error('EOF reading SongScore body');

          const bestscore = view.getInt32(off, true);
          const beststars = view.getInt32(off + 4, true);
          const trPercent100 = view.getUint8(off + 8);
          const goldstar = view.getUint8(off + 9);
          const stars = view.getInt32(off + 10, true);
          const score = view.getInt32(off + 14, true);
          const percent100 = view.getUint8(off + 18);
          off += 20;

          if (instId !== GUITAR_KEY) continue;
          const diffName = DIFF_NAMES[d] || 'Hard';
          if (diffName === 'Beginner') continue;

          const topScore = Math.max(bestscore, score);
          const topStars = Math.max(beststars, stars);
          const isFC = percent100 === 1 || trPercent100 === 1;
          if (topScore <= 0 && topStars <= 0 && !isFC) continue;
          if (isFC) fcCount++;

          if (songMeta) {
            records.push({
              title: songMeta.title,
              artist: songMeta.artist || '',
              pack: songMeta.pack || 'ghwt',
              difficulty_played: diffName,
              stars: Math.min(5, Math.max(1, topStars || (isFC ? 5 : 3))),
              score: topScore,
              isFC,
              goldstar: goldstar === 1,
              exact_accuracy: isFC ? 100 : null,
              accuracy: isFC ? 100 : null,
              outcome: isFC ? '5 Stars (FC)' : `${Math.min(5, Math.max(1, topStars || 3))} Stars`
            });
          }
        }
      }
    }
  } catch (err) {
    return { ok: false, error: `Could not parse .sav (${err.message}).` };
  }

  return {
    ok: true,
    format: 'WTDESav',
    version,
    totalSongsInSave: numSongs,
    matchedSongs,
    unmatchedSongs,
    fcCount,
    records
  };
}
