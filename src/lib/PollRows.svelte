<script lang="ts">
  import { flushSync, tick } from 'svelte';
  import { Check, Plus } from '@lucide/svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import { leadingVotes, MAX_POLL_OPTION } from '#lib/polls.ts';
  import type { ActionOutcome } from '#lib/post-action.ts';
  import type { Member, Poll } from '#lib/types.ts';

  const MAX_FACES = 3;

  let {
    poll,
    memberId,
    people,
    voterCount,
    onToggle,
    onAdd
  }: {
    poll: Poll;
    /** Empty for a trip owner who is not on the trip. */
    memberId: string;
    /** How many people have answered. */
    voterCount: number;
    people: (memberIds: string[]) => Member[];
    onToggle: (optionId: string) => void;
    onAdd: (title: string) => Promise<ActionOutcome>;
  } = $props();
  const lead = $derived(leadingVotes(poll));

  let adding = $state(false);
  let title = $state('');
  let error = $state('');
  let field = $state<HTMLInputElement>();
  let addButton = $state<HTMLButtonElement>();

  const reveal = () => field?.form?.scrollIntoView({ block: 'nearest' });

  function open() {
    adding = true;
    // Phones only show the keyboard when the field gets the focus during the tap.
    flushSync();
    field?.focus();
    reveal();
  }

  function close() {
    adding = false;
    title = error = '';
  }

  // The field is ready for the next option while earlier ones are saved in order.
  let unsaved: string[] = [];
  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim()) return close();
    unsaved.push(title);
    title = error = '';
    if (unsaved.length > 1) return;
    while (unsaved.length) {
      const result = await onAdd(unsaved[0]);
      if (result.ok) {
        unsaved.shift();
      } else {
        title = [...unsaved, title].join(' ').trim();
        unsaved = [];
        error = result.error;
        adding = true;
      }
      await tick();
      reveal();
    }
  }
</script>

<div class="rows">
  {#each poll.options as option (option.id)}
    {@const mine = option.votes.includes(memberId)}
    {@const count = option.votes.length}
    <button
      type="button"
      class="vote"
      class:mine
      aria-pressed={mine}
      aria-label={option.title}
      disabled={poll.closed}
      onclick={() => onToggle(option.id)}
    >
      <span class="check" class:round={!poll.multiple} aria-hidden="true"
        >{#if mine}<Check size={12} strokeWidth={3.4} />{/if}</span
      >
      <span class="title">{option.title}</span>
      <span class="percent">{voterCount ? Math.round((100 * count) / voterCount) : 0}%</span>
      <span class="track"
        ><span class="fill" style:width="{lead ? (100 * count) / lead : 0}%"></span></span
      >
      {#if count}
        <span class="voters">
          <span class="count">{count}</span>
          <span class="faces"
            >{#each people(option.votes.slice(-MAX_FACES)) as member (member.id)}<MemberAvatar
                {member}
              />{/each}</span
          >
        </span>
      {/if}
    </button>
  {/each}
  {#if adding}
    <form onsubmit={add}>
      <Plus size={18} color="var(--ink-3)" />
      <input
        aria-label="New option"
        placeholder="Add option"
        enterkeyhint="done"
        autocomplete="off"
        maxlength={MAX_POLL_OPTION}
        bind:this={field}
        bind:value={title}
        onblur={() => {
          if (!title.trim()) close();
        }}
        onkeydown={(event) => {
          if (event.key !== 'Escape' || event.isComposing) return;
          close();
          flushSync();
          addButton?.focus();
        }}
      />
      <!-- Keeps the focus, and the keyboard on phones, in the field. -->
      <button class="btn primary" onmousedown={(event) => event.preventDefault()}>Add</button>
    </form>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
  {:else if memberId && !poll.closed}
    <button type="button" class="add" bind:this={addButton} onclick={open}
      ><Plus size={18} />Add option</button
    >
  {/if}
</div>

<style>
  .rows {
    --check-size: 18px;
    --gap: 10px;
    display: flex;
    flex-direction: column;
  }

  .vote {
    display: grid;
    grid-template-columns: var(--check-size) 38px minmax(0, 1fr) 64px;
    align-items: center;
    gap: 4px var(--gap);
    padding: 6px 0;
    line-height: 22px;
    text-align: left;
    border-radius: 10px;
  }

  .vote:disabled {
    opacity: 1;
    cursor: default;
  }

  .title {
    grid-column: 2 / -1;
    overflow-wrap: anywhere;
  }

  .percent {
    grid-column: 2;
    font-size: 0.875rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .voters {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 6px;
    height: 22px;
  }

  .count {
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-3);
  }

  .faces {
    --avatar-size: 20px;
    display: inline-flex;
  }

  .faces > :global(* + *) {
    margin-left: -8px;
  }

  .check {
    display: grid;
    place-items: center;
    align-self: start;
    margin-top: 2px;
    width: var(--check-size);
    height: var(--check-size);
    border-radius: 6px;
    border: 2px solid var(--ink-3);
    color: var(--cta-fg);
  }

  .check.round {
    border-radius: 50%;
  }

  .vote:disabled .check {
    border-color: transparent;
  }

  @media (hover: hover) {
    .vote:hover:not(:disabled) .check {
      border-color: var(--link);
    }
  }

  .vote.mine .check {
    border-color: var(--link);
    background: var(--link);
  }

  .track {
    height: 5px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--line-strong);
  }

  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--link);
    transition: width 0.25s var(--ease);
  }

  form {
    display: grid;
    margin-top: 6px;
    grid-template-columns: var(--check-size) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--gap);
    /* Room for the bottom bar on phones and the top bar on wide screens. */
    scroll-margin-block: 100px;
  }

  form .btn {
    min-height: 44px;
    padding-inline: 16px;
  }

  .add {
    display: flex;
    margin-top: 6px;
    align-items: center;
    gap: var(--gap);
    align-self: flex-start;
    min-height: 44px;
    padding-right: 14px;
    border-radius: 10px;
    color: var(--ink-3);
  }

  .add:hover {
    background: var(--surface-sub);
    color: var(--ink);
  }
</style>
