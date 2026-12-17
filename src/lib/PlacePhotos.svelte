<script module lang="ts">
  let lastGalleryWidth = 0;
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Play } from '@lucide/svelte';
  import ImageViewer from '#lib/ImageViewer.svelte';
  import MediaThumbnail from '#lib/MediaThumbnail.svelte';
  import { refreshAll } from '$app/navigation';
  import type { PlacePhoto } from '#lib/types.ts';
  import { photoRows } from '#lib/photo-layout.ts';
  let {
    photos,
    tripId,
    selectedId = null,
    onSelect,
    onViewerChange,
    onRemoved
  }: {
    photos: PlacePhoto[];
    tripId: string;
    selectedId?: string | null;
    onSelect?: (id: string | null, replace?: boolean) => void | Promise<void>;
    onViewerChange: (open: boolean) => void;
    onRemoved: () => void;
  } = $props();
  let width = $state(lastGalleryWidth);
  let gallery: HTMLElement;
  let localSelected = $state<string | null>(null);
  const selected = $derived(onSelect ? selectedId : localSelected);
  let removing = $state(false),
    removeError = $state('');
  const rows = $derived(photoRows(photos, width || 1040));
  const index = $derived(photos.findIndex((photo) => photo.id === selected));
  const current = $derived(index >= 0 ? photos[index] : null);
  $effect(() => onViewerChange(!!current));
  async function setSelected(id: string | null, replace = false) {
    if (onSelect) await onSelect(id, replace);
    else localSelected = id;
  }
  const source = (photo: PlacePhoto, thumbnail = false) =>
    `/trip/${tripId}/photos/${photo.id}${thumbnail ? '?size=thumbnail' : ''}`;
  const viewerItems = $derived(
    photos.map((photo, position) => ({
      src: source(photo),
      mime: photo.mime || 'image/webp',
      poster: source(photo, true),
      name: `Place ${photo.mime?.startsWith('video/') ? 'video' : 'photo'} ${position + 1}`,
      width: photo.width,
      height: photo.height
    }))
  );
  async function remove() {
    if (!current || removing) return;
    const photo = current;
    const notifyRemoved = onRemoved;
    const next = photos[index + 1] ?? photos[index - 1];
    removing = true;
    removeError = '';
    try {
      const response = await fetch(source(photo), { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (response.status !== 404 && (!response.ok || result.success !== true))
        throw new Error(result.error || 'Could not remove the photo.');
      if (selected === photo.id) {
        if (next) await setSelected(next.id, true);
        else await close();
      }
      await refreshAll();
      notifyRemoved();
    } catch (error) {
      removeError = error instanceof Error ? error.message : 'Could not remove the photo.';
    } finally {
      removing = false;
    }
  }
  function view(photo: PlacePhoto) {
    void setSelected(photo.id, false);
    removeError = '';
    onViewerChange(true);
  }
  async function close() {
    await setSelected(null, false);
    onViewerChange(false);
  }
  onDestroy(() => onViewerChange(false));
  onMount(() => {
    let frame = 0;
    const update = () => {
      if (gallery.clientWidth && width !== gallery.clientWidth) {
        width = gallery.clientWidth;
        lastGalleryWidth = width;
      }
    };
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      // Updating row heights inside a ResizeObserver notification causes feedback
      // notifications. Measure the width on the next frame instead.
      frame = requestAnimationFrame(update);
    });
    observer.observe(gallery);
    update();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });
</script>

<section class="place-photos" aria-label="Place photos" bind:this={gallery}>
  {#each rows as row}
    <div
      class="photo-row"
      style:height={`${row.height}px`}
      style:width={width ? `${row.width}px` : '100%'}
    >
      {#each row.photos as photo (photo.id)}
        {@const position = photos.indexOf(photo) + 1}
        <button
          type="button"
          class="photo-tile"
          style:flex-grow={photo.width / photo.height / row.ratio}
          aria-label={photo.mime?.startsWith('video/')
            ? `Play place video ${position}`
            : `Enlarge place photo ${position}`}
          onclick={() => view(photo)}
        >
          <MediaThumbnail src={source(photo, true)} width={photo.width} height={photo.height} />
          {#if photo.mime?.startsWith('video/')}<span class="video-play" aria-hidden="true"
              ><Play size={22} fill="currentColor" /></span
            >{/if}
        </button>
      {/each}
    </div>
  {/each}
</section>

<ImageViewer
  items={viewerItems}
  index={current ? index : null}
  onNavigate={(index) => {
    setSelected(photos[index].id, true);
    removeError = '';
  }}
  onClose={close}
  onRemove={remove}
  {removing}
  error={removeError}
/>

<style>
  .place-photos {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .photo-row {
    display: flex;
    gap: 10px;
    max-width: 100%;
    margin-inline: auto;
  }
  .photo-tile {
    position: relative;
    display: block;
    flex-basis: 0;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: 16px;
    overflow: hidden;
    background: var(--surface-sub);
    cursor: zoom-in;
  }
  .photo-tile :global(img) {
    transition: transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .photo-tile:hover :global(img) {
    transform: scale(1.03);
  }
  .video-play {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: #1c2029aa;
    color: #fff;
    pointer-events: none;
  }
</style>
