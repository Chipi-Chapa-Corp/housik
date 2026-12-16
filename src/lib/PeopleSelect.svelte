<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Check, ChevronDown, Users } from '@lucide/svelte';
  import NameBubble from './NameBubble.svelte';
  import type { Member, Tag } from './types';

  let {
    members,
    selected,
    onchange,
    tags = [],
    selectedTags = [],
    onTagsChange = () => {},
    label = 'Share with',
    subtle = false
  }: {
    members: Member[];
    selected: string[];
    onchange: (ids: string[]) => void;
    tags?: Tag[];
    selectedTags?: string[];
    onTagsChange?: (ids: string[]) => void;
    label?: string;
    subtle?: boolean;
  } = $props();

  const id = $props.id();
  let root: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let input: HTMLInputElement;
  let popup: HTMLDivElement;
  let open = $state(false);
  let query = $state('');
  let active = $state(-1);
  let left = $state(0);
  let top = $state(0);
  let width = $state(260);
  let maxHeight = $state(280);

  type Option = {
    id: string;
    name: string;
    color?: number;
    avatar?: string;
    kind: 'all' | 'member' | 'tag';
  };

  const chosen = $derived(members.filter((member) => selected.includes(member.id)));
  const chosenTags = $derived(tags.filter((tag) => selectedTags.includes(tag.id)));
  const isEveryone = $derived(
    members.length > 0 && selected.length === members.length && chosenTags.length === 0
  );
  const hasSelection = $derived(
    selected.length > 0 || chosenTags.some((tag) => tag.members.length > 0)
  );

  const summary = $derived.by(() => {
    if (isEveryone) return { text: 'Everyone', count: members.length, custom: false, empty: false };
    const names = [...chosenTags.map((tag) => tag.name), ...chosen.map((member) => member.name)];
    if (!names.length) return { text: 'No one', count: 0, custom: false, empty: true };
    if (names.length <= 2) return { text: names.join(', '), count: 0, custom: true, empty: false };
    return { text: `${names.length} selected`, count: 0, custom: true, empty: false };
  });

  const options = $derived<Option[]>([
    ...(!query ? [{ id: '__all', name: 'Everyone', kind: 'all' as const }] : []),
    ...tags
      .filter((tag) => tag.name.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()))
      .map((tag) => ({ ...tag, kind: 'tag' as const })),
    ...members
      .filter((member) =>
        member.name.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())
      )
      .map((member) => ({ ...member, kind: 'member' as const }))
  ]);

  function place() {
    if (!open || !trigger || !popup) return;
    const rect = trigger.getBoundingClientRect();
    width = Math.min(Math.max(rect.width, 260), innerWidth - 24);
    left = Math.max(12, Math.min(rect.left, innerWidth - width - 12));
    const below = innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const upwards = below < 200 && above > below;
    maxHeight = Math.max(120, Math.min(300, upwards ? above - 6 : below - 6));
    const height = Math.min(popup.scrollHeight, maxHeight);
    top = upwards ? Math.max(12, rect.top - height - 6) : rect.bottom + 6;
  }

  $effect(() => {
    if (!popup) return;
    if (open) {
      popup.showPopover();
      void tick().then(() => {
        place();
        input?.focus();
      });
    } else {
      query = '';
      active = -1;
      if (popup.matches(':popover-open')) popup.hidePopover();
    }
  });

  $effect(() => {
    selected;
    query;
    if (open) void tick().then(place);
  });

  onMount(() => {
    const scroll = () => place();
    document.addEventListener('scroll', scroll, true);
    return () => document.removeEventListener('scroll', scroll, true);
  });

  function choose(option: Option) {
    if (option.kind === 'all') {
      onchange(isEveryone ? [] : members.map((member) => member.id));
      onTagsChange([]);
    } else if (option.kind === 'tag') {
      onTagsChange(
        selectedTags.includes(option.id)
          ? selectedTags.filter((value) => value !== option.id)
          : [...selectedTags, option.id]
      );
    } else {
      onchange(
        selected.includes(option.id)
          ? selected.filter((value) => value !== option.id)
          : [...selected, option.id]
      );
    }
    query = '';
    active = -1;
    input?.focus();
  }

  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      open = false;
      trigger?.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = options.length
        ? (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        : -1;
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (active >= 0 && options[active]) choose(options[active]);
    } else if (event.key === 'Tab') {
      open = false;
    }
  }
</script>

<svelte:window
  onresize={place}
  onclick={(event) => {
    const target = event.target as Node;
    if (open && root && !root.contains(target) && (!popup || !popup.contains(target))) open = false;
  }}
/>

<div class="people-picker" bind:this={root}>
  <button
    bind:this={trigger}
    type="button"
    class="share-pill"
    class:subtle
    class:custom={summary.custom}
    class:empty={!hasSelection}
    aria-label={label}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={`${id}-options`}
    onclick={() => (open = !open)}
  >
    <Users size={14} aria-hidden="true" />
    <span class="share-pill-text">
      {summary.text}{#if summary.count > 0}<span class="share-pill-count">({summary.count})</span
        >{/if}
    </span>
    <ChevronDown size={14} class="share-pill-chev" aria-hidden="true" />
  </button>

  <div
    class="member-options"
    bind:this={popup}
    id={`${id}-options`}
    popover="manual"
    role="listbox"
    aria-label={label}
    aria-multiselectable="true"
    style:left={`${left}px`}
    style:top={`${top}px`}
    style:width={`${width}px`}
    style:max-height={`${maxHeight}px`}
  >
    <div class="options-search">
      <input
        {id}
        bind:this={input}
        bind:value={query}
        role="combobox"
        autocomplete="off"
        placeholder="Filter people or tags"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={open && active >= 0 ? `${id}-option-${active}` : undefined}
        oninput={() => (active = -1)}
        onkeydown={key}
      />
    </div>
    <div
      class="member-options-scroll native-scroll"
      style:max-height={`${Math.max(80, maxHeight - 52)}px`}
    >
      {#each options as member, index (`${member.kind}-${member.id}`)}
        {@const checked =
          member.kind === 'all'
            ? isEveryone
            : member.kind === 'tag'
              ? selectedTags.includes(member.id)
              : selected.includes(member.id)}
        <button
          type="button"
          role="option"
          id={`${id}-option-${index}`}
          aria-selected={checked}
          tabindex="-1"
          class:active={active === index}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => choose(member)}
          onkeydown={key}
        >
          {#if member.kind === 'all'}
            <span class="all-option">Everyone</span>
          {:else if member.kind === 'tag'}
            <span class="tag-pill">{member.name}</span>
          {:else}
            <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
          {/if}
          {#if checked}<Check size={16} aria-hidden="true" />{/if}
        </button>
      {:else}
        <p>No matches</p>
      {/each}
    </div>
  </div>
</div>

<style>
  .people-picker {
    display: inline-flex;
    min-width: 0;
    max-width: 100%;
  }
  .share-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    max-width: 100%;
    padding: 6px 11px;
    border: 0;
    border-radius: 10px;
    background: var(--surface-sub);
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
    transition:
      background-color 0.15s var(--ease),
      color 0.15s var(--ease);
  }
  .share-pill.subtle {
    min-height: 32px;
    padding: 5px 10px;
    border-radius: 999px;
    background: var(--surface);
    color: var(--ink-2);
  }
  .share-pill:hover {
    background: color-mix(in srgb, var(--surface-sub) 75%, var(--ink) 12%);
    color: var(--ink);
  }
  .share-pill.subtle:hover {
    background: color-mix(in srgb, var(--surface) 82%, var(--ink) 10%);
  }
  .share-pill.custom {
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }
  .share-pill.empty {
    background: var(--red-soft);
    color: var(--red);
  }
  .share-pill-text {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .share-pill-count {
    color: var(--ink-3);
    font-weight: 500;
  }
  .share-pill :global(.share-pill-chev) {
    flex-shrink: 0;
    opacity: 0.65;
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .share-pill[aria-expanded='true'] :global(.share-pill-chev) {
    transform: rotate(180deg);
  }
  .member-options {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 6px;
    border: 0;
    border-radius: 16px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    overflow: hidden;
  }
  .member-options:popover-open {
    animation: select-pop-in 0.15s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  @keyframes select-pop-in {
    from {
      opacity: 0;
      transform: translateY(-5px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  .options-search {
    padding: 2px 2px 6px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 4px;
  }
  .options-search input {
    width: 100%;
    min-height: 34px;
    padding: 5px 10px;
    border: 0;
    border-radius: 9px;
    background: var(--surface-sub);
    color: var(--ink);
    font-size: 0.875rem;
    box-shadow: none;
  }
  .options-search input:focus {
    outline: none;
    box-shadow: none;
    background: color-mix(in srgb, var(--surface-sub) 82%, var(--ink) 6%);
  }
  .member-options button {
    display: flex;
    width: 100%;
    min-height: 38px;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    text-align: left;
    border-radius: 9px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
  }
  .all-option {
    padding-left: 4px;
  }
  .member-options button.active,
  .member-options button:hover {
    background: var(--surface-sub);
  }
  .member-options :global(.name-bubble) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .member-options p {
    padding: 8px 10px;
    font-size: 0.875rem;
    color: var(--ink-3);
  }
</style>
