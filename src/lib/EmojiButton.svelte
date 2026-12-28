<script lang="ts">
  import { ImagePlus, Pencil, SmilePlus, Trash2 } from '@lucide/svelte';
  import { EMOJI_CHOICES, emojisIn } from '#lib/food.ts';
  import FoodPicture from '#lib/FoodPicture.svelte';

  let {
    emoji,
    image = '',
    name,
    open = $bindable(false),
    missing = false,
    uploading = false,
    onChange,
    onUploadImage,
    onRemoveImage
  }: {
    emoji: string;
    image?: string;
    name: string;
    open?: boolean;
    missing?: boolean;
    uploading?: boolean;
    onChange: (emoji: string) => void;
    onUploadImage?: (file: File) => void;
    onRemoveImage?: () => void;
  } = $props();

  let root = $state<HTMLElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let text = $state('');
  let composing = false;
  const wrong = $derived(text.trim() !== '' && !emojisIn(text).length);

  function choose(next: string) {
    open = false;
    text = '';
    onChange(next);
  }

  function typed() {
    const found = emojisIn(text).at(-1);
    if (found && !composing) choose(found);
  }

  /** On a phone this would open the keyboard on top of the emojis. */
  function focusWithMouse(node: HTMLInputElement) {
    if (matchMedia('(pointer: fine)').matches) node.focus();
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && root && !event.composedPath().includes(root)) open = false;
  }}
/>

<span
  class="emoji"
  bind:this={root}
  role="presentation"
  onkeydown={(event) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      open = false;
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement)
      event.preventDefault();
  }}
>
  <button
    type="button"
    class="current"
    class:none={!image && !emoji && !name}
    class:missing
    aria-label={name ? `Change the picture or emoji of ${name}` : 'Choose an emoji'}
    aria-expanded={open}
    onclick={() => {
      open = !open;
      text = '';
    }}
  >
    {#if image || emoji || name}<FoodPicture {emoji} {image} title={name} /><i
        ><Pencil size={13} /></i
      >{:else}<SmilePlus size={26} />{/if}
  </button>
  {#if open}
    <span class="picker" role="group" aria-label="Picture or emoji">
      {#if onUploadImage}
        <span class="image-bar">
          <input
            bind:this={fileInput}
            type="file"
            accept="image/png,image/webp,image/jpeg,image/gif"
            hidden
            onchange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              open = false;
              onUploadImage(file);
            }}
          />
          <button
            type="button"
            class="img-btn"
            disabled={uploading}
            onclick={() => fileInput?.click()}
            ><ImagePlus size={15} />{image ? 'Change picture' : 'Upload picture'}</button
          >
          {#if image && onRemoveImage}
            <button
              type="button"
              class="img-btn remove"
              disabled={uploading}
              onclick={() => {
                open = false;
                onRemoveImage();
              }}><Trash2 size={15} />Use emoji</button
            >
          {/if}
        </span>
      {/if}
      <input
        bind:value={text}
        class:wrong
        placeholder="Paste or type any emoji"
        aria-label="Paste or type any emoji"
        aria-invalid={wrong}
        autocomplete="off"
        oninput={typed}
        oncompositionstart={() => (composing = true)}
        oncompositionend={() => {
          composing = false;
          typed();
        }}
        {@attach focusWithMouse}
      />
      {#if wrong}<span class="error" role="alert">That’s not an emoji</span>{/if}
      <span class="choices native-scroll">
        {#each EMOJI_CHOICES as choice (choice)}
          <button type="button" class:selected={choice === emoji} onclick={() => choose(choice)}
            >{choice}</button
          >
        {/each}
      </span>
    </span>
  {/if}
</span>

<style>
  /* The emojis open below everything that is next to the button. */
  .emoji {
    display: contents;
  }

  .current {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: var(--surface-sub);
    font-size: 2.125rem;
    line-height: 1;
  }

  .current.none {
    border: 1.5px dashed var(--line-strong);
    background: none;
    color: var(--ink-3);
  }

  .current.missing {
    border: 1.5px solid var(--red);
    color: var(--red);
  }

  i {
    position: absolute;
    right: -5px;
    bottom: -5px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--link);
    color: var(--surface);
    box-shadow: 0 0 0 2px var(--surface);
  }

  .picker {
    order: 1;
    flex: 1 0 100%;
    grid-column: 1 / -1;
    display: grid;
    gap: 6px;
    padding: 8px;
    border-radius: 18px;
    border: 1px solid var(--line-strong);
  }

  .picker input.wrong {
    border-color: var(--red);
  }

  .error {
    padding: 0 4px;
    font-size: 0.875rem;
    color: var(--red);
  }

  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
    gap: 2px;
    max-height: 216px;
    overflow-y: auto;
  }

  .choices button {
    height: 40px;
    border-radius: 10px;
    font-size: 1.5rem;
    line-height: 1;
  }

  .choices button:hover,
  .choices .selected {
    background: var(--surface-sub);
  }

  .image-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .img-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 12px;
    border-radius: 10px;
    background: var(--surface-sub);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
  }

  .img-btn.remove {
    color: var(--red);
  }
</style>
