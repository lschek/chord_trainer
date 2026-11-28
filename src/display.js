// display.js — the large display: selected chord, detected note and tuner.

import { pretty, findChordTone, defaultName, octaveFor } from './chords.js';
import { $ } from './ui.js';

const ENTER_IN_TUNE_CENTS = 8;
const LEAVE_IN_TUNE_CENTS = 12;
const CENTS_SMOOTHING = 0.28;

let chord = null;
let shownKey; // what the note area shows now, to skip redundant DOM updates
let tunerMidi = null;
let displayedCents = 0;
let inTune = false;

/** Show the selected chord: symbol and chord tones with their intervals. */
export function showChord(newChord) {
  chord = newChord;
  $('chord-symbol').textContent = pretty(chord.root) + chord.type.suffix;
  $('tones').replaceChildren(...chord.tones.map((t) => {
    const el = document.createElement('div');
    el.className = t.semis === 0 ? 'tone root' : 'tone';
    el.dataset.pc = t.pc;
    el.innerHTML = `<span class="note">${pretty(t.name)}</span><span class="interval">${t.label}</span>`;
    return el;
  }));
  shownKey = undefined; // redraw the detected note against the new chord
}

/**
 * Show the detected note ({ midi, cents, freq }) or, for null, an empty display
 * that says whether the microphone is listening.
 */
export function showNote(note, listening) {
  if (!note) {
    tunerMidi = null;
    inTune = false;
    showIdle(listening);
    return;
  }

  // Chord membership (octave-independent, nearest semitone)
  const pc = ((note.midi % 12) + 12) % 12;
  const tone = findChordTone(chord, pc);
  const name = tone ? tone.name : defaultName(pc, chord.root);
  const key = `${note.midi}|${name}`;
  if (key !== shownKey) {
    shownKey = key;
    $('detected-note').innerHTML = `${pretty(name)}<span class="octave">${octaveFor(note.midi, name)}</span>`;
    $('detected-note').className = 'detected-note';
    $('membership').textContent = tone ? `chord tone · ${tone.label}` : 'not in chord';
    $('membership').className = 'membership ' + (tone ? 'in-chord' : 'outside');
    highlightTone(tone ? pc : null);
  }

  // Intonation (independent of chord membership)
  if (note.midi !== tunerMidi) {
    tunerMidi = note.midi;
    displayedCents = note.cents;
    inTune = false;
  } else {
    displayedCents += CENTS_SMOOTHING * (note.cents - displayedCents);
  }
  const magnitude = Math.round(Math.abs(displayedCents));
  inTune = magnitude <= (inTune ? LEAVE_IN_TUNE_CENTS : ENTER_IN_TUNE_CENTS);
  const needle = $('needle');
  needle.style.left = `${50 + Math.max(-50, Math.min(50, displayedCents))}%`;
  needle.className = 'tuner-needle visible' + (inTune ? ' in-tune' : '');
  const sign = magnitude === 0 ? '±' : displayedCents < 0 ? '−' : '+';
  const verdict = inTune ? 'in tune' : displayedCents > 0 ? 'sharp' : 'flat';
  $('cents').textContent = `${sign}${magnitude} ¢  ·  ${verdict}`;
  $('cents').className = 'cents ' + (inTune ? 'in-tune' : 'off');
  $('freq').textContent = `${note.freq.toFixed(1)} Hz`;
}

function showIdle(listening) {
  const key = listening ? 'listening' : 'idle';
  if (shownKey === key) return;
  shownKey = key;
  $('detected-note').textContent = '–';
  $('detected-note').className = 'detected-note idle';
  $('membership').textContent = listening ? 'listening…' : '';
  $('membership').className = 'membership';
  $('needle').className = 'tuner-needle';
  $('cents').textContent = '';
  $('cents').className = 'cents';
  $('freq').textContent = '';
  highlightTone(null);
}

function highlightTone(pc) {
  for (const el of $('tones').children) el.classList.toggle('active', Number(el.dataset.pc) === pc);
}
