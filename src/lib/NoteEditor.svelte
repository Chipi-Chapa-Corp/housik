<script lang="ts">
  import { untrack } from 'svelte';
  import { Trash2, Undo2 } from '@lucide/svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import NoteTape from '#lib/NoteTape.svelte';
  import { isLongText, MAX_NOTE_LENGTH, NOTE_TYPES } from '#lib/note-shape.ts';
  import type { ActionOutcome } from '#lib/post-action.ts';
  import type { Member, Note, NoteKind } from '#lib/types.ts';

  type Existing = {
    note: Note;
    url: string;
    onCopyUrl: (href: string) => Promise<boolean>;
    onClose: () => void;
    onRemove: () => Promise<ActionOutcome>;
  };

  let {
    author,
    existing,
    onSave
  }: {
    author: Member;
    existing?: Existing;
    onSave: (content: Record<string, string>) => Promise<ActionOutcome>;
  } = $props();

  const initial = untrack(() => existing?.note);
  const kinds = (Object.keys(NOTE_TYPES) as NoteKind[]).filter(
    (option) => !initial || option !== 'drawing'
  );
  const emptyFields = Object.fromEntries(
    Object.values(NOTE_TYPES).flatMap((type) => type.fields.map(({ name }) => [name, '']))
  );

  let kind = $state<NoteKind>(initial?.kind ?? 'text');
  let fields = $state<Record<string, string>>({ ...emptyFields, ...initial?.fields });
  let strokes = $state(initial?.kind === 'drawing' ? initial.body.split('\n') : []);
  let text = $state(initial && initial.kind !== 'drawing' ? initial.body : '');
  let points = $state<[number, number][]>([]);
  let textarea = $state<HTMLTextAreaElement>();
  let confirmingRemoval = $state(false);
  let busy = $state(false);
  let error = $state('');

  const type = $derived(NOTE_TYPES[kind]);
  const body = $derived(kind === 'drawing' ? strokes.join('\n') : text.trim());
  const ready = $derived(
    type.fields.length
      ? type.fields.every(({ name, required }) => !required || fields[name].trim())
      : body !== ''
  );

  $effect(() => {
    if (!textarea) return;
    text;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  });

  function focusField(node: HTMLElement) {
    node.focus({ preventScroll: true });
  }

  function strokePath([first, ...rest]: [number, number][]) {
    if (rest.length < 2) return `M${first} L${rest.at(-1) ?? first}`;
    const curves = rest.slice(0, -1).map(([x, y], index) => {
      const [nextX, nextY] = rest[index + 1];
      return `Q${x},${y} ${((x + nextX) / 2).toFixed(1)},${((y + nextY) / 2).toFixed(1)}`;
    });
    return `M${first} ${curves.join(' ')} L${rest.at(-1)}`;
  }

  function pointAt(event: PointerEvent & { currentTarget: SVGSVGElement }): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = 200 / rect.width;
    return [
      Number(((event.clientX - rect.left) * scale).toFixed(1)),
      Number(((event.clientY - rect.top) * scale).toFixed(1))
    ];
  }

  function startStroke(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    points = [pointAt(event)];
  }

  function extendStroke(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    const last = points.at(-1);
    if (!last || !event.isPrimary) return;
    const next = pointAt(event);
    if (Math.hypot(next[0] - last[0], next[1] - last[1]) >= 1.5) points.push(next);
  }

  function endStroke() {
    if (points.length) strokes.push(strokePath(points));
    points = [];
  }

  async function run(action: () => Promise<ActionOutcome>) {
    busy = true;
    error = '';
    const result = await action();
    busy = false;
    if (!result.ok) error = result.error;
    return result.ok;
  }

  async function save() {
    if (busy || !ready) return;
    if (!(await run(() => onSave({ ...fields, kind, body })))) return;
    if (existing) return existing.onClose();
    text = '';
    strokes = [];
    fields = { ...emptyFields };
    kind = 'text';
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void save();
    if (event.key === 'Escape') existing?.onClose();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="editor" class:pad={!existing} onkeydown={handleKeydown}>
  <div class="sheet" data-long={(kind !== 'drawing' && isLongText(text)) || undefined}>
    {#if initial?.kind !== 'drawing'}
      <div class="types" role="group" aria-label="Type">
        {#each kinds as option}
          <button aria-pressed={kind === option} onclick={() => (kind = option)}
            >{NOTE_TYPES[option].label}</button
          >
        {/each}
      </div>
    {/if}
    {#if kind === 'drawing'}
      <svg
        viewBox="0 0 200 150"
        role="img"
        aria-label="Drawing area"
        onpointerdown={startStroke}
        onpointermove={extendStroke}
        onpointerup={endStroke}
        onpointercancel={endStroke}
      >
        {#each strokes as stroke}<path d={stroke} />{/each}
        {#if points.length}<path d={strokePath(points)} />{/if}
      </svg>
    {:else}
      {#if type.fields.length}
        <div class="fields">
          {#key kind}
            {#each type.fields as { name, label, maxLength }, index}
              <input
                bind:value={fields[name]}
                aria-label={label}
                placeholder={label}
                maxlength={maxLength}
                inputmode={name === 'number' ? 'tel' : name === 'url' ? 'url' : 'text'}
                autocomplete="off"
                {@attach index === 0 && focusField}
              />
            {/each}
          {/key}
        </div>
      {/if}
      <textarea
        bind:this={textarea}
        bind:value={text}
        aria-label="Note"
        placeholder={type.fields.length ? 'Details' : 'Write a note'}
        maxlength={MAX_NOTE_LENGTH}
        rows={type.fields.length ? 2 : 3}
        {@attach initial?.kind === 'text' && focusField}></textarea>
    {/if}
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <div class="bar">
      {#if confirmingRemoval && existing}
        <button class="btn soft compact" onclick={() => (confirmingRemoval = false)}>Keep</button>
        <button
          class="btn danger-solid compact"
          disabled={busy}
          onclick={() => run(existing.onRemove)}>Remove</button
        >
      {:else}
        {#if existing}
          <button
            class="icon-btn"
            aria-label="Remove note"
            onclick={() => (confirmingRemoval = true)}><Trash2 size={17} /></button
          >
          <CopyLinkButton
            size="md"
            url={existing.url}
            label="Copy note link"
            onCopy={existing.onCopyUrl}
          />
        {/if}
        {#if kind === 'drawing' && strokes.length}
          <button class="icon-btn" aria-label="Undo stroke" onclick={() => strokes.pop()}
            ><Undo2 size={17} /></button
          >
        {/if}
        {#if ready}
          <button class="btn primary compact" disabled={busy} onclick={save}
            >{existing ? 'Save' : 'Add'}</button
          >
        {/if}
      {/if}
    </div>
  </div>
  <NoteTape {author} />
</div>

<style>
  .editor {
    position: relative;
  }

  .editor.pad::before,
  .editor.pad::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid var(--line);
    border-radius: 4px;
    background: var(--paper);
  }

  .editor.pad::before {
    transform: translate(5px, 7px) rotate(1.6deg);
  }

  .editor.pad::after {
    transform: translate(2px, 4px) rotate(0.6deg);
  }

  .sheet {
    position: relative;
    z-index: 1;
    padding: 26px 0 8px;
    border: 1px solid var(--line);
    border-radius: 4px;
    background: var(--paper);
  }

  .sheet:focus-within {
    border-color: var(--line-strong);
  }

  textarea {
    display: block;
    width: 100%;
    max-height: 60vh;
    padding: 0 18px;
    border: 0;
    outline: 0;
    resize: none;
    background: var(--note-rules);
    background-attachment: local;
    line-height: 26px;
    font-weight: 550;
  }

  textarea::placeholder {
    color: var(--ink-3);
    opacity: 1;
  }

  svg[role='img'] {
    display: block;
    width: 100%;
    cursor: crosshair;
    touch-action: none;
    fill: none;
    stroke: var(--ink);
    stroke-width: 3.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .form-error {
    margin: 8px 12px 0;
  }

  .fields {
    display: grid;
    padding: 0 18px;
  }

  .fields input {
    min-width: 0;
    min-height: 40px;
    padding: 0;
    border: 0;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    outline: 0;
    box-shadow: none;
    background: none;
    font-weight: 600;
  }

  .fields input:focus {
    border-color: var(--ink);
  }

  .fields input::placeholder {
    color: var(--ink-3);
    opacity: 1;
  }

  .types {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
    padding: 0 12px;
  }

  .types button {
    flex: 1 0 22%;
    min-height: 36px;
    padding: 0 6px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .types button[aria-pressed='true'] {
    border-color: var(--cta-bg);
    background: var(--cta-bg);
    color: var(--cta-fg);
  }

  .bar {
    display: flex;
    align-items: center;
    min-height: 40px;
    margin-top: 8px;
    padding: 0 8px;
  }

  .bar .btn:last-child {
    margin-left: auto;
  }
</style>
