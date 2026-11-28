# Double Bass Chord Trainer

A small browser app for practising jazz chord tones and intonation on the double bass.
Pick a chord, play notes on the bass, and the app shows:

- **which note you are playing** (with octave),
- **whether it belongs to the chord** (the matching chord tone lights up, any octave),
- **how in tune it is** (−50 … +50 cents, ±5 cents counts as in tune).

Chord membership and intonation are shown separately: a chord tone can be out of tune,
and a wrong note can be perfectly in tune.

An optional sustained chord (soft organ-like pad) plays as a harmonic reference.
The metronome can run independently of the chord and microphone.

## Requirements

- Python 3 (standard library only, used just to serve the files)
- A current desktop browser: Firefox or Chrome/Chromium
- A microphone; **headphones** for the accompaniment, so the chord does not leak into the
  microphone and confuse the pitch detection

No Node.js, no packages, no internet connection needed.

## Running

```sh
cd double_bass_app
python3 server.py          # on Windows: python server.py
```

This opens <http://localhost:8000/> in your browser (pass a port number to use another
one, e.g. `python3 server.py 8080`; add `--no-browser` to skip opening a tab).
Click **Start microphone** and allow microphone access when the browser asks.

Microphone access only works on `localhost` or HTTPS — opening `index.html` directly from
disk will not work (ES modules and microphone both need the server).

### Microphone troubleshooting

- Check the input device name and level meter after starting the microphone. If
  the meter stays empty while you play, check the browser's microphone permission
  and your system's input device and gain.
- Laptop and webcam microphones capture the low E string (41 Hz) mostly through its
  overtones. Detection still works (the algorithm looks at periodicity, not just the
  fundamental), but a USB or clip-on microphone near the bridge gives steadier results.
- Try the microphone on its own first. Use headphones when playing the chord or
  metronome so the microphone primarily hears your bass.

## Using it

| Control | What it does |
|---|---|
| Root / type buttons | Select the chord. It stays active until you pick another. |
| Start microphone | Live pitch detection, chord tone highlighting and tuner. |
| Play chord | Starts/stops the sustained accompaniment (fades in and out). |
| Start metronome / BPM | Starts/stops the click. Adjust the tempo from 30 to 300 BPM. |
| Volume | Accompaniment volume. |
| A4 | Tuning reference (default 440 Hz), used for detection and accompaniment. |

Settings (chord, volume, BPM, A4) are remembered in the browser.

Notes are shown at **sounding pitch** in scientific notation (C4 = middle C), so the open
strings are E1, A1, D2 and G2 (bass music is written an octave higher).

Chord tones use correct enharmonic spelling (G♯ in E7, F♭ in B♭m7♭5, A♭♭ and C♭♭ in
D♭dim7). Notes outside the chord use sharps, or flats when the root is a flat key or F.

## Testing

With the server running, open <http://localhost:8000/tests.html>. It checks:

- spelling of all 96 chords (12 roots × 8 types) plus hand-checked examples,
- note/octave/cents conversions and the accompaniment voicing,
- pitch detection on synthetic signals (open strings up to G4, at 44.1 and 48 kHz, pure
  sine, sawtooth, weak fundamental, decaying "pizzicato" with noise, detuned by +12 and
  −23 cents) — each must be the right note within 1.5 cents,
- silence and noise are rejected; the note stabiliser ignores single-frame glitches.

To try the full UI without a bass, open <http://localhost:8000/?simulate=41.2>: the
microphone button then feeds an internal (inaudible) test tone into the detector. In the
browser console, `simulate(103.83)` changes its frequency.

## How it works

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Single-screen layout, large type for reading from a distance. |
| `app.js` | UI wiring: chord selection, microphone loop, tuner, controls. |
| `chords.js` | Music theory: interval arithmetic, enharmonic spelling, MIDI/frequency helpers, accompaniment voicing. No DOM or audio code. |
| `pitch.js` | YIN pitch detector and note stabiliser. |
| `audio.js` | Accompaniment with a replaceable sound engine. |
| `metronome.js` | Metronome clicks scheduled on the Web Audio clock. |
| `server.py` | Minimal static file server (forces correct MIME types). |
| `tests.html`, `tests.js` | Browser test page. |
| `samples/` | Reserved for a future sampled instrument. |

**Pitch detection.** The microphone signal is band-limited (30 Hz – 1.2 kHz), the last
4096 samples at 48 kHz (~85 ms, enough for several cycles of the low E) are decimated to ~22 kHz
and analysed with YIN about 30 times per second. Quiet and aperiodic frames are ignored.
Because a bass often has a weak fundamental, a check catches YIN's typical "octave too
high" error. A stabiliser then requires a new note to appear in 3 consecutive frames,
keeps the current note for small deviations (hysteresis), median-smooths the frequency
and holds the note for 300 ms after the sound stops. Tuning constants are at the top of
`pitch.js` (`DEFAULTS`) and in `NoteStabilizer`.

**Accompaniment.** `Accompaniment` (in `audio.js`) handles start/stop, volume and
crossfades between chords. The sound itself comes from an *engine* object with one method,
`createVoice(ctx, frequencies, destination)`, returning a voice with `fadeIn()` and
`fadeOut()`. The current engine (`organPadEngine`) is a synthesised placeholder. To use
samples, write a new engine with the same interface (see `samples/README.md`) and pass it
to `new Accompaniment(ctx, { engine })` in `app.js`.

The voicing is fixed and transposed with the root: root between A2 and G♯3, the other
chord tones an octave above it (`voicing()` in `chords.js`).

**Adding a chord type:** add an entry to `CHORD_TYPES` in `chords.js` (and any new interval
to `INTERVALS`).
