<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { refreshAll } from '$app/navigation';
  import { Pencil, Plus } from '@lucide/svelte';
  import NoteCard from '#lib/NoteCard.svelte';
  import NoteEditor from '#lib/NoteEditor.svelte';
  import { postAction, type ActionOutcome } from '#lib/post-action.ts';
  import { buildTripUrl } from '#lib/trip-url.ts';
  import type { Member, Note } from '#lib/types.ts';

  const GRID_ROW = 4;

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
  let adding = $state(false);
  let measured = $state(false);
  let drag = $state<Drag | null>(null);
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
    if (event.button !== 0 || !event.isPrimary) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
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
      targetId: ''
    };
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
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
    {#if me}
      <button
        type="button"
        class="add"
        aria-label={adding ? 'Close new note' : 'Add note'}
        aria-expanded={adding}
        onclick={() => (adding = !adding)}><Plus size={20} /></button
      >
    {/if}
    <div class="grid" class:measured>
      {#if me && adding}
        <div class="cell wide">
          <div class="content" {@attach measure}>
            <NoteEditor
              author={me}
              onSave={(content) => submit('createNote', content)}
              onClose={() => (adding = false)}
            />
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
                  onRemove: () => submit('deleteNote', { id: note.id })
                }}
                onSave={(content) => submit('updateNote', { ...content, id: note.id })}
                onClose={() => closeEditor(note.id)}
              />
            {:else}
              <div class="card">
                <NoteCard {note} {author} onCopy={onCopyText} />
                <button
                  type="button"
                  class="handle"
                  aria-label="Move note: {summary(note)}"
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  onpointerdown={(event) => startDrag(event, note)}
                  onkeydown={(event) => nudge(event, note.id)}
                ></button>
                <button
                  type="button"
                  class="edit"
                  aria-label="Edit note: {summary(note)}"
                  onclick={() => editingIds.push(note.id)}><Pencil size={15} /></button
                >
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

  .add {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    margin: -18px 0 2px auto;
    border-radius: 50%;
    color: var(--ink-3);
  }

  .add:hover {
    background: var(--surface-sub);
    color: var(--ink);
  }

  .add :global(svg) {
    transition: transform 0.2s var(--ease);
  }

  .add[aria-expanded='true'] :global(svg) {
    transform: rotate(45deg);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 14px;
    margin-bottom: calc(-1 * var(--note-gap));
  }

  .grid:empty {
    display: none;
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
    position: relative;
  }

  .handle {
    position: absolute;
    z-index: 4;
    top: -18px;
    left: 20%;
    width: 60%;
    height: 38px;
    cursor: grab;
    touch-action: none;
  }

  .edit {
    position: absolute;
    top: 0;
    right: 0;
    display: grid;
    place-items: center;
    width: 36px;
    height: 32px;
    color: var(--ink-3);
  }

  .edit:hover {
    color: var(--ink);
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

  @container board (max-width: 599px) {
    .cell:has(:global(.details)) {
      grid-column: span 2;
    }
  }

  @container board (min-width: 600px) {
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      column-gap: 24px;
    }
  }

  @container board (min-width: 860px) {
    .grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
</style>
