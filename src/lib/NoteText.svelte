<script lang="ts">
  import { Square, SquareCheck } from '@lucide/svelte';
  import { Marked, type MarkedToken, type Token } from 'marked';

  let { text }: { text: string } = $props();

  const markdown = new Marked({ gfm: true, breaks: true });
  const FOLD_ABOVE_HEIGHT = 624;

  const tokens = $derived(markdown.lexer(text));
  let height = $state(0);
  let expanded = $state(false);
  const foldable = $derived(height > FOLD_ABOVE_HEIGHT);

  const typed = (list: Token[]) => list as MarkedToken[];
  function raiseWhenScrollable(table: HTMLElement) {
    const observer = new ResizeObserver(() => {
      table.style.zIndex = table.scrollWidth > table.clientWidth ? '2' : 'auto';
    });
    observer.observe(table);
    return () => observer.disconnect();
  }

  const isSafeLink = (href: string) => /^(?:https?|mailto|tel):/i.test(href);
</script>

{#snippet link(href: string, label: Token[], fallback: string)}
  {#if isSafeLink(href)}<a {href} target="_blank" rel="noopener noreferrer" draggable="false"
      >{#if label.length}{@render content(label)}{:else}{fallback}{/if}</a
    >{:else}{fallback}{/if}
{/snippet}

{#snippet content(list: Token[])}
  {#each typed(list) as token}{#if token.type === 'heading'}<svelte:element
        this={`h${Math.min(token.depth + 2, 6)}`}
        class="heading level-{token.depth}">{@render content(token.tokens)}</svelte:element
      >{:else if token.type === 'paragraph'}<p>{@render content(token.tokens)}</p>
    {:else if token.type === 'list'}<svelte:element
        this={token.ordered ? 'ol' : 'ul'}
        start={token.start === '' ? undefined : token.start}
        >{#each token.items as item}<li class:task={item.task}>
            {@render content(item.tokens)}
          </li>{/each}</svelte:element
      >{:else if token.type === 'checkbox'}<span
        class="checkbox"
        role="img"
        aria-label={token.checked ? 'Done' : 'Not done'}
        >{#if token.checked}<SquareCheck size={17} />{:else}<Square size={17} />{/if}</span
      >{:else if token.type === 'blockquote'}<blockquote>
        {@render content(token.tokens)}
      </blockquote>
    {:else if token.type === 'code'}<pre><code>{token.text}</code></pre>
    {:else if token.type === 'table'}<div class="table" {@attach raiseWhenScrollable}>
        <table>
          <thead
            ><tr
              >{#each token.header as cell}<th style:text-align={cell.align}
                  >{@render content(cell.tokens)}</th
                >{/each}</tr
            ></thead
          >
          <tbody
            >{#each token.rows as row}<tr
                >{#each row as cell}<td style:text-align={cell.align}
                    >{@render content(cell.tokens)}</td
                  >{/each}</tr
              >{/each}</tbody
          >
        </table>
      </div>
    {:else if token.type === 'hr'}<hr />
    {:else if token.type === 'br'}<br />
    {:else if token.type === 'strong'}<strong>{@render content(token.tokens)}</strong
      >{:else if token.type === 'em'}<em>{@render content(token.tokens)}</em
      >{:else if token.type === 'del'}<del>{@render content(token.tokens)}</del
      >{:else if token.type === 'codespan'}<code>{token.text}</code
      >{:else if token.type === 'link'}{@render link(
        token.href,
        token.tokens,
        token.text
      )}{:else if token.type === 'image'}{@render link(
        token.href,
        [],
        token.text || token.href
      )}{:else if token.type === 'text' && token.tokens}{@render content(
        token.tokens
      )}{:else if token.type === 'text' || token.type === 'escape' || token.type === 'html'}{token.text}{/if}{/each}
{/snippet}

<div class="clip" class:folded={foldable && !expanded}>
  <div class="text" bind:offsetHeight={height}>{@render content(tokens)}</div>
</div>
{#if foldable}
  <button type="button" onclick={() => (expanded = !expanded)}
    >{expanded ? 'Show less' : 'Show more'}</button
  >
{/if}

<style>
  .folded {
    max-height: 468px;
    overflow: hidden;
  }

  .text {
    line-height: 26px;
    font-weight: 500;
  }

  .heading {
    margin: 0;
    font-size: 1rem;
    line-height: 26px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .text > :global(* + *) {
    margin-top: 26px;
  }

  .text > :global(.heading + *) {
    margin-top: 0;
  }

  .level-1 {
    font-size: 1.375rem;
  }

  .level-2 {
    font-size: 1.1875rem;
  }

  strong {
    font-weight: 700;
  }

  em {
    font-synthesis: style;
  }

  a {
    position: relative;
    z-index: 2;
    color: var(--link);
  }

  ul,
  ol {
    margin: 0;
    padding-left: 22px;
  }

  li.task {
    list-style: none;
    margin-left: -22px;
  }

  .checkbox {
    display: inline-flex;
    margin-right: 7px;
    vertical-align: -3px;
    color: var(--ink-2);
  }

  blockquote {
    margin: 0;
    padding-left: 12px;
    border-left: 3px solid var(--line-strong);
    color: var(--ink-2);
  }

  code,
  pre {
    border-radius: 5px;
    background: var(--surface-sub);
    font-family: ui-monospace, Menlo, Consolas, 'Liberation Mono', monospace;
    font-size: 0.875rem;
  }

  code {
    padding: 2px 5px;
    line-height: 0;
  }

  pre {
    margin: 0;
    padding: 0 10px;
    white-space: pre-wrap;
  }

  pre code {
    padding: 0;
    line-height: inherit;
  }

  .table {
    position: relative;
    overflow-x: auto;
    scrollbar-width: none;
  }

  table {
    border-collapse: collapse;
  }

  th,
  td {
    padding: 0 18px 0 0;
    text-align: left;
    vertical-align: top;
    overflow-wrap: normal;
  }

  th {
    font-weight: 700;
  }

  hr {
    height: 26px;
    border: 0;
    background: linear-gradient(var(--line-strong), var(--line-strong)) 0 50% / 100% 2px no-repeat;
  }

  button {
    position: relative;
    z-index: 2;
    display: block;
    height: 26px;
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--link);
  }
</style>
