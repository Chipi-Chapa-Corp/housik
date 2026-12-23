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
    pill.addEventListener('transitionend', (event) => {
      if (
        event.target === pill &&
        (event.propertyName === 'transform' || event.propertyName === 'width')
      ) {
        finish();
      }
    });
    node.prepend(pill);
    return pill;
  }

  function measure(target: HTMLElement) {
    const parent = node.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    return {
      x: box.left - parent.left - node.clientLeft + node.scrollLeft,
      y: box.top - parent.top - node.clientTop + node.scrollTop,
      w: box.width,
      h: box.height
    };
  }

  function reveal(target: HTMLElement, smooth: boolean) {
    if (node.scrollWidth <= node.clientWidth + 1) return;
    const pad = 12;
    const left = target.offsetLeft - pad;
    const right = target.offsetLeft + target.offsetWidth + pad;
    let nextLeft = node.scrollLeft;
    if (left < node.scrollLeft) {
      nextLeft = Math.max(0, left);
    } else if (right > node.scrollLeft + node.clientWidth) {
      nextLeft = Math.min(node.scrollWidth - node.clientWidth, right - node.clientWidth);
    }
    if (Math.abs(nextLeft - node.scrollLeft) > 1) {
      node.scrollTo({ left: nextLeft, behavior: smooth ? 'smooth' : 'instant' });
    }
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

  function sync(animate: boolean, shouldReveal = false) {
    const target = node.querySelector<HTMLElement>(':scope > button.active');
    if (!target || target.offsetWidth === 0 || target.offsetHeight === 0) {
      finish();
      lastRect = null;
      return;
    }
    const next = measure(target);
    const reduced =
      typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (shouldReveal) {
      reveal(target, animate && !reduced);
    }
    if (
      !animate ||
      reduced ||
      !lastRect ||
      (Math.abs(lastRect.x - next.x) < 0.5 &&
        Math.abs(lastRect.y - next.y) < 0.5 &&
        Math.abs(lastRect.w - next.w) < 0.5 &&
        Math.abs(lastRect.h - next.h) < 0.5)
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
      timer = setTimeout(finish, 220);
    });
  }

  sync(false, true);

  const observer = new ResizeObserver(() => sync(false));
  observer.observe(node);

  return {
    update(_next?: unknown) {
      queueMicrotask(() => {
        if (alive) sync(true, true);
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
