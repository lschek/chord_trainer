// ui.js — small DOM helpers shared by the panels.

export const $ = (id) => document.getElementById(id);

/**
 * Fill `container` with one button per item ({ label, value }) and return a function
 * that refreshes which buttons are shown as selected (using `isSelected(value)`).
 * By default the buttons behave as radio buttons. With `toggle`, they are on/off
 * buttons and `onPick` decides what clicking an already selected one does.
 */
export function choiceGroup(container, items, { isSelected, onPick, toggle = false }) {
  const attr = toggle ? 'aria-pressed' : 'aria-checked';
  container.replaceChildren(...items.map(({ label, value }) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (!toggle) b.setAttribute('role', 'radio');
    b.textContent = label;
    b.dataset.value = value;
    b.addEventListener('click', () => onPick(value));
    return b;
  }));
  const refresh = () => {
    for (const b of container.children) b.setAttribute(attr, String(isSelected(b.dataset.value)));
  };
  refresh();
  return refresh;
}

/** Run `action` on press, and repeatedly while the button is held down. */
export function holdRepeat(button, action) {
  let timer = null;
  const release = () => {
    clearTimeout(timer);
    clearInterval(timer);
    timer = null;
  };
  button.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    action();
    timer = setTimeout(() => { timer = setInterval(action, 70); }, 400);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, release);
  }
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      action();
    }
  });
}

/** Show an on/off button's state. */
export function setPressed(button, on) {
  button.setAttribute('aria-pressed', String(on));
}
