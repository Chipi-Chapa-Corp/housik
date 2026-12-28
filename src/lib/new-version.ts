import { updated } from '$app/state';

/** No taps, typing or saving for this long, so that nobody is in the middle of something. */
const QUIET_MS = 3000;
/** Keeps a page from loading again and again if the server never gives it the new version. */
const MIN_OPEN_MS = 60_000;
const USES = ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'wheel', 'scroll'] as const;

type TextField = HTMLInputElement | HTMLTextAreaElement;

function isTextField(target: EventTarget | null): target is TextField {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !/^(checkbox|radio|file|range)$/.test(target.type))
  );
}

/**
 * A page that stays open after a deploy keeps running its old code on new data. This loads it
 * again once there is a new version and nothing can get lost: no window is open, nothing is typed
 * or being saved. SvelteKit looks for a new version when someone returns to the page or saves.
 */
export function followNewVersions(): () => void {
  let lastUse = -Infinity;
  let saving = 0;
  const typed = new Set<TextField>();
  const used = () => (lastUse = performance.now());
  const noteTyping = (event: Event) => {
    used();
    if (isTextField(event.target)) typed.add(event.target);
  };

  const send = window.fetch;
  const countedSend: typeof fetch = async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (method.toUpperCase() === 'GET') return send(input, init);
    saving += 1;
    try {
      return await send(input, init);
    } finally {
      saving -= 1;
      used();
    }
  };
  window.fetch = countedSend;

  function canReload(): boolean {
    for (const field of typed) if (!field.isConnected || !field.value) typed.delete(field);
    const now = performance.now();
    return (
      now > MIN_OPEN_MS &&
      now - lastUse > QUIET_MS &&
      saving === 0 &&
      typed.size === 0 &&
      !isTextField(document.activeElement) &&
      !document.querySelector('dialog[open]')
    );
  }
  const timer = setInterval(() => {
    if (updated.current && navigator.onLine && canReload()) location.reload();
  }, 250);

  for (const use of USES) window.addEventListener(use, used, { capture: true, passive: true });
  window.addEventListener('input', noteTyping, true);
  return () => {
    clearInterval(timer);
    if (window.fetch === countedSend) window.fetch = send;
    for (const use of USES) window.removeEventListener(use, used, { capture: true });
    window.removeEventListener('input', noteTyping, true);
  };
}
