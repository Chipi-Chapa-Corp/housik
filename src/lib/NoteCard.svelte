<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ArrowUpRight, Check, Copy, Phone } from '@lucide/svelte';
  import { encode } from 'uqr';
  import NoteTape from '#lib/NoteTape.svelte';
  import NoteText from '#lib/NoteText.svelte';
  import { isLongText, wifiQrPayload } from '#lib/note-shape.ts';
  import type { Member, NoteContent } from '#lib/types.ts';

  let {
    note,
    author,
    onCopy,
    overlay
  }: {
    note: NoteContent;
    author: Member;
    onCopy: (text: string) => Promise<boolean>;
    overlay?: Snippet;
  } = $props();

  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  async function copy(text: string) {
    copied = await onCopy(text);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = false), 1500);
  }

  function qrPath(ssid: string, password: string) {
    const { size, data } = encode(wifiQrPayload(ssid, password), { ecc: 'M', border: 0 });
    const path = data
      .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
      .join('');
    return { size, path };
  }
</script>

{#snippet copyButton(value: string, text: string)}
  <button type="button" class="action" aria-label="Copy {value}" onclick={() => copy(value)}>
    {#if copied}<Check size={16} />{:else}<Copy size={16} />{/if}{#if text}<span>{text}</span>{/if}
  </button>
{/snippet}

<div
  class="note {note.kind}"
  data-long={(note.kind !== 'drawing' && isLongText(note.body)) || undefined}
>
  <div class="skin">
    {#if note.kind === 'text'}
      <NoteText text={note.body} />
    {:else if note.kind === 'drawing'}
      <svg viewBox="0 0 200 150" role="img" aria-label="Drawing">
        {#each note.body.split('\n') as stroke}<path d={stroke} />{/each}
      </svg>
    {:else}
      {#if note.kind === 'wifi'}
        {@const { ssid, password } = note.fields}
        {@const qr = qrPath(ssid, password)}
        <svg
          class="qr"
          viewBox="-2 -2 {qr.size + 4} {qr.size + 4}"
          shape-rendering="crispEdges"
          role="img"
          aria-label="Wi-Fi QR code"><path d={qr.path} /></svg
        >
        <strong>{ssid}</strong>
        {#if password}{@render copyButton(password, password)}{/if}
      {:else if note.kind === 'code'}
        {@const { code, label } = note.fields}
        {#if code.length > 12}
          <strong>{code}</strong>
        {:else}
          <div class="digits" class:long={code.length > 6} role="img" aria-label={code}>
            {#each code as digit}<span>{digit}</span>{/each}
          </div>
        {/if}
        {#if label}<span class="label">{label}</span>{/if}
        {@render copyButton(code, 'Copy')}
      {:else if note.kind === 'time'}
        {@const { time, day, label } = note.fields}
        <div class="stub">
          <strong class:long={time.length > 5}>{time}</strong><span>{day}</span>
        </div>
        {#if label}<p>{label}</p>{/if}
      {:else if note.kind === 'phone'}
        {@const { number, label } = note.fields}
        <strong>{label || number}</strong>
        {#if label}<span class="label">{number}</span>{/if}
        <div class="row">
          <a class="action" href="tel:{number.replace(/[^\d+]/g, '')}" draggable="false"
            ><Phone size={16} />Call</a
          >
          {@render copyButton(number, '')}
        </div>
      {:else}
        {@const { url, label } = note.fields}
        {@const host = new URL(url).hostname.replace(/^www\./, '')}
        <a class="stamp" href={url} target="_blank" rel="noopener noreferrer" draggable="false">
          <strong>{label || host}</strong>
          <span class="host"><span>{host}</span><ArrowUpRight size={18} /></span>
        </a>
      {/if}
      {#if note.body}<div class="details"><NoteText text={note.body} /></div>{/if}
    {/if}
    {@render overlay?.()}
  </div>
  <NoteTape {author} />
</div>

<style>
  .note {
    position: relative;
    container: note / inline-size;
    filter: var(--shadow-ticket);
  }

  .skin {
    position: relative;
    background: var(--paper);
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .skin a,
  .action {
    position: relative;
    z-index: 2;
  }

  strong {
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }

  .label {
    font-size: 0.875rem;
    line-height: 1.35;
    font-weight: 550;
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }

  .details {
    margin-top: 12px;
    text-align: left;
  }

  .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-width: 40px;
    min-height: 40px;
    padding: 6px 12px;
    border-radius: 999px;
    background: var(--surface-sub);
    font-size: 0.875rem;
    font-weight: 650;
  }

  .action:hover {
    background: var(--cta-bg);
    color: var(--cta-fg);
  }

  .text .skin {
    min-height: 130px;
    padding: 29px 18px 23px;
    border-radius: 4px;
    background: var(--note-rules), var(--paper);
    clip-path: polygon(0 0, 100% 0, 100% calc(100% - 20px), calc(100% - 20px) 100%, 0 100%);
  }

  .text .skin::after {
    content: '';
    position: absolute;
    right: 0;
    bottom: 0;
    width: 20px;
    height: 20px;
    border-top-left-radius: 5px;
    background: color-mix(in srgb, var(--paper) 88%, var(--ink));
  }

  .drawing .skin {
    padding: 18px 8px 8px;
    border-radius: 4px;
  }

  .drawing svg {
    display: block;
    width: 100%;
    fill: none;
    stroke: var(--ink);
    stroke-width: 3.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .wifi .skin,
  .code .skin {
    display: grid;
    gap: 10px;
    padding: 28px 16px 14px;
    border-radius: 20px;
    text-align: center;
  }

  .qr {
    width: min(100%, 124px);
    justify-self: center;
    border-radius: 12px;
    background: #ffffff;
    fill: #16181c;
  }

  .wifi strong {
    font-size: 1.0625rem;
  }

  .digits {
    display: flex;
    justify-content: center;
    gap: 4px;
    font-size: 1.75rem;
    font-weight: 750;
    font-variant-numeric: tabular-nums;
  }

  .digits span {
    flex: 1;
    max-width: 36px;
    height: 50px;
    display: grid;
    place-items: center;
    border-radius: 9px;
    background: var(--surface-sub);
    box-shadow:
      inset 0 7px 7px -6px rgb(0 0 0 / 0.16),
      inset 0 -7px 7px -6px rgb(0 0 0 / 0.16);
  }

  .digits.long {
    gap: 2px;
    font-size: 1.125rem;
  }

  .digits.long span {
    border-radius: 6px;
  }

  .time .skin {
    --stub: 92px;
    --notch: 8px;
    border-radius: 18px;
    mask-image:
      radial-gradient(circle var(--notch) at 0 var(--stub), transparent 96%, #000 100%),
      radial-gradient(circle var(--notch) at 100% var(--stub), transparent 96%, #000 100%);
    mask-composite: intersect;
  }

  .stub {
    height: var(--stub);
    padding: 24px 18px 0;
    border-bottom: 2px dashed var(--line-strong);
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    align-content: center;
    justify-content: space-between;
    column-gap: 8px;
    font-size: 0.9375rem;
    font-weight: 650;
    color: var(--ink-2);
  }

  .stub strong {
    font-size: 2.125rem;
    line-height: 1;
    font-weight: 750;
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
  }

  .stub strong.long {
    font-size: 1.5rem;
  }

  .time p {
    padding: 14px 18px 18px;
    line-height: 1.3;
    font-weight: 600;
  }

  .time .details {
    padding: 0 18px 18px;
  }

  .phone .skin {
    display: grid;
    justify-items: start;
    gap: 3px;
    padding: 26px 16px 16px 26px;
    clip-path: polygon(22px 0, 100% 0, 100% 100%, 22px 100%, 0 calc(100% - 24px), 0 24px);
  }

  .phone strong {
    font-size: 1.125rem;
  }

  .row {
    display: flex;
    gap: 6px;
    margin-top: 9px;
  }

  .link .skin {
    padding: 26px 18px 18px;
    mask:
      radial-gradient(circle 5px at 50% 0, transparent 96%, #000) 50% 0 / 16px 51% repeat-x,
      radial-gradient(circle 5px at 50% 100%, transparent 96%, #000) 50% 100% / 16px 51% repeat-x;
  }

  .stamp {
    display: grid;
    gap: 14px;
  }

  .stamp strong {
    font-size: 1.1875rem;
    line-height: 1.15;
  }

  .host {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--link);
  }

  @container note (max-width: 190px) {
    .digits {
      gap: 3px;
      font-size: 1.3125rem;
    }

    .digits span {
      height: 44px;
    }

    .digits.long {
      gap: 1px;
      font-size: 0.875rem;
    }

    .stub {
      padding-inline: 14px;
    }

    .stub strong {
      font-size: 1.8125rem;
    }

    .stub strong.long {
      font-size: 1.25rem;
    }

    .phone .skin {
      padding-inline: 20px 10px;
    }

    .phone .label {
      font-size: 0.8125rem;
    }
  }
</style>
