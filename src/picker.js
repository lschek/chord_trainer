// picker.js — chord selection: root, quality and an optional extension.

import { ROOTS, QUALITIES, pretty, getChordType, typesForQuality, typeFor } from './chords.js';
import { choiceGroup } from './ui.js';

/**
 * Build the picker in the three container elements. `onPick(root, typeId)` is called
 * when the user picks something; the returned show(root, typeId) displays a selection.
 */
export function createChordPicker({ roots, qualities, extensions }, onPick) {
  let root = null;
  let type = null;
  const quality = () => (type ? getChordType(type).quality : null);

  const refreshRoots = choiceGroup(roots, ROOTS.map((r) => ({ label: pretty(r), value: r })), {
    isSelected: (v) => v === root,
    onPick: (v) => onPick(v, type),
  });

  // Switching quality keeps the extension where possible (C7 -> Cm7 -> Cø7).
  const refreshQualities = choiceGroup(qualities, QUALITIES.map((q) => ({ label: q.name, value: q.id })), {
    isSelected: (v) => v === quality(),
    onPick: (v) => onPick(root, typeFor(v, getChordType(type).ext).id),
  });

  // The extensions (6, 7, maj7 …) depend on the quality, so this row is rebuilt when
  // the quality changes. None selected = plain triad; clicking the active one removes it.
  let shownQuality = null;
  let refreshExtensions = () => {};
  function buildExtensions() {
    const q = quality();
    const items = typesForQuality(q)
      .filter((t) => t.ext !== 'triad')
      .map((t) => ({ label: t.extName, value: t.id }));
    refreshExtensions = choiceGroup(extensions, items, {
      toggle: true,
      isSelected: (v) => v === type,
      onPick: (v) => onPick(root, v === type ? typeFor(q, 'triad').id : v),
    });
    shownQuality = q;
  }

  return function show(newRoot, newType) {
    root = newRoot;
    type = newType;
    if (quality() !== shownQuality) buildExtensions();
    refreshRoots();
    refreshQualities();
    refreshExtensions();
  };
}
