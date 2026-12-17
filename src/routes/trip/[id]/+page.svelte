<script lang="ts">
  import { enhance, type SubmitFunction } from '$app/forms';
  import { page } from '$app/state';
  import { ArrowRight, Send } from '@lucide/svelte';
  import TripWorkspace from '#lib/TripWorkspace.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import { tripNextPath } from '#lib/trip-url.ts';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  let busy = $state(false),
    message = $state('');
  const nextPath = $derived(tripNextPath(page.url));
  const tripName = $derived(data.access === 'member' ? data.trip.name : data.invite.name);
  const pageTitle = $derived(
    data.access === 'signin'
      ? `Sign in · ${tripName}`
      : data.access === 'join'
        ? `Join trip · ${tripName}`
        : `${tripName} · Housik`
  );
  const submit: SubmitFunction = () => {
    busy = true;
    message = '';
    return async ({ result, update }) => {
      busy = false;
      if (result.type === 'failure') message = String(result.data?.error || 'Could not continue.');
      else await update();
    };
  };
</script>

<svelte:head><title>{pageTitle}</title></svelte:head>
{#if data.access === 'member'}
  <TripWorkspace {data} />
{:else}
  <div class="home-shell">
    <main class="auth-main">
      <section class="signin-card trip-access-card">
        <h1>{data.access === 'signin' ? `Sign in · ${tripName}` : tripName}</h1>
        {#if data.access === 'join'}
          <form method="POST" action="?/join" use:enhance={submit} class="stack">
            <input type="hidden" name="next" value={nextPath} />
            <div class="invite-user">
              <NameBubble name={data.user.name} avatar={data.user.avatar} />
            </div>
            {#if message}<p class="form-error" role="alert">{message}</p>{/if}
            <button class="btn primary full" disabled={busy}
              >{busy ? 'Joining…' : 'Join trip'}<ArrowRight size={16} /></button
            >
          </form>
        {:else}
          <div class="stack">
            {#if data.authError}<p class="form-error" role="alert">{data.authError}</p>{/if}
            {#if data.telegramConfigured}
              <a
                class="btn primary full"
                href="/auth/telegram/start?next={encodeURIComponent(nextPath)}"
                data-sveltekit-reload
              >
                <Send size={16} />Continue with Telegram
              </a>
            {:else}
              <p class="form-error" role="alert">Telegram sign-in is not configured.</p>
            {/if}
          </div>
        {/if}
      </section>
    </main>
  </div>
{/if}
