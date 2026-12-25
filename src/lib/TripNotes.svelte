<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { refreshAll } from '$app/navigation';
  import NoteCard from '#lib/NoteCard.svelte';
  import NoteEditor from '#lib/NoteEditor.svelte';
  import { postAction, type ActionOutcome } from '#lib/post-action.ts';
  import { buildTripUrl } from '#lib/trip-url.ts';
  import type { Member, Note } from '#lib/types.ts';

  const GRID_ROW = 4;
  const TOUCH_HOLD_MS = 280;

  type Drag = {
    note: Note;
    pointerId: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    width: number;
    started: boolean;
    targetId: string;
    hold?: ReturnType<typeof setTimeout>;
  };

  let {
    tripId,
    members,
    currentMemberId,
    notes,
    highlightedTarget,
    onCopyUrl,
    onCopyText
  }: {
    tripId: string;
    members: Member[];
    currentMemberId: string | null;
    notes: Note[];
    highlightedTarget: string;
    onCopyUrl: (href: string) => Promise<boolean>;
    onCopyText: (text: string) => Promise<boolean>;
  } = $props();

  let ordered = $derived(notes);
  let editingIds = $state<string[]>([]);
  let measured = $state(false);
  let drag = $state<Drag | null>(null);
  let suppressClick = false;
  let error = $state('');

  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const me = $derived(members.find((member) => member.id === currentMemberId));

  onMount(() => {
    measured = true;
  });

  function measure(content: HTMLElement) {
    const update = () =>
      content.parentElement!.style.setProperty(
        'grid-row-end',
        `span ${Math.ceil(content.offsetHeight / GRID_ROW)}`
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(content);
    return () => observer.disconnect();
  }

  function holdScroll(node: HTMLElement) {
    const prevent = (event: TouchEvent) => {
      if (drag?.started) event.preventDefault();
    };
    node.addEventListener('touchmove', prevent, { passive: false });
    return () => node.removeEventListener('touchmove', prevent);
  }

  async function submit(action: string, fields: Record<string, string>): Promise<ActionOutcome> {
    const result = await postAction(action, fields);
    if (result.ok) await refreshAll();
    return result;
  }

  function closeEditor(noteId: string) {
    editingIds = editingIds.filter((id) => id !== noteId);
  }

  function summary({ kind, fields, body }: Note) {
    if (kind === 'drawing') return 'drawing';
    if (kind === 'text') return body.split('\n')[0].slice(0, 60);
    return ('label' in fields && fields.label) || Object.values(fields)[0];
  }

  async function move(noteId: string, toIndex: number) {
    const fromIndex = ordered.findIndex((note) => note.id === noteId);
    if (toIndex < 0 || toIndex >= ordered.length || toIndex === fromIndex) return;
    const next = [...ordered];
    next.splice(toIndex, 0, ...next.splice(fromIndex, 1));
    ordered = next;
    error = '';
    const result = await postAction('reorderNotes', {
      ids: JSON.stringify(next.map((note) => note.id))
    });
    if (!result.ok) error = result.error;
    await refreshAll();
  }

  async function nudge(event: KeyboardEvent & { currentTarget: HTMLElement }, noteId: string) {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const button = event.currentTarget;
    const moving = move(noteId, ordered.findIndex((note) => note.id === noteId) + step);
    await tick();
    button.focus();
    await moving;
  }

  function startDrag(event: PointerEvent & { currentTarget: HTMLElement }, note: Note) {
    suppressClick = false;
    if (event.button !== 0 || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    drag = {
      note,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: rect.left,
      y: rect.top,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      started: false,
      targetId: '',
      hold:
        event.pointerType === 'mouse'
          ? undefined
          : setTimeout(() => {
              if (drag) drag.started = true;
            }, TOUCH_HOLD_MS)
    };
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      if (drag.hold) return cancelDrag();
      drag.started = true;
    }
    drag.x = event.clientX - drag.offsetX;
    drag.y = event.clientY - drag.offsetY;
    if (event.clientY < 68) window.scrollBy(0, -14);
    else if (event.clientY > innerHeight - 68) window.scrollBy(0, 14);
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
    drag.targetId = target && target !== drag.note.id ? target : '';
  }

  function cancelDrag() {
    if (!drag) return;
    clearTimeout(drag.hold);
    suppressClick = drag.started;
    drag = null;
  }

  function finishDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { note, targetId } = drag;
    cancelDrag();
    if (targetId)
      void move(
        note.id,
        ordered.findIndex((entry) => entry.id === targetId)
      );
  }
</script>

<svelte:window
  onpointermove={moveDrag}
  onpointerup={finishDrag}
  onpointercancel={cancelDrag}
  onkeydown={(event) => {
    if (event.key === 'Escape') cancelDrag();
  }}
/>

{#if me || notes.length}
  <section class="board" aria-label="Notes">
    <div class="grid" class:measured>
      {#if me}
        <div class="cell wide">
          <div class="content" {@attach measure}>
            <NoteEditor author={me} onSave={(content) => submit('createNote', content)} />
          </div>
        </div>
      {/if}
      {#each ordered as note (note.id)}
        {@const author = memberById.get(note.author_id)!}
        {@const editing = editingIds.includes(note.id)}
        <div
          class="cell"
          class:wide={editing}
          class:highlighted={highlightedTarget === `note:${note.id}`}
          class:placeholder={drag?.started && drag.note.id === note.id}
          class:drop-target={drag?.started && drag.targetId === note.id}
          data-note-id={note.id}
        >
          <div class="content" {@attach measure}>
            {#if editing}
              <NoteEditor
                {author}
                existing={{
                  note,
                  url: buildTripUrl(tripId, { note: note.id }),
                  onCopyUrl,
                  onClose: () => closeEditor(note.id),
                  onRemove: () => submit('deleteNote', { id: note.id })
                }}
                onSave={(content) => submit('updateNote', { ...content, id: note.id })}
              />
            {:else}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="card"
                onpointerdown={(event) => startDrag(event, note)}
                onclickcapture={(event) => {
                  if (!suppressClick) return;
                  suppressClick = false;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                oncontextmenu={(event) => {
                  if (drag) event.preventDefault();
                }}
                {@attach holdScroll}
              >
                <NoteCard {note} {author} onCopy={onCopyText}>
                  {#snippet overlay()}
                    <button
                      type="button"
                      class="open"
                      aria-label="Edit note: {summary(note)}"
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      onclick={() => editingIds.push(note.id)}
                      onkeydown={(event) => nudge(event, note.id)}
                    ></button>
                  {/snippet}
                </NoteCard>
              </div>
            {/if}
          </div>
        </div>
      {/each}
    </div>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
  </section>
{/if}

{#if drag?.started}
  <div
    class="ghost"
    style:left="{drag.x}px"
    style:top="{drag.y}px"
    style:width="{drag.width}px"
    inert
  >
    <NoteCard note={drag.note} author={memberById.get(drag.note.author_id)!} onCopy={onCopyText} />
  </div>
{/if}

<style>
  .board {
    --note-gap: 34px;
    container: board / inline-size;
    margin-top: 6px;
  }

  .board,
  .ghost {
    --note-rules: linear-gradient(
        transparent 25px,
        color-mix(in srgb, var(--ink) 9%, transparent) 0
      )
      0 0 / 100% 26px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 14px;
    margin-bottom: calc(-1 * var(--note-gap));
  }

  .grid.measured {
    grid-auto-rows: 4px;
    grid-auto-flow: row dense;
  }

  .cell {
    min-width: 0;
  }

  .cell.wide,
  .cell:has(:global([data-long])) {
    grid-column: span 2;
  }

  .content {
    padding-bottom: var(--note-gap);
  }

  .card {
    cursor: grab;
    user-select: none;
    -webkit-touch-callout: none;
    touch-action: pan-y;
  }

  .open {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
    cursor: inherit;
  }

  .open:focus-visible {
    outline-offset: -6px;
  }

  .placeholder {
    opacity: 0.35;
  }

  .highlighted .content > :global(*),
  .drop-target .card {
    outline: 2px solid var(--link);
    outline-offset: 6px;
    border-radius: 8px;
  }

  .ghost {
    position: fixed;
    z-index: 60;
    pointer-events: none;
  }

  @container board (min-width: 600px) {
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      column-gap: 24px;
    }

    .cell.wide:not(:has(:global([data-long]))) {
      grid-column: auto;
    }
  }

  @container board (min-width: 860px) {
    .grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
</style>
