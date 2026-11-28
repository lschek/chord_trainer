# samples/

Empty for now — the accompaniment uses a synthesised organ-like pad (`organPadEngine`
in `../src/accompaniment.js`).

## Plan for a sampled instrument (Rhodes / soft organ)

1. Add a few sustained samples, e.g. one every minor third from A2 to C6
   (`A2.ogg`, `C3.ogg`, `Eb3.ogg`, …), with a loop region in the sustain part
   (needed so a chord can be held indefinitely).
2. Write a `sampleEngine` in `src/accompaniment.js` with the same interface as `organPadEngine`:
   - load and decode the files once (`fetch` + `ctx.decodeAudioData`),
   - for each frequency, pick the nearest sample and set
     `playbackRate = targetFreq / sampleFreq`,
   - use `AudioBufferSourceNode` with `loop = true`, `loopStart`, `loopEnd`,
   - `fadeIn` / `fadeOut` fade a gain node, and `fadeOut` stops the sources afterwards.
3. In `src/app.js`, pass it: `new Accompaniment(ctx, { engine: sampleEngine })`.

Use only samples you are allowed to redistribute (e.g. CC0 recordings), and note their
source and licence here.
