<script lang="ts">
  let {
    name,
    color = 0,
    avatar = ''
  }: { name: string; color?: number; avatar?: string } = $props();
</script>

<span class="name-bubble color-{color % 6}" class:has-avatar={Boolean(avatar)}
  >{#if avatar}<img
      class="name-avatar"
      src={avatar}
      alt=""
      width="24"
      height="24"
      decoding="async"
    />{/if}<span>{name}</span></span
>
