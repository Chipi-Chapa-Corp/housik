<script lang="ts">
  import type { PlateSize } from '#lib/types.ts';

  let { size }: { size: PlateSize } = $props();

  /** How much of the plate the food covers. */
  const COVERS = { none: 0, bite: 0.42, small: 0.58, normal: 0.74, big: 0.94 };
  const cover = $derived(COVERS[size]);
</script>

<svg aria-hidden="true" width="62" height="30" viewBox="0 0 62 30">
  <ellipse class:none={!cover} cx="31" cy="15" rx="30" ry="14" />
  {#if cover}<ellipse class="food" cx="31" cy="14" rx={29 * cover} ry={12.5 * cover} />{/if}
</svg>

<style>
  svg {
    max-width: 100%;
  }

  ellipse {
    fill: var(--surface);
    stroke: var(--ink-3);
    stroke-width: 1.5;
  }

  .none {
    fill: none;
    stroke-dasharray: 4 4;
  }

  .food {
    fill: #e0a43a;
    stroke: none;
  }
</style>
