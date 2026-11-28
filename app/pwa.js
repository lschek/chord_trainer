const dialogs = [
  [document.getElementById('open-chords'), document.getElementById('chord-menu')],
  [document.getElementById('open-settings'), document.getElementById('practice-settings')],
];

for (const [button, dialog] of dialogs) {
  button.addEventListener('click', () => dialog.showModal());
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

const mic = document.getElementById('mic-btn');
const membership = document.getElementById('membership');
const micStatus = document.getElementById('mic-status');
const micError = document.getElementById('app-mic-error');
const panelControls = [
  { button: document.getElementById('tap-sound'), setting: document.getElementById('sound-btn'),
    hint: document.getElementById('sound-hint'), off: 'Tap to play chord', on: 'Tap to stop chord' },
  { button: document.getElementById('tap-mic'), setting: mic },
];
for (const { button, setting, hint, off, on } of panelControls) {
  const sync = () => {
    const active = setting.getAttribute('aria-pressed') === 'true';
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-disabled', String(setting.disabled));
    if (hint) hint.textContent = active ? on : off;
    if (setting === mic && !active) {
      membership.textContent = setting.disabled ? 'Starting microphone…' : 'Tap to start microphone';
    }
  };
  button.addEventListener('click', () => {
    if (!setting.disabled) setting.click();
  });
  new MutationObserver(sync).observe(setting, { attributeFilter: ['aria-pressed', 'disabled'] });
  sync();
}
new MutationObserver(() => {
  const message = micStatus.textContent;
  micError.textContent = /unavailable|disconnected/i.test(message) ? message : '';
}).observe(micStatus, { childList: true, characterData: true, subtree: true });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.warn('Offline mode is unavailable:', error);
  });
}
