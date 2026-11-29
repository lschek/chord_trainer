# Chord Trainer

A browser app for practising chord tones and intonation on the double bass:
<https://lschek.github.io/chord_trainer/>

It has two parts:

- **Chord Trainer:** pick a chord and play. The app shows which note you play (with
  octave), whether it is in the chord, and how far it is from being in tune (in cents).
  A sustained chord and a metronome can play along.
- **Catch the Chord** (game, in preview): <https://lschek.github.io/chord_trainer/preview/catch.html>

## Status

- Made and tested for use on a computer.
- On phones the layout is not optimised yet. An installable version for the home screen is
  at <https://lschek.github.io/chord_trainer/app/>. On iPhone / iPad, using the microphone
  and playing sound at the same time causes problems (see below).
- The game is only in the preview and only tested on a computer.

## Chord Trainer

- **Chord:** 12 roots; major, minor, diminished or augmented; optionally 6, 7 or maj7
  (ø7 and °7 for diminished).
- **Microphone:** uses the system's default microphone. **Level** shows the input,
  **Boost** amplifies a quiet microphone, **Calibrate** corrects a device that reads notes
  slightly off (play a trusted reference note, e.g. an A from a tuning fork).
- **Play sound:** a sustained chord as a reference.
- **Metronome:** 30–300 BPM, meters 2/4 to 7/8.
- **A4:** tuning reference, 440 Hz by default.

Notes are shown at sounding pitch (open strings E1, A1, D2, G2). Settings are saved in the
browser.

## Catch the Chord (preview)

Make a list of chords and press **Start game**. Two games:

- **Catch all:** every chord tone in every octave of the chosen range is a target. A
  target is caught when you hold the note steadily within the tolerance for the hold
  time. Each target shows where your last attempt landed. When all targets of a chord are
  caught, the next chord follows. No time limit.
- **Walk:** each chord lasts one bar at the metronome tempo, after a one-bar count-in. You
  choose how many notes to play per bar (1, 2 or every beat). Each expected note is rated
  by the note that starts closest to it: chord tone in tune, chord tone out of tune, not
  in the chord, or missed. After the run a summary lists every note played and the overall
  result.

The list of chords can be played once, 2–4 times or in a loop. Optionally the chord sound
and the metronome play along.

## Notes

- Use wired headphones when the chord or metronome plays, so the microphone hears only the
  bass.
- Laptop and phone microphones pick up the low strings mainly through their overtones; a
  microphone near the bridge works more reliably.
- iPhone / iPad:
  - With Bluetooth headphones (e.g. AirPods) iOS uses their microphone, which hardly picks
    up the bass. Use wired headphones.
  - Starting the microphone briefly interrupts and changes sound that is already playing.
  - The ring/silent switch mutes the sound and the metronome.

## Development

Plain HTML, CSS and ES modules, no build step and no dependencies. Run locally with
Python 3:

```sh
python3 server.py
```

This serves the app on <http://localhost:8000/> (`python3 server.py 8080` for another port,
`--no-browser` to not open a tab). The microphone only works on `localhost` or HTTPS.

- Tests: <http://localhost:8000/tests.html>
- Without a bass: <http://localhost:8000/?simulate=41.2> replaces the microphone with a
  test tone; `simulate(103.83)` in the browser console changes it.
- The code is in `src/`; each file starts with a short description.
- `main` is published at the site root, the `catch-game` branch under `/preview/`
  (`.github/workflows/pages.yml`).
