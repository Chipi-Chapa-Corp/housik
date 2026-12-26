<script lang="ts">
  import { onMount } from 'svelte';
  import { refreshAll } from '$app/navigation';
  import { Lock, Pencil, Plus, Vote } from '@lucide/svelte';
  import CopyLinkButton from '#lib/CopyLinkButton.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import PollEditor from '#lib/PollEditor.svelte';
  import PollRows from '#lib/PollRows.svelte';
  import { postAction } from '#lib/post-action.ts';
  import { toggledAnswer, withPollAnswer } from '#lib/polls.ts';
  import { buildTripUrl } from '#lib/trip-url.ts';
  import type { Member, Poll } from '#lib/types.ts';

  const REFRESH_MS = 20_000;

  let {
    tripId,
    members,
    currentMemberId,
    polls,
    highlightedTarget,
    onCopyUrl
  }: {
    tripId: string;
    members: Member[];
    currentMemberId: string | null;
    polls: Poll[];
    highlightedTarget: string;
    onCopyUrl: (href: string) => Promise<boolean>;
  } = $props();

  // Answers shown before the server has confirmed them.
  let answers = $state<Record<string, string[]>>({});
  let editor = $state<{ poll?: Poll } | null>(null);
  let votesId = $state('');
  let error = $state('');
  // Card heights, so a short poll leaves no gap below it on wide screens.
  let heights = $state<Record<string, number>>({});

  const me = $derived(currentMemberId ?? '');
  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const people = (ids: string[]) => ids.flatMap((id) => memberById.get(id) ?? []);
  const shown = $derived(
    polls.map((poll) => (answers[poll.id] ? withPollAnswer(poll, me, answers[poll.id]) : poll))
  );
  const votesPoll = $derived(shown.find((poll) => poll.id === votesId));

  onMount(() => {
    const refresh = () => {
      if (!document.hidden && !editor) void refreshAll();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  });

  function votersOf(poll: Poll) {
    const ids = new Set(poll.options.flatMap((option) => option.votes));
    return members.filter((member) => ids.has(member.id));
  }

  async function submit(action: string, fields: Record<string, string>) {
    const result = await postAction(action, fields);
    if (result.ok) await refreshAll();
    return result;
  }

  const saving = new Set<string>();
  async function answer(poll: Poll, next: string[]) {
    if (!me) return;
    answers[poll.id] = next;
    error = '';
    // One request at a time per poll, so quick taps are saved in order.
    if (saving.has(poll.id)) return;
    saving.add(poll.id);
    let sent: string[];
    let result;
    do {
      sent = answers[poll.id];
      result = await postAction('answerPoll', {
        id: poll.id,
        options: JSON.stringify(sent)
      });
    } while (result.ok && answers[poll.id] !== sent);
    saving.delete(poll.id);
    if (!result.ok) {
      error = result.error;
      delete answers[poll.id];
    }
    await refreshAll();
    if (answers[poll.id] === sent) delete answers[poll.id];
  }
</script>

<section class="polls" aria-label="Polls">
  <div class="section-heading">
    <div class="section-title">
      <h2>Polls</h2>
      <CopyLinkButton
        url={buildTripUrl(tripId, { tab: 'polls' })}
        label="Copy section link"
        onCopy={onCopyUrl}
      />
    </div>
    {#if me}
      <button class="btn primary" onclick={() => (editor = {})}><Plus size={16} />New poll</button>
    {/if}
  </div>

  {#if error}<p class="form-error" role="alert">{error}</p>{/if}

  {#if shown.length}
    <div class="list" class:packed={shown.every((poll) => heights[poll.id])}>
      {#each shown as poll (poll.id)}
        {@const waiting = !poll.closed && poll.waiting.includes(me)}
        {@const others = people(poll.waiting.filter((id) => id !== me))}
        {@const voters = votersOf(poll)}
        <article
          class="poll"
          class:closed={poll.closed}
          class:highlighted={highlightedTarget === `poll:${poll.id}`}
          data-poll-id={poll.id}
          bind:offsetHeight={heights[poll.id]}
          style:--height={heights[poll.id]}
          aria-labelledby="poll-{poll.id}"
        >
          <header>
            <h3 id="poll-{poll.id}">{poll.question}</h3>
            <div class="actions">
              <CopyLinkButton
                url={buildTripUrl(tripId, { tab: 'polls', poll: poll.id })}
                label="Copy poll link"
                onCopy={onCopyUrl}
              />
              {#if me}<button
                  type="button"
                  class="icon-btn sm"
                  aria-label="Edit poll: {poll.question}"
                  onclick={() => (editor = { poll })}><Pencil size={15} /></button
                >{/if}
            </div>
            <p>
              {#if poll.closed}<span class="chip"><Lock size={13} />Closed</span>
              {:else if waiting}<span class="chip todo">Your vote is missing</span>{/if}
              {#if voters.length}
                <span class="faces" role="group" aria-label="Voted"
                  >{#each voters as member (member.id)}<MemberAvatar {member} />{/each}</span
                >
              {/if}
              {#if !poll.closed && others.length}
                <span class="missing">
                  Waiting for
                  <span class="faces"
                    >{#each others as member (member.id)}<MemberAvatar {member} />{/each}</span
                  >
                </span>
              {/if}
            </p>
          </header>

          <PollRows
            {poll}
            memberId={me}
            voterCount={voters.length}
            {people}
            onToggle={(optionId) => answer(poll, toggledAnswer(poll, me, optionId))}
            onAdd={(title) => submit('addPollOption', { id: poll.id, title })}
          />

          <footer>
            {#if voters.length}
              <button type="button" class="view-votes" onclick={() => (votesId = poll.id)}
                >View votes ({voters.length})</button
              >
            {:else}
              <span class="no-votes">No votes</span>
            {/if}
          </footer>
        </article>
      {/each}
    </div>
  {:else}
    <div class="empty-state">
      <Vote size={36} strokeWidth={1.3} />
      <h3>No polls</h3>
    </div>
  {/if}
</section>

{#if editor}
  <Modal
    open
    title={editor.poll ? 'Edit poll' : 'New poll'}
    width="min(calc(100vw - 24px), 540px)"
    onClose={() => (editor = null)}
  >
    <PollEditor {...editor} onSubmit={submit} onClose={() => (editor = null)} />
  </Modal>
{/if}

{#if votesPoll}
  <Modal open title={votesPoll.question} onClose={() => (votesId = '')}>
    <dl>
      {#each [...votesPoll.options].sort((a, b) => b.votes.length - a.votes.length) as option (option.id)}
        <dt>{option.title}<span>{option.votes.length}</span></dt>
        <dd>
          {#each people(option.votes) as member (member.id)}<NameBubble {...member} />{/each}
        </dd>
      {/each}
      {#if votesPoll.waiting.length}
        <dt class="muted">Not voted<span>{votesPoll.waiting.length}</span></dt>
        <dd>
          {#each people(votesPoll.waiting) as member (member.id)}<NameBubble {...member} />{/each}
        </dd>
      {/if}
    </dl>
  </Modal>
{/if}

<style>
  .polls {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .section-heading {
    margin-bottom: 4px;
  }

  .list {
    display: grid;
    align-items: start;
    gap: 18px;
  }

  .poll {
    min-width: 0;
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  @media (min-width: 900px) {
    .list {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    /* Rows of 1px let every column fill on its own while the polls keep their order. */
    .list.packed {
      grid-auto-flow: dense;
      grid-auto-rows: 1px;
      row-gap: 0;
    }

    .packed .poll {
      grid-row: span calc(var(--height) + 18);
    }

    .poll:nth-child(odd) {
      grid-column: 1;
    }

    .poll:nth-child(even) {
      grid-column: 2;
    }
  }

  .poll.highlighted {
    outline: 2px solid var(--link);
    outline-offset: 3px;
  }

  header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 10px;
    margin-bottom: 16px;
  }

  h3 {
    font-size: 1.3125rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    margin: -4px -8px 0 0;
  }

  header p {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    font-size: 0.9375rem;
    color: var(--ink-3);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 0.875rem;
    font-weight: 600;
    background: var(--surface-sub);
    color: var(--ink-2);
  }

  .chip.todo {
    background: var(--amber-soft);
    color: var(--amber);
  }

  footer {
    display: flex;
    justify-content: center;
    margin-top: 12px;
  }

  .view-votes,
  .no-votes {
    padding: 6px 14px;
    line-height: 24px;
  }

  .view-votes {
    border-radius: 999px;
    font-weight: 600;
    color: var(--link);
  }

  .view-votes:hover {
    background: var(--surface-sub);
  }

  .no-votes {
    color: var(--ink-3);
  }

  .missing {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .faces {
    --avatar-size: 26px;
    display: inline-flex;
    padding-left: 2px;
  }

  .faces > :global(* + *) {
    margin-left: -7px;
  }

  .missing .faces > :global(* > img) {
    filter: grayscale(1);
  }

  dl {
    margin: 0;
  }

  dt {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  dt span {
    font-variant-numeric: tabular-nums;
    color: var(--ink-3);
  }

  dd {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0 18px;
  }

  @media (max-width: 820px) {
    .poll {
      padding: 16px 14px;
      border-radius: 20px;
    }
  }
</style>
