export const DIFFICULTIES = ['Easy', 'Medium', 'Hard', 'Expert'];

export const FEEL_META = [
  { id: 'Too Easy', icon: '⚡' },
  { id: 'Just Right', icon: '🎯' },
  { id: 'Challenging', icon: '🔥' },
  { id: 'Too Hard', icon: '💀' }
];

export const PACK_LABELS = {
  ghwt: 'World Tour',
  ghm: 'Metallica',
  ghwor: 'Warriors of Rock',
  gh1: 'GH1',
  gh2: 'GH2',
  gh80s: 'Rocks 80s',
  gh3: 'GH3',
  gha: 'Aerosmith',
  ghsh: 'Smash Hits',
  gh5: 'GH5',
  ghvh: 'GH: Van Halen',
  bh: 'Band Hero',
  custom: 'Custom'
};

export const PACK_STYLES = {
  ghwt: { icon: '🌍', label: 'World Tour', color: '#fcd34d', bg: 'rgba(245,158,11,0.14)', border: 'rgba(245,158,11,0.45)' },
  ghm: { icon: '⚡', label: 'Metallica', color: '#f87171', bg: 'rgba(220,38,38,0.16)', border: 'rgba(239,68,68,0.5)' },
  ghwor: { icon: '🔥', label: 'Warriors of Rock', color: '#fb923c', bg: 'rgba(234,88,12,0.16)', border: 'rgba(249,115,22,0.5)' },
  gh1: { icon: '🎸', label: 'GH1', color: '#60a5fa', bg: 'rgba(37,99,235,0.16)', border: 'rgba(59,130,246,0.5)' },
  gh2: { icon: '🤘', label: 'GH2', color: '#c084fc', bg: 'rgba(147,51,234,0.16)', border: 'rgba(168,85,247,0.5)' },
  gh80s: { icon: '📼', label: 'Rocks 80s', color: '#f472b6', bg: 'rgba(219,39,119,0.16)', border: 'rgba(236,72,153,0.5)' },
  gh3: { icon: '😈', label: 'GH3', color: '#fca5a5', bg: 'rgba(185,28,28,0.18)', border: 'rgba(248,113,113,0.5)' },
  gha: { icon: '🪽', label: 'Aerosmith', color: '#fda4af', bg: 'rgba(225,29,72,0.15)', border: 'rgba(244,63,94,0.48)' },
  ghsh: { icon: '💥', label: 'Smash Hits', color: '#4ade80', bg: 'rgba(22,163,74,0.15)', border: 'rgba(34,197,94,0.48)' },
  gh5: { icon: '★', label: 'GH5', color: '#38bdf8', bg: 'rgba(2,132,199,0.16)', border: 'rgba(56,189,248,0.5)' },
  ghvh: { icon: '⚡', label: 'GH:VH', color: '#fef08a', bg: 'rgba(250,204,21,0.12)', border: 'rgba(250,204,21,0.34)' },
  bh: { icon: '🎤', label: 'Band Hero', color: '#5eead4', bg: 'rgba(20,184,166,0.12)', border: 'rgba(20,184,166,0.34)' },
  custom: { icon: '🎸', label: 'Custom', color: '#c4b5fd', bg: 'rgba(139,92,246,0.14)', border: 'rgba(139,92,246,0.38)' }
};

export const SKILL_TAG_PILLS = {
  'chord-changes': ['Fingers landed late on chords', 'Switching chords felt clunky'],
  'power-chords': ['Hand slid past the chord', 'Fingers lost spacing while sliding'],
  rhythm: ['Strumming drifted off the beat', 'Played slightly ahead of the song'],
  'steady-strumming': ['Up-down strumming felt uneven', 'Added an extra strum by mistake'],
  'basic-rhythm': ['Hit the start of phrases early', "Hands weren't quite in sync"],
  groove: ['Rushed the laid-back beat', 'Little misses kept resetting my streak'],
  syncopation: ['Tricky off-beat notes caught me', 'Strummed too early on weird beats'],
  'odd-time': ['Weird rhythm count threw me off', 'Sudden tempo change surprised me'],
  hopos: ['Glowing notes broke my streak', 'Panicked and strummed everything'],
  arpeggios: ['Missed the middle of fast rolls', 'Lifted my bottom finger too soon'],
  'tapping-hopos': ['Fingers fell behind fast glowing notes', "Pull-offs didn't register"],
  trills: ['Back-and-forth notes locked my hand', 'Fingers got tangled alternating'],
  'finger-independence': ['Back-and-forth pattern confused fingers', 'Ring or pinky finger felt slow'],
  riffs: ['Hand shifted position too late', 'Strummed before my finger pressed down'],
  'punk-riff': ['Strumming arm got tired', 'Dropped notes sliding chords'],
  solos: ['Panicked when the solo sped up', 'Solo was just faster than my fingers'],
  'fast-strumming': ["Couldn't tell how fast to strum", 'Wrist tensed up on fast bursts'],
  'alt-strumming': ['Up-strums felt off-time', 'Strummed one too many times at the end'],
  'orange-fret': ['Reaching Orange threw my hand off', 'Lost which button my fingers were on'],
  stamina: ['Forearm started burning late', 'Squeezed the neck too hard'],
  endurance: ['Slipped up near the end of the song', 'Tired hands broke my streak'],
  'single-notes': ['Let go of the button slightly early', 'Big jump between buttons missed']
};

export const TAG_GLOSSARY = {
  'clipped chord transitions': 'You hit one fret of a chord slightly before or after the other, or strummed before both fingers landed.',
  'late finger pre-shape': 'Your fingers moved into the next chord shape a split-second too late instead of forming it mid-air.',
  'slid past power chords': 'Your hand slid too far up or down the neck when jumping between 2-note power chords (e.g. G+Y to R+B).',
  '2-finger lock slipped': 'Your index + ring fingers lost their fixed spacing while sliding power chords across the neck.',
  'drifted off the beat': "Your strumming gradually sped up or slowed down relative to the song's pulse.",
  'rushed verse tempo': 'You strummed slightly ahead of the notes during a steady verse groove.',
  'alt-strum lost groove': 'Your up-down alternating strumming became uneven or fell out of sync with the note spacing.',
  'extra overstrums': 'You strummed an extra time between notes or after a phrase ended, breaking your 4x multiplier.',
  'rushed the downbeat': 'You hit the first note of a bar/phrase slightly too early.',
  'missed strum sync': "Your fret hand and strum hand weren't hitting at the exact same moment.",
  'rushed pocket timing': 'You played slightly ahead of a laid-back groove instead of sitting on the beat.',
  'broke 4x streak early': 'Small scattered misses kept resetting your multiplier before you could hold 4x.',
  'missed off-beat accents': "Notes landing between main beats (the 'and' counts) caught your strum hand off guard.",
  'rushed syncopated hits': 'You strummed on the straight beat instead of waiting for the delayed/off-beat note.',
  'lost meter count': 'An unusual time signature (like 5/4 or 7/8) threw off where the downbeat landed.',
  'tripped on time change': 'A sudden tempo or rhythm switch caught you still strumming the previous feel.',
  'hopo chain broke': 'You missed a glowing hammer-on/pull-off note and had to re-strum to recover the streak.',
  'panic-strummed hopos': 'You strummed glowing HOPO notes out of habit instead of letting your fret hand tap/pull them off.',
  'sweeping snake missed': 'A fast ascending/descending roll (e.g. G-R-Y-B-O) dropped a note in the middle.',
  'anchor finger lifted': 'During pull-offs (e.g. B→Y→R), you lifted your lower finger off the held fret instead of keeping it pinned down.',
  'lost anchor on taps': 'Your lowest fret finger lifted up during a fast HOPO/tap run, causing pull-offs not to register.',
  'fell behind fast hopos': "Your fret fingers couldn't keep up with the speed of a glowing HOPO run.",
  'trill speed locked up': 'Rapidly alternating between 2 adjacent frets (e.g. R-Y-R-Y) stalled or tensed up.',
  'fingers tangled on trills': 'Your fingers hit both frets at once or swapped order during a fast 2-note trill.',
  'zig-zag fretting slipped': 'Alternating back-and-forth patterns (like G-Y-R-B) tripped up finger independence.',
  'ring/pinky lagged': 'Your ring or pinky finger reacted slower than your index/middle fingers on Blue/Orange notes.',
  'main riff hand-shift lag': 'Shifting your whole hand between 1st position (G-R-Y-B) and 2nd position (R-Y-B-O) happened too late.',
  'fret-to-strum desync': 'You pressed the right fret, but your strum landed slightly before or after the finger pressed down.',
  'downstrum arm fatigue': 'Fast all-downstrumming tired out your strumming arm instead of switching to up-down alt-strumming.',
  'chord slides clipped': 'Sliding a chord shape up/down dropped the note during the move.',
  'choked inside solo': 'Tension or sight-reading panic caused misses during a fast guitar solo.',
  'solo speed overwhelmed': "The solo's note speed was simply faster than your fingers could cleanly track yet.",
  'rushed fast strums': 'You strummed faster than the actual note rate during a quick burst, causing overstrums.',
  'wrist tensed on bursts': 'Locking up your wrist/forearm during fast strumming killed control and speed.',
  'up-strum timing drifted': 'Your downstrums were on beat, but the upstrums in between landed early or late.',
  'overstrummed burst': 'You threw in an extra strum at the end of a fast strum burst, breaking your combo.',
  'stretched pinky on orange': 'You reached for Orange with your pinky from Green instead of shifting your index up to Red (2nd position).',
  'lost green/red position': 'After shifting up for Orange, you lost track of which fret your index finger was resting on.',
  'forearm fatigued late': 'Your fret or strum forearm got tired in the second half of the song.',
  'grip tensed up': 'Squeezing the guitar neck too hard slowed down finger movement and caused fatigue.',
  'faded in final third': 'Accuracy dropped near the end of a long song due to stamina or focus fatigue.',
  'stamina drop broke 4x': 'Tired hands caused late-song misses that broke your 4x multiplier.',
  'fret timing slightly early': 'You released or changed frets a split-second before strumming the note.',
  'missed string-skip': 'Jumping across non-adjacent frets (e.g. Green directly to Blue) missed the target fret.',
  'orange shift hesitation': 'Pausing briefly when shifting your hand up from Green to Red to reach Orange.',
  overstrummed: 'Strummed when no note was there, breaking your combo streak.',
  'lost rhythm': "Strum hand fell out of sync with the song's beat."
};

export function getTagTooltip(tag) {
  const low = (tag || '').toLowerCase().trim();
  if (TAG_GLOSSARY[low]) return TAG_GLOSSARY[low];
  if (low.includes('anchor')) return 'Anchoring = keeping your lower finger pinned on a lower fret while higher fingers tap/pull off above it.';
  if (low.includes('hopo') || low.includes('pull-off') || low.includes('tap')) return 'HOPO = glowing Hammer-On/Pull-Off note you hit by fretting without strumming (as long as your streak is active).';
  if (low.includes('orange') || low.includes('shift')) return 'Shifting your whole hand up 1 fret (index on Red = 2nd position) so your pinky hits Orange without stretching.';
  if (low.includes('overstrum')) return 'Strumming an extra time when no note is on the strikeline, resetting your 4x multiplier.';
  if (low.includes('alt-strum') || low.includes('strum')) return 'Alternating down-up strumming evenly in time with the notes.';
  if (low.includes('chord')) return 'Pressing 2 or 3 frets at the exact same instant before strumming.';
  if (low.includes('trill')) return 'Rapidly alternating back and forth between two adjacent frets (e.g. Red-Yellow-Red-Yellow).';
  if (low.includes('syncop') || low.includes('rhythm') || low.includes('tempo')) return "Timing your strums cleanly with off-beat notes or changes in the song's groove.";
  if (low.includes('solo')) return 'High-density single-note section requiring fast fretting and clean HOPO/strum transitions.';
  return 'Click if this happened during your run so the Coach can target it.';
}

export function normTagItem(t) {
  if (t && typeof t === 'object') {
    const lbl = String(t.label || '').trim();
    const kind = t.kind === 'win' ? 'win' : 'issue';
    const hint = String(t.hint || '').trim() || getTagTooltip(lbl);
    return { label: lbl, kind, hint };
  }
  const lbl = String(t || '').trim();
  return { label: lbl, kind: 'issue', hint: getTagTooltip(lbl) };
}

export function normSongName(s) {
  let raw = String(s || '')
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&amp;/gi, ' and ')
    .replace(/^\\+[a-z]/i, '')
    .trim()
    .toLowerCase();
  const isCoop = /\(\s*co[\s-]*op\s*\)/i.test(raw);
  const stripped = raw.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim() || raw;
  const conj = stripped.replace(/\s*&\s*/g, ' and ').replace(/\b'n'\b|\bn'\b|\b'n\b/g, ' and ');
  const base = conj.replace(/[^a-z0-9]+/g, '');
  return isCoop ? `${base}_coop` : base;
}
