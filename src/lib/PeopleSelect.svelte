<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Check, ChevronDown, X } from '@lucide/svelte';
  import NameBubble from './NameBubble.svelte';
  import type { Member, Tag } from './types';

  let {
    members,
    selected,
    onchange,
    tags = [],
    selectedTags = [],
    onTagsChange = () => {},
    label = 'Share with'
  }: {
    members: Member[];
    selected: string[];
    onchange: (ids: string[]) => void;
    tags?: Tag[];
    selectedTags?: string[];
    onTagsChange?: (ids: string[]) => void;
    label?: string;
  } = $props();
  const id = $props.id();
  let root: HTMLDivElement, field: HTMLDivElement, input: HTMLInputElement, popup: HTMLDivElement;
  let open = $state(false),
    query = $state(''),
    active = $state(-1);
  let left = $state(0),
    top = $state(0),
    width = $state(240),
    maxHeight = $state(260);
  const chosen = $derived(members.filter((member) => selected.includes(member.id)));
  type Option = {
    id: string;
    name: string;
    color?: number;
    avatar?: string;
    kind: 'all' | 'member' | 'tag';
  };
  const chosenTags = $derived(tags.filter((tag) => selectedTags.includes(tag.id)));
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
    if (!open || !field || !popup) return;
    const rect = field.getBoundingClientRect();
    width = Math.min(Math.max(rect.width, 240), innerWidth - 24);
    left = Math.max(12, Math.min(rect.left, innerWidth - width - 12));
    const below = innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const upwards = below < 180 && above > below;
    maxHeight = Math.max(80, Math.min(260, upwards ? above - 6 : below - 6));
    const height = Math.min(popup.scrollHeight, maxHeight);
    top = upwards ? Math.max(12, rect.top - height - 6) : rect.bottom + 6;
  }
  $effect(() => {
    if (!popup) return;
    if (open) {
      popup.showPopover();
      void tick().then(place);
    } else popup.hidePopover();
  });
  $effect(() => {
    selected;
    query;
    input?.setCustomValidity(
      selected.length || chosenTags.some((tag) => tag.members.length)
        ? ''
        : 'Select at least one person.'
    );
    if (open) void tick().then(place);
  });
  onMount(() => {
    const scroll = () => place();
    document.addEventListener('scroll', scroll, true);
    return () => document.removeEventListener('scroll', scroll, true);
  });
  function choose(option: Option) {
    if (option.kind === 'all') {
      onchange(
        selected.length === members.length && !selectedTags.length
          ? []
          : members.map((member) => member.id)
      );
      onTagsChange([]);
    } else if (option.kind === 'tag') {
      onTagsChange(
        selectedTags.includes(option.id)
          ? selectedTags.filter((value) => value !== option.id)
          : [...selectedTags, option.id]
      );
    } else
      onchange(
        selected.includes(option.id)
          ? selected.filter((value) => value !== option.id)
          : [...selected, option.id]
      );
    query = '';
    active = -1;
    input.focus();
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      open = false;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open = true;
      active = options.length
        ? (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        : -1;
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (active >= 0 && options[active]) choose(options[active]);
    } else if (event.key === 'Backspace' && !query && (selected.length || selectedTags.length)) {
      if (selected.length) onchange(selected.slice(0, -1));
      else onTagsChange(selectedTags.slice(0, -1));
    } else if (event.key === 'Tab') open = false;
  }
</script>

<svelte:window
  onresize={place}
  onclick={(event) => {
    if (root && !root.contains(event.target as Node)) open = false;
  }}
/>
<div class="people-multiselect" bind:this={root}>
  <label for={id}>{label}</label>
  <div class="member-input" bind:this={field}>
    {#each chosenTags as tag (tag.id)}
      <span class="tag-pill member-chip" title={tag.name}>
        <span class="chip-name">{tag.name}</span>
        <button
          type="button"
          aria-label={`Remove tag ${tag.name}`}
          onclick={() => onTagsChange(selectedTags.filter((value) => value !== tag.id))}
          ><X size={13} aria-hidden="true" /></button
        >
      </span>
    {/each}
    {#each chosen as member (member.id)}
      <span
        class="name-bubble member-chip color-{member.color % 6}"
        class:has-avatar={Boolean(member.avatar)}
        title={member.name}
      >
        {#if member.avatar}<img
            class="name-avatar"
            src={member.avatar}
            alt=""
            width="28"
            height="28"
            decoding="async"
          />{/if}
        <span class="chip-name">{member.name}</span>
        <button
          type="button"
          aria-label={`Remove ${member.name}`}
          onclick={() => onchange(selected.filter((value) => value !== member.id))}
          ><X size={13} aria-hidden="true" /></button
        >
      </span>
    {/each}
    <input
      {id}
      bind:this={input}
      bind:value={query}
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={`${id}-options`}
      aria-activedescendant={open && active >= 0 ? `${id}-option-${active}` : undefined}
      onfocus={() => (open = true)}
      oninput={() => {
        open = true;
        active = -1;
      }}
      onkeydown={key}
    />
    <button
      class="member-toggle"
      type="button"
      aria-label={`Choose ${label.toLowerCase()}`}
      onclick={() => {
        open = !open;
        if (open) input.focus();
      }}><ChevronDown size={18} aria-hidden="true" /></button
    >
  </div>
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
    <div
      class="member-options-scroll native-scroll"
      style:max-height={`${Math.max(0, maxHeight - 14)}px`}
    >
      {#each options as member, index (`${member.kind}-${member.id}`)}
        {@const checked =
          member.kind === 'all'
            ? selected.length === members.length && !selectedTags.length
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
          {#if member.kind === 'all'}<span>Everyone</span>{:else if member.kind === 'tag'}<span
              class="tag-pill">{member.name}</span
            >{:else}<NameBubble
              name={member.name}
              color={member.color}
              avatar={member.avatar}
            />{/if}
          {#if checked}<Check size={16} aria-hidden="true" />{/if}
        </button>
      {:else}<p>No matches</p>{/each}
    </div>
  </div>
</div>

<style>
  .people-multiselect {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .member-input {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-height: 46px;
    padding: 6px 8px;
    border: 1.5px solid transparent;
    border-radius: 12px;
    background: var(--surface-sub);
    color: var(--ink);
    min-width: 0;
    transition:
      border-color 0.15s ease,
      background 0.15s ease;
  }
  .member-input:focus-within {
    background: color-mix(in srgb, var(--surface-sub) 82%, var(--ink) 6%);
    border-color: var(--line-strong);
  }
  .member-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 4px 6px;
  }
  .member-chip.has-avatar {
    gap: 6px;
    padding: 2px 6px 2px 2px;
  }
  .chip-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .member-chip button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    flex-shrink: 0;
  }
  input {
    flex: 1;
    width: 24px;
    min-width: 24px;
    min-height: 28px;
    padding: 0 4px;
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  input:focus {
    outline: none;
  }
  .member-toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 2px;
    height: 28px;
    margin-left: auto;
  }
  .member-toggle :global(svg) {
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .member-input:has(input[aria-expanded='true']) .member-toggle :global(svg) {
    transform: rotate(180deg);
  }
  .member-options {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 6px;
    border: 0;
    border-radius: 14px;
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
  .member-options button {
    display: flex;
    width: 100%;
    min-height: 42px;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    text-align: left;
    border-radius: 9px;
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
    padding: 8px;
  }
  .member-input :global(.field-error) {
    flex-basis: 100%;
  }
</style>
