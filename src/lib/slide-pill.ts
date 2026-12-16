export function slidePill(node: HTMLElement, _active?: unknown) {
  let pill: HTMLSpanElement | null = null;
  let lastRect: { x: number; y: number; w: number; h: number } | null = null;
  let raf = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;

  function ensurePill() {
    if (pill) return pill;
    pill = document.createElement('span');
    pill.className = 'slide-pill';
    pill.setAttribute('aria-hidden', 'true');
    node.prepend(pill);
    return pill;
  }

  function measure(target: HTMLElement) {
    return {
      x: target.offsetLeft,
      y: target.offsetTop,
      w: target.offsetWidth,
      h: target.offsetHeight
    };
  }

  function applyRect(el: HTMLSpanElement, rect: { x: number; y: number; w: number; h: number }) {
    el.style.setProperty('--pill-x', `${rect.x}px`);
    el.style.setProperty('--pill-y', `${rect.y}px`);
    el.style.setProperty('--pill-w', `${rect.w}px`);
    el.style.setProperty('--pill-h', `${rect.h}px`);
  }

  function finish() {
    clearTimeout(timer);
    timer = undefined;
    node.classList.remove('is-sliding');
    pill?.classList.remove('ready');
  }

  function sync(animate: boolean) {
    const target = node.querySelector<HTMLElement>(':scope > button.active');
    if (!target || target.offsetWidth === 0 || target.offsetHeight === 0) {
      finish();
      lastRect = null;
      return;
    }
    const next = measure(target);
    const reduced =
      typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (
      !animate ||
      reduced ||
      !lastRect ||
      (lastRect.x === next.x &&
        lastRect.y === next.y &&
        lastRect.w === next.w &&
        lastRect.h === next.h)
    ) {
      finish();
      lastRect = next;
      return;
    }
    const el = ensurePill();
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    el.classList.remove('ready');
    applyRect(el, lastRect);
    node.classList.add('is-sliding');
    void el.offsetWidth;
    raf = requestAnimationFrame(() => {
      if (!alive) return;
      el.classList.add('ready');
      applyRect(el, next);
      lastRect = next;
      timer = setTimeout(finish, 240);
    });
  }

  sync(false);

  const observer = new ResizeObserver(() => sync(false));
  observer.observe(node);

  return {
    update(_next?: unknown) {
      queueMicrotask(() => {
        if (alive) sync(true);
      });
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      observer.disconnect();
      pill?.remove();
      node.classList.remove('is-sliding');
    }
  };
}
