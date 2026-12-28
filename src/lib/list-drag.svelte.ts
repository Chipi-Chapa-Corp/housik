import { tick } from 'svelte';
import { EDGE, edgeScroll } from '#lib/edge-scroll.ts';

type Row = { id: string; top: number; height: number };

type Drag = {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  y: number;
  /** From the top of the row to the pointer. */
  grip: number;
  from: number;
  to: number;
  /** How far the row is from its own place. */
  shift: number;
  /** Where the rows are before anything moves, from the top of the box. Empty until it's lifted. */
  rows: Row[];
};

/** How far the pointer moves before a press on the handle is a drag. */
const SLACK = 5;

/**
 * Drags one of several tall lists to another place. While one is held, all of them close to their
 * names, so that the others are near, and nothing in the page moves until it's dropped. Rows are
 * the `[data-food-list]` elements in the box.
 */
export class ListDrag {
  box = $state<HTMLElement | null>(null);
  /** The lists are closed to their names. */
  closed = $state(false);
  #drag = $state<Drag | null>(null);
  /** The box stays as tall as it was, with the held name still under the pointer. */
  #height = $state(0);
  #pad = $state(0);
  #onMove: (id: string, to: number) => void;

  constructor(onMove: (id: string, to: number) => void) {
    this.#onMove = onMove;
  }

  boxStyle = $derived(
    this.closed ? `min-height:${this.#height}px;padding-top:${this.#pad}px` : undefined
  );

  held(id: string): boolean {
    return this.closed && this.#drag?.id === id;
  }

  rowStyle(id: string): string | undefined {
    const drag = this.#drag;
    if (!drag?.rows.length) return;
    if (id === drag.id) return `transform:translateY(${drag.shift}px)`;
    const index = drag.rows.findIndex((row) => row.id === id);
    const passed =
      index > drag.from && index <= drag.to
        ? -1
        : index < drag.from && index >= drag.to && index >= 0
          ? 1
          : 0;
    return `transform:translateY(${passed * this.#step}px)`;
  }

  /** The room one row takes, with the gap after it. */
  get #step(): number {
    const { rows, from } = this.#drag!;
    const next = rows[from + 1];
    const before = rows[from - 1];
    const gap = next
      ? next.top - rows[from].top - rows[from].height
      : before
        ? rows[from].top - before.top - before.height
        : 0;
    return rows[from].height + gap;
  }

  #rowElements(): HTMLElement[] {
    return [...(this.box?.querySelectorAll<HTMLElement>('[data-food-list]') ?? [])];
  }

  #topOf(id: string): number {
    const row = this.#rowElements().find((element) => element.dataset.foodList === id);
    return row?.getBoundingClientRect().top ?? 0;
  }

  grab = (event: PointerEvent, id: string) => {
    if (event.button || !event.isPrimary || this.#drag) return;
    this.#drag = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      y: event.clientY,
      grip: event.clientY - this.#topOf(id),
      from: 0,
      to: 0,
      shift: 0,
      rows: []
    };
  };

  async #lift(drag: Drag) {
    if (!this.box) return;
    const top = this.#topOf(drag.id);
    this.#height = this.box.offsetHeight;
    this.#pad = 0;
    this.closed = true;
    await tick();
    this.#pad = Math.max(0, top - this.#topOf(drag.id));
    await tick();
    if (this.#drag?.pointerId !== drag.pointerId || !this.box) return;
    const boxTop = this.box.getBoundingClientRect().top;
    const rows = this.#rowElements().map((element) => {
      const rect = element.getBoundingClientRect();
      return { id: element.dataset.foodList!, top: rect.top - boxTop, height: rect.height };
    });
    drag.from = drag.to = Math.max(
      0,
      rows.findIndex((row) => row.id === drag.id)
    );
    drag.rows = rows;
    this.#edge.start(drag.y);
    this.#aim();
  }

  #aim = () => {
    const drag = this.#drag;
    if (!drag?.rows.length || !this.box) return;
    const row = drag.rows[drag.from];
    const last = drag.rows[drag.rows.length - 1];
    const wanted = drag.y - drag.grip - this.box.getBoundingClientRect().top;
    const top = Math.max(
      drag.rows[0].top - row.height / 2,
      Math.min(last.top + last.height - row.height / 2, wanted)
    );
    drag.shift = top - row.top;
    drag.to = drag.rows.filter((other, index) => {
      if (index === drag.from) return false;
      const middle = other.top + other.height / 2;
      return index < drag.from ? top > middle : top + row.height > middle;
    }).length;
  };

  #edge = edgeScroll({
    left: (side) => {
      const drag = this.#drag;
      if (!drag?.rows.length || !this.box) return 0;
      const boxTop = this.box.getBoundingClientRect().top;
      const last = drag.rows[drag.rows.length - 1];
      return side < 0
        ? EDGE + 30 - (boxTop + drag.rows[0].top)
        : boxTop + last.top + last.height + EDGE + 30 - innerHeight;
    },
    onScroll: this.#aim
  });

  move = (event: PointerEvent) => {
    const drag = this.#drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.y = event.clientY;
    if (this.closed) {
      this.#aim();
      this.#edge.move(drag.y);
    } else if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > SLACK)
      void this.#lift(drag);
  };

  drop = (event: PointerEvent) => {
    if (event.pointerId === this.#drag?.pointerId) void this.#end(true);
  };

  cancel = () => {
    if (this.#drag) void this.#end(false);
  };

  /** Arrow keys on the handle move the list one place, and the handle stays where it was. */
  async nudge(event: KeyboardEvent & { currentTarget: HTMLElement }, id: string, index: number) {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step || this.closed) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const top = this.#topOf(id);
    this.#onMove(id, index + step);
    await tick();
    handle.focus({ preventScroll: true });
    scrollBy({ top: this.#topOf(id) - top, behavior: 'instant' });
  }

  /** Opens the lists again, with the held one where it was let go. */
  async #end(keep: boolean) {
    const { id, from, to, rows } = this.#drag!;
    const top = this.#topOf(id);
    this.#edge.stop();
    this.#drag = null;
    if (!this.closed) return;
    this.closed = false;
    if (keep && rows.length && to !== from) this.#onMove(id, to);
    await tick();
    scrollBy({ top: this.#topOf(id) - top, behavior: 'instant' });
  }
}
