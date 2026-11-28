// chords.js — music theory: note spelling, chord construction, MIDI/frequency helpers.
// Pure functions, no DOM or audio dependencies (tested in tests.html).

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11]; // pitch class of each natural letter

// The 12 selectable roots, spelled the way jazz musicians usually name them.
export const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// An interval = how many letter names up (degree steps) + how many semitones up.
// Both are needed to get enharmonically correct spelling (G# vs Ab).
export const INTERVALS = {
  '1':   { steps: 0, semis: 0,  label: 'Root' },
  'b3':  { steps: 2, semis: 3,  label: '♭3' },
  '3':   { steps: 2, semis: 4,  label: '3' },
  'b5':  { steps: 4, semis: 6,  label: '♭5' },
  '5':   { steps: 4, semis: 7,  label: '5' },
  '#5':  { steps: 4, semis: 8,  label: '♯5' },
  '6':   { steps: 5, semis: 9,  label: '6' },
  'bb7': { steps: 6, semis: 9,  label: '♭♭7' },
  'b7':  { steps: 6, semis: 10, label: '♭7' },
  '7':   { steps: 6, semis: 11, label: '7' },
};

// Chord qualities (first selector row). Each chord type belongs to one quality and
// adds an extension on top of it (second selector row).
export const QUALITIES = [
  { id: 'maj', name: 'Major' },
  { id: 'min', name: 'Minor' },
  { id: 'dim', name: 'Dim' },
  { id: 'aug', name: 'Aug' },
];

// Extensions, in display order ('triad' = no extension). `ext` ids are shared across
// qualities so the extension can be kept when switching quality (C7 -> Cm7 -> Cø7).
export const EXTENSIONS = ['triad', '6', '7', 'maj7', 'dim7'];

// Chord types. `suffix` is appended to the root to form the chord symbol,
// `extName` labels the extension button (triads have none).
// To add a chord type, add an entry here (and new intervals above if needed).
export const CHORD_TYPES = [
  { id: 'maj',     quality: 'maj', ext: 'triad',                   suffix: '',      intervals: ['1', '3', '5'] },
  { id: '6',       quality: 'maj', ext: '6',     extName: '6',     suffix: '6',     intervals: ['1', '3', '5', '6'] },
  { id: '7',       quality: 'maj', ext: '7',     extName: '7',     suffix: '7',     intervals: ['1', '3', '5', 'b7'] },
  { id: 'maj7',    quality: 'maj', ext: 'maj7',  extName: 'maj7',  suffix: 'maj7',  intervals: ['1', '3', '5', '7'] },
  { id: 'min',     quality: 'min', ext: 'triad',                   suffix: 'm',     intervals: ['1', 'b3', '5'] },
  { id: 'm6',      quality: 'min', ext: '6',     extName: '6',     suffix: 'm6',    intervals: ['1', 'b3', '5', '6'] },
  { id: 'm7',      quality: 'min', ext: '7',     extName: '7',     suffix: 'm7',    intervals: ['1', 'b3', '5', 'b7'] },
  { id: 'mMaj7',   quality: 'min', ext: 'maj7',  extName: 'maj7',  suffix: 'm(maj7)', intervals: ['1', 'b3', '5', '7'] },
  { id: 'dim',     quality: 'dim', ext: 'triad',                   suffix: '°',     intervals: ['1', 'b3', 'b5'] },
  { id: 'm7b5',    quality: 'dim', ext: '7',     extName: 'ø7',    suffix: 'm7♭5',  intervals: ['1', 'b3', 'b5', 'b7'] },
  { id: 'dim7',    quality: 'dim', ext: 'dim7',  extName: '°7',    suffix: '°7',    intervals: ['1', 'b3', 'b5', 'bb7'] },
  { id: 'aug',     quality: 'aug', ext: 'triad',                   suffix: '+',     intervals: ['1', '3', '#5'] },
  { id: 'aug7',    quality: 'aug', ext: '7',     extName: '7',     suffix: '+7',    intervals: ['1', '3', '#5', 'b7'] },
  { id: 'augMaj7', quality: 'aug', ext: 'maj7',  extName: 'maj7',  suffix: '+maj7', intervals: ['1', '3', '#5', '7'] },
];

/** Chord types of one quality, in extension order. */
export function typesForQuality(quality) {
  return CHORD_TYPES.filter((t) => t.quality === quality)
    .sort((a, b) => EXTENSIONS.indexOf(a.ext) - EXTENSIONS.indexOf(b.ext));
}

/**
 * Chord type for `quality`, keeping extension `ext` if that quality has it,
 * otherwise falling back to the closest one (dim7 <-> 7) or the triad.
 */
export function typeFor(quality, ext) {
  const types = typesForQuality(quality);
  const fallback = { dim7: '7', '6': 'triad', maj7: 'triad' }[ext];
  return types.find((t) => t.ext === ext) || types.find((t) => t.ext === fallback) || types[0];
}

const mod = (n, m) => ((n % m) + m) % m;

/** Parse an ASCII note name like "F#", "Bb", "Ebb" into {letterIndex, accidental, pc}. */
export function parseNote(name) {
  const letterIndex = LETTERS.indexOf(name[0].toUpperCase());
  if (letterIndex < 0) throw new Error(`Bad note name: ${name}`);
  let accidental = 0;
  for (const ch of name.slice(1)) {
    if (ch === '#') accidental += 1;
    else if (ch === 'b') accidental -= 1;
    else throw new Error(`Bad note name: ${name}`);
  }
  return { letterIndex, accidental, pc: mod(LETTER_PC[letterIndex] + accidental, 12) };
}

/** Build an ASCII note name from a letter index and accidental (-2..+2). */
function spell(letterIndex, accidental) {
  const acc = accidental > 0 ? '#'.repeat(accidental) : 'b'.repeat(-accidental);
  return LETTERS[letterIndex] + acc;
}

/** Note name `intervalId` above `rootName`, spelled correctly. */
export function transpose(rootName, intervalId) {
  const root = parseNote(rootName);
  const iv = INTERVALS[intervalId];
  const letterIndex = (root.letterIndex + iv.steps) % 7;
  const targetPc = mod(root.pc + iv.semis, 12);
  let accidental = mod(targetPc - LETTER_PC[letterIndex], 12);
  if (accidental > 6) accidental -= 12; // e.g. 11 -> -1
  return spell(letterIndex, accidental);
}

export function getChordType(id) {
  const t = CHORD_TYPES.find((c) => c.id === id);
  if (!t) throw new Error(`Unknown chord type: ${id}`);
  return t;
}

/**
 * Build a chord: returns { symbol, root, type, tones: [{name, pc, interval, label, semis}] }.
 * Names are ASCII ('#', 'b'); use pretty() for display.
 */
export function buildChord(rootName, typeId) {
  const type = getChordType(typeId);
  const tones = type.intervals.map((iv) => {
    const name = transpose(rootName, iv);
    return {
      name,
      pc: parseNote(name).pc,
      interval: iv,
      label: INTERVALS[iv].label,
      semis: INTERVALS[iv].semis,
    };
  });
  return { root: rootName, type, symbol: rootName + type.suffix, tones };
}

/** Replace ASCII accidentals with musical symbols for display. */
export function pretty(name) {
  return name.replace(/b/g, '♭').replace(/#/g, '♯');
}

// ---------- pitch / MIDI helpers ----------

/** Fractional MIDI number for a frequency, given the A4 reference. */
export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Deviation in cents (-600 … +600) of a fractional MIDI number from the nearest note
 * with pitch class `pc` (0 = C … 11 = B), in any octave.
 */
export function centsFromPitchClass(midi, pc) {
  return (mod(midi - pc + 6, 12) - 6) * 100;
}

/** Nearest semitone and deviation in cents (-50..+50). */
export function analyzeFrequency(freq, a4 = 440) {
  const exact = freqToMidi(freq, a4);
  const midi = Math.round(exact);
  return { midi, cents: (exact - midi) * 100, pc: mod(midi, 12) };
}

// Fallback spelling for notes that are not chord tones.
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Default name for a pitch class; uses flats for flat roots (and F), sharps otherwise. */
export function defaultName(pc, rootName = 'C') {
  const useFlats = rootName.includes('b') || rootName === 'F';
  return (useFlats ? FLAT_NAMES : SHARP_NAMES)[mod(pc, 12)];
}

/**
 * Octave number (scientific pitch notation, C4 = MIDI 60) for a MIDI note spelled
 * with `name`. Handles edge cases such as Cb4 = MIDI 59 and B#3 = MIDI 60.
 */
export function octaveFor(midi, name) {
  const n = parseNote(name);
  return Math.round((midi - LETTER_PC[n.letterIndex] - n.accidental) / 12) - 1;
}

/**
 * Fixed accompaniment voicing, transposed with the root: the root between A2 and G#3,
 * the remaining chord tones one octave above it. Returns MIDI note numbers.
 */
export function voicing(chord) {
  const rootPc = parseNote(chord.root).pc;
  const rootMidi = 45 + mod(rootPc - 9, 12); // A2 (45) .. G#3 (56)
  return chord.tones.map((t, i) => (i === 0 ? rootMidi : rootMidi + 12 + t.semis));
}

/** Find the chord tone matching a pitch class (octave-independent), or null. */
export function findChordTone(chord, pc) {
  return chord.tones.find((t) => t.pc === mod(pc, 12)) || null;
}
