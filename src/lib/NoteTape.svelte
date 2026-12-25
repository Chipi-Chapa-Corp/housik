<script lang="ts">
  import type { Member } from '#lib/types.ts';

  let { author }: { author: Member } = $props();
  const pill = $derived(`--pill-${author.color % 6}`);
</script>

<span class="tape" style:background="var({pill}-bg)" style:color="var({pill}-fg)"
  >{author.name}</span
>

<style>
  .tape {
    position: absolute;
    z-index: 3;
    top: -13px;
    inset-inline: 0;
    width: fit-content;
    margin-inline: auto;
    max-width: 90%;
    padding: 3px 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8125rem;
    line-height: 20px;
    font-weight: 650;
    pointer-events: none;
    clip-path: polygon(
      0 0,
      100% 0,
      calc(100% - 4px) 17%,
      100% 34%,
      calc(100% - 4px) 50%,
      100% 67%,
      calc(100% - 4px) 84%,
      100% 100%,
      0 100%,
      4px 84%,
      0 67%,
      4px 50%,
      0 34%,
      4px 17%
    );
  }
</style>
