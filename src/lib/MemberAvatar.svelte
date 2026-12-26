<script lang="ts">
  import { UserRound } from '@lucide/svelte';
  import type { Member } from '#lib/types.ts';
  let { member }: { member: Member } = $props();
</script>

<span class="avatar color-{member.color % 6}" title={member.name}>
  {#if member.avatar}<img src={member.avatar} alt={member.name} decoding="async" />
  {:else}<UserRound size={15} aria-label={member.name} />{/if}
</span>

<style>
  .avatar {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: var(--avatar-size, 28px);
    height: var(--avatar-size, 28px);
    border-radius: 50%;
    overflow: hidden;
    box-shadow: 0 0 0 2px var(--avatar-ring, var(--surface));
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .color-1 {
    background: var(--pill-1-bg);
    color: var(--pill-1-fg);
  }
  .color-2 {
    background: var(--pill-2-bg);
    color: var(--pill-2-fg);
  }
  .color-3 {
    background: var(--pill-3-bg);
    color: var(--pill-3-fg);
  }
  .color-4 {
    background: var(--pill-4-bg);
    color: var(--pill-4-fg);
  }
  .color-5 {
    background: var(--pill-5-bg);
    color: var(--pill-5-fg);
  }
</style>
