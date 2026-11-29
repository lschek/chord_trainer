# Chord Trainer

The original website opens at the site root. The installable layout is available
under `/app/` and shares the same chord, tuner, and audio code. Open the HTTPS
`/app/` address and follow your browser’s install or home screen option.
The website footer has steps for Safari on iPhone and iPad and Chrome on Android.

**Open the app: <https://lschek.github.io/chord_trainer/>**

A browser app for practising jazz chord tones and intonation on the double bass.
Pick a chord, play, and the app shows:

- **which note you are playing** (with octave),
- **whether it belongs to the chord** (the matching chord tone lights up, any octave),
- **how in tune it is** (−50 … +50 cents). The needle and cents reading are
  damped while you stay on the same note. The indicator goes green within
  ±8 displayed cents and stays green until the reading exceeds ±12 cents.

A chord tone can be out of tune and a wrong note can be perfectly in tune, so the two are
shown separately. A sustained chord and a metronome can play along. Use **wired
headphones** when they play, so the microphone hears only your bass.

## Using it

| Control | What it does |
|---|---|
| Root, quality | The chord: 12 roots and Major / Minor / Dim / Aug. |
| 6 / 7 / maj7 (Dim: ø7 / °7) | Optional extension on top of the triad; click again to remove it. It stays selected when you switch quality (C7 → Cm7 → Cø7). |
| **Microphone** | Pitch detection, chord-tone highlighting and tuner, using the system's default microphone. **Level** shows what it hears, **Boost** amplifies a quiet microphone (0 to +24 dB, saved per device), **Calibrate** corrects this device's pitch reading (see below). |
| **Play sound** | Sustained chord as a harmonic reference, with its own volume. |
| **Metronome** | Tempo 30–300 BPM (hold − / + to change faster), meter (2/4 … 7/8 or off) and volume. Beat 1 is accented; the dots show the current beat. In x/8 meters the BPM counts eighth notes. |
| A4 (top right) | Tuning reference for the tuner and the sound (default 440 Hz). |

**Catch the Chord** (in the menu at the top, `catch.html`) is a game mode. Build a list
under **Chords to practise** (pick a chord with the usual buttons, then **+ Add**; repeats
allowed) and press **Start game**. Every chord tone in every octave of the chosen range
(E1–G2, E1–D3 or E1–G4) is a target: hold it steadily in tune (±5, ±10 or ±15 ¢) for the
hold time (0.25–2 s) to catch it; sliding through a note does not count. Each target shows
where you landed on a small gauge scaled to the tolerance (the green window is always the
middle third), the big tuner shows what you are playing now in cents. **Test mic** checks
the microphone (level and tuner) without starting the game. When every note of a chord
is caught, the next chord moves up.

The settings box has two games, each with its own settings:

- **Catch all** (default): a chord stays until every note is caught (with **Hold**).
- **Walk**: each chord lasts **1, 2 or 4 bars** at the metronome's tempo and meter, then
  the next one comes. You walk in a chosen rhythm (**1 or 2 notes per bar, or every
  beat**). Each expected note is a dot at the top right and is rated by the note that
  *starts* near it: green = chord tone in tune, orange = out of tune, red = not in the
  chord, grey = missed. A note held through several dots only counts once; playing the
  same note again counts as a new note. Start game first plays one bar to count in. After
  the run, a summary rates the walk: score and stars, on time / out of tune / wrong /
  missed, each pass, each chord (the weakest marked) and whether you tend sharp or flat.

**Repeat** (next to the chord list) plays the sequence once, 2–4 times, or endlessly.

All settings are remembered in the browser.

Notes are shown at **sounding pitch** (C4 = middle C), so the open strings are E1, A1, D2
and G2; bass music is written an octave higher. Chord tones are spelled correctly
(G♯ in E7, F♭ in B♭m7♭5); other notes use sharps, or flats in flat keys and F.

### Calibration

If two devices disagree about the same note, calibrate each of them against one trusted
reference: choose the reference note (A by default), click **Calibrate** and play that
note steadily (any octave) from a tuning fork, a tone generator or an instrument tuned to
the A4 setting. The app measures how far off this device reads, shows it as **Offset**
and corrects all later readings by that amount. **Reset** removes the correction. The
offset is stored per device and only affects the tuner, not the sound.

### Microphone tips

- Check the **Level** meter after starting the microphone. Laptop and phone microphones
  pick up the low E (41 Hz) mostly through its overtones; detection still works, but a
  clip-on microphone near the bridge is steadier.
- The app uses the system's default microphone; on a computer, choose it in the browser's
  site settings. **iPhone / iPad:** with Bluetooth headphones such as AirPods, the default
  is their microphone, which is made for speech and hardly picks up the bass. Use wired
  headphones instead.
- **iPhone / iPad (Safari):** starting the microphone switches iOS to a recording mode,
  which briefly interrupts and slightly changes the sound that is playing. Start the
  microphone before the sound to avoid the interruption. The ring/silent switch mutes the
  sound and metronome.

## Running locally

Needs Python 3 (standard library only) and a current browser.

```sh
python3 server.py
```

This serves the app on <http://localhost:8000/> and opens it (`python3 server.py 8080`
for another port, `--no-browser` to not open a tab). The microphone only works on
`localhost` or HTTPS, so opening `index.html` from disk won't work.

- **Tests:** <http://localhost:8000/tests.html> checks chord spelling, note conversions,
  pitch detection on synthetic bass signals, calibration, metronome timing and chord
  playback.
- **No bass at hand:** <http://localhost:8000/?simulate=41.2> replaces the microphone
  with an inaudible test tone; `simulate(103.83)` in the browser console changes it.

## Code

Plain HTML, CSS and ES modules, no build step or dependencies. Only standard web APIs
(Web Audio, `getUserMedia`), no browser- or device-specific workarounds.

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page structure, layout and colours. |
| `src/app.js` | Wires everything together: settings, panels, audio start. |
| `src/settings.js` | All settings with their defaults, saved in `localStorage`. |
| `src/picker.js`, `src/display.js`, `src/ui.js` | Chord picker, the large display, small DOM helpers. |
| `src/chords.js` | Music theory: chord types, enharmonic spelling, MIDI/frequency helpers, voicing. |
| `src/pitch.js` | YIN pitch detector and note stabiliser (tuning constants in `DEFAULTS`). |
| `src/tuner.js` | Steady notes from raw readings, with the calibration offset. |
| `src/microphone.js` | Microphone input (system default). |
| `src/accompaniment.js` | The sustained chord ("Play sound"), with a replaceable sound engine (see `samples/README.md`). |
| `src/metronome.js` | Clicks scheduled on the Web Audio clock; meters and accents in `METERS`. |
| `server.py` | Minimal local file server. |
| `tests.html`, `tests.js` | Browser test page. |

**Adding a chord type:** add an entry to `CHORD_TYPES` in `src/chords.js` with its
`quality` and `ext`, plus any new interval in `INTERVALS`.
