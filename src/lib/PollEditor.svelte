<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { Lock, LockOpen, Plus, Trash2, X } from '@lucide/svelte';
  import { MAX_POLL_OPTION, MAX_POLL_OPTIONS, MAX_POLL_QUESTION } from '#lib/polls.ts';
  import { slidePill } from '#lib/slide-pill.ts';
  import type { ActionOutcome } from '#lib/post-action.ts';
  import type { Poll } from '#lib/types.ts';

  type Row = { key: number; id: string; title: string };

  let {
    poll,
    onSubmit,
    onClose
  }: {
    poll?: Poll;
    onSubmit: (action: string, fields: Record<string, string>) => Promise<ActionOutcome>;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => poll);
  let nextKey = 0;
  const blank = (): Row => ({ key: nextKey++, id: '', title: '' });

  let question = $state(initial?.question ?? '');
  let multiple = $state(initial?.multiple ?? true);
  let rows = $state<Row[]>(
    initial
      ? initial.options.map(({ id, title }) => ({ ...blank(), id, title }))
      : [blank(), blank()]
  );
  let removed: string[] = [];
  // Members with more than one vote, whose votes a switch to single choice clears.
  const losingVotes = $derived.by(() => {
    const votes = initial?.options.flatMap((option) => option.votes) ?? [];
    return !multiple && new Set(votes).size < votes.length;
  });
  let busy = $state(false);
  let confirming = $state(false);
  let error = $state('');
  let list: HTMLUListElement;

  async function focusRow(index: number) {
    await tick();
    list.querySelectorAll<HTMLInputElement>('.name')[index]?.focus();
  }

  function addRow() {
    if (rows.length >= MAX_POLL_OPTIONS) return;
    rows.push(blank());
    void focusRow(rows.length - 1);
  }

  function removeRow(row: Row) {
    if (row.id) removed.push(row.id);
    rows = rows.filter(({ key }) => key !== row.key);
  }

  async function run(action: string, fields: Record<string, string>) {
    busy = true;
    error = '';
    const result = await onSubmit(action, fields);
    busy = false;
    if (result.ok) onClose();
    else error = result.error;
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const filled = rows.filter((row) => row.id || row.title.trim());
    void run('savePoll', {
      id: initial?.id ?? '',
      question,
      multiple: String(multiple),
      options: JSON.stringify(filled.map(({ id, title }) => ({ id, title }))),
      removed: JSON.stringify(removed)
    });
  }
</script>

<form class="stack" onsubmit={save}>
  <label>Question<input bind:value={question} required maxlength={MAX_POLL_QUESTION} /></label>
  <div class="segmented" role="group" aria-label="Answers" use:slidePill={multiple}>
    <button
      type="button"
      class:active={!multiple}
      aria-pressed={!multiple}
      onclick={() => (multiple = false)}>Single choice</button
    >
    <button
      type="button"
      class:active={multiple}
      aria-pressed={multiple}
      onclick={() => (multiple = true)}>Multiple choice</button
    >
  </div>
  {#if losingVotes}<p class="muted">
      People who chose several options will have to vote again.
    </p>{/if}
  <fieldset>
    <legend>Options</legend>
    <ul bind:this={list}>
      {#each rows as row, index (row.key)}
        <li>
          <input
            class="name"
            aria-label="Option {index + 1}"
            bind:value={row.title}
            maxlength={MAX_POLL_OPTION}
            onkeydown={(event) => {
              if (event.key !== 'Enter' || event.isComposing) return;
              event.preventDefault();
              if (index === rows.length - 1) addRow();
              else void focusRow(index + 1);
            }}
          />
          <button
            type="button"
            class="icon-btn"
            aria-label="Remove option {index + 1}"
            onclick={() => removeRow(row)}><X size={17} /></button
          >
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="text-btn"
      disabled={rows.length >= MAX_POLL_OPTIONS}
      onclick={addRow}><Plus size={17} />Add option</button
    >
  </fieldset>
  {#if error}<p class="form-error" role="alert">{error}</p>{/if}
  <div class="modal-actions">
    {#if initial}
      {#if confirming}
        <button
          type="button"
          class="btn danger-solid first"
          disabled={busy}
          onclick={() => run('deletePoll', { id: initial.id })}>Remove poll and votes</button
        >
      {:else}
        <button
          type="button"
          class="icon-btn danger"
          aria-label="Remove poll"
          title="Remove poll"
          onclick={() => (confirming = true)}><Trash2 size={18} /></button
        >
        <button
          type="button"
          class="btn secondary first"
          disabled={busy}
          onclick={() => run('closePoll', { id: initial.id, closed: String(!initial.closed) })}
          >{#if initial.closed}<LockOpen size={16} />Reopen{:else}<Lock size={16} />Close voting{/if}</button
        >
      {/if}
    {/if}
    <button class="btn primary" disabled={busy}>{initial ? 'Save' : 'Create'}</button>
  </div>
</form>

<style>
  ul {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 40px;
    align-items: center;
    gap: 10px;
  }

  .first {
    margin-right: auto;
  }
</style>
