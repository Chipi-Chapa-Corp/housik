type Theme = 'light' | 'dark';

const STORAGE_KEY = 'housik-theme';

function resolveInitial(): Theme {
  if (typeof document === 'undefined') return 'light';
  const preset = document.documentElement.dataset.theme;
  if (preset === 'dark' || preset === 'light') return preset;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* Storage may be disabled. */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(next: Theme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#101114' : '#f2f2f0');
}

let current = $state<Theme>('light');

export const theme = {
  get current() {
    return current;
  },
  init() {
    current = resolveInitial();
    applyTheme(current);
  },
  toggle() {
    current = current === 'dark' ? 'light' : 'dark';
    applyTheme(current);
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch {
      /* Storage may be disabled. */
    }
  }
};
