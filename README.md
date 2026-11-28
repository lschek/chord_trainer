# Bass Chord Trainer

**Open the app: <https://lschek.github.io/chord_trainer/>**

A browser app for practising jazz chord tones and intonation on the double bass.
Pick a chord, play, and the app shows:

- **which note you are playing** (with octave),
- **whether it belongs to the chord** (the matching chord tone lights up, any octave),
- **how in tune it is** (−50 … +50 cents; ±5 cents counts as in tune).

A chord tone can be out of tune and a wrong note can be perfectly in tune, so the two are
shown separately. A sustained chord and a metronome can play along.

Works on desktop and phone. Use **headphones** when the chord or metronome is playing, so
the microphone hears only your bass.

## Using it

| Control | What it does |
|---|---|
| Root | The 12 roots, spelled as jazz musicians usually name them (D♭, E♭, F♯, A♭, B♭). |
| Major / Minor / Dim / Aug | Chord quality. |
| 6 / 7 / maj7 (Dim: ø7 / °7) | Optional extension on top of the triad. Tap again to remove it. It stays selected when you switch quality (C7 → Cm7 → Cø7). |
| Microphone | Pitch detection, chord-tone highlighting and tuner. |
| Chord | Sustained chord as a harmonic reference. |
| Metronome | Starts the click and opens its settings: tempo (30–300 BPM, hold − / + to change faster) and meter (2/4, 3/4, 4/4, 5/4, 6/8, 7/8 or off). Beat 1 is accented and the dots show the current beat. In x/8 meters the BPM counts eighth notes. |
| Chord volume, A4 | Accompaniment volume and tuning reference (default 440 Hz). |

All settings are remembered in the browser.

Notes are shown at **sounding pitch** (C4 = middle C), so the open strings are E1, A1, D2
and G2. Bass music is written an octave higher. Chord tones are spelled correctly
(G♯ in E7, F♭ in B♭m7♭5); other notes use sharps, or flats in flat keys and F.

**Microphone tips:** check the input level meter after starting the microphone. Laptop and
phone microphones pick up the low E (41 Hz) mostly through its overtones. Detection still
works, but a clip-on microphone near the bridge is steadier.

## Running locally

Needs Python 3 (standard library only) and a current browser.

```sh
python3 server.py
```

This serves the app on <http://localhost:8000/> and opens it (`python3 server.py 8080`
for another port, `--no-browser` to not open a tab). The microphone only works on
`localhost` or HTTPS, so opening `index.html` from disk won't work.

- **Tests:** <http://localhost:8000/tests.html> checks the spelling of all chords, note
  conversions, and pitch detection on synthetic bass signals.
- **No bass at hand:** <http://localhost:8000/?simulate=41.2> replaces the microphone
  with an inaudible test tone; `simulate(103.83)` in the console changes it.

## Code

Plain HTML, CSS and ES modules, no build step or dependencies.

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Layout. Phone: controls docked at the bottom. Desktop: controls on the left, display on the right. |
| `app.js` | UI wiring: chord selection, microphone loop, tuner, controls. |
| `chords.js` | Music theory: chord types, enharmonic spelling, MIDI/frequency helpers, accompaniment voicing. |
| `pitch.js` | YIN pitch detector and note stabiliser (tuning constants in `DEFAULTS`). |
| `audio.js` | Accompaniment with a replaceable sound engine (see `samples/README.md`). |
| `metronome.js` | Clicks scheduled on the Web Audio clock; meters and accents in `METERS`. |
| `server.py` | Minimal local file server. |
| `tests.html`, `tests.js` | Browser test page. |

**Adding a chord type:** add an entry to `CHORD_TYPES` in `chords.js` with its `quality`
and `ext`, plus any new interval in `INTERVALS`.
