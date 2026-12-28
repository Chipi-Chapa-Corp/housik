<script lang="ts">
  import { formatCount, type ShoppingUse } from '#lib/food.ts';

  let { use }: { use: ShoppingUse } = $props();
</script>

{formatCount(use.portions)}
{use.portions === 1 ? 'portion' : 'portions'}{#if use.each !== use.amount}{' '}<span
    >× {use.each}</span
  >{/if}

<style>
  span {
    white-space: nowrap;
  }
</style>
