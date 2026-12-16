<script lang="ts">
  import type { Sky } from './server/weather';

  let { sky, night }: { sky: Sky | null; night: boolean } = $props();
  const id = $props.id();
</script>

<svg
  width="60"
  height="56"
  viewBox="0 0 64 60"
  role="img"
  aria-label={sky || 'Conditions unavailable'}
>
  <defs>
    <radialGradient id="{id}-sun" cx="38%" cy="28%" r="75%">
      <stop stop-color={night ? '#d9dcff' : '#ffe882'} />
      <stop offset="1" stop-color={night ? '#888acb' : '#ffad2e'} />
    </radialGradient>
    <linearGradient id="{id}-cloud" x2="0" y2="1">
      <stop stop-color="#fff" />
      <stop
        offset="1"
        stop-color={sky === 'Thunderstorm' ? '#95a5c7' : night ? '#c1c6e8' : '#c4d7ed'}
      />
    </linearGradient>
  </defs>
  {#if sky === 'Clear' || sky === 'Partly cloudy'}
    <g transform={sky === 'Clear' ? 'translate(32 30)' : 'translate(23 22) scale(.8)'}>
      {#if night}
        <path d="M3-20A20 20 0 1 0 20 5 17 17 0 0 1 3-20Z" fill="url(#{id}-sun)" />
        <path
          d="M13-20l1.5 5.5L20-13l-5.5 1.5L13-6l-1.5-5.5L6-13l5.5-1.5Z M23-6l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"
          fill="#8589c7"
        />
      {:else}
        {#each Array(12) as _, i}
          <path
            d="M0 -21v-4"
            stroke="#f8ae39"
            stroke-width="3"
            stroke-linecap="round"
            transform="rotate({i * 30})"
          />
        {/each}
        <circle r="16.5" fill="url(#{id}-sun)" />
      {/if}
    </g>
  {/if}
  {#if sky && sky !== 'Clear'}
    <g
      transform={sky === 'Partly cloudy'
        ? 'translate(9 11) scale(.9)'
        : sky === 'Overcast'
          ? 'translate(0 6)'
          : ''}
    >
      {#if sky !== 'Partly cloudy'}
        <path
          fill={night ? '#939ec8' : '#9eb6d5'}
          d="M13 32a9 9 0 0 1-1-18 12 12 0 0 1 23 3 8 8 0 0 1 0 15Z"
        />
      {/if}
      <path
        d="M18 41a10 10 0 1 1 2-20 15 15 0 0 1 29 2 9 9 0 1 1 1 18Z"
        fill="url(#{id}-cloud)"
        stroke="#b1c8e1"
        stroke-width=".8"
      />
    </g>
  {/if}
  {#if sky === 'Rain'}
    <path
      d="M22 46l-3 6m14-6-4 9m15-9-3 6"
      stroke="#4594db"
      stroke-width="3.5"
      stroke-linecap="round"
    />
  {:else if sky === 'Snow'}
    {#each [20, 32, 44] as x}
      <path
        transform="translate({x} {x === 32 ? 53 : 49})"
        d="M0-4v8m-3.5-6 7 4m0-4-7 4"
        stroke="#518cc6"
        stroke-width="2"
        stroke-linecap="round"
      />
    {/each}
  {:else if sky === 'Thunderstorm'}
    <path d="M32 34h10l-8 10h6L24 59l5-12h-6Z" fill="#ffb628" />
  {:else if sky === 'Fog'}
    <path
      d="M9 39h35m-24 6h34m-39 6h28"
      stroke="#92abc1"
      stroke-width="3.5"
      stroke-linecap="round"
    />
  {/if}
</svg>

<style>
  svg {
    filter: drop-shadow(0 3px 4px #57769720);
  }
</style>
