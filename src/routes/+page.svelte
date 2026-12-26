<script lang="ts">
  import { enhance, type SubmitFunction } from '$app/forms';
  import { goto, refreshAll } from '$app/navigation';
  import {
    ArrowUpRight,
    ArrowRight,
    Plus,
    LogOut,
    CalendarDays,
    Users,
    Send,
    Vote
  } from '@lucide/svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import ThemeToggle from '#lib/ThemeToggle.svelte';
  import { departureDate } from '#lib/dates.ts';
  let { data } = $props();
  let createOpen = $state(false),
    busy = $state(false),
    error = $state('');
  const date = new Date().toISOString().slice(0, 10);
  let arrival = $state(date);
  const submit: SubmitFunction = () => {
    busy = true;
    error = '';
    return async ({ result, update }) => {
      busy = false;
      if (result.type === 'failure') error = String(result.data?.error || 'Try again.');
      else if (result.type === 'success') {
        const tripId = result.data?.tripId;
        if (tripId) await goto(`/trip/${tripId}`);
        else await refreshAll();
        createOpen = false;
      } else await update();
    };
  };
  const money = (n: number, currency: string) =>
    new Intl.NumberFormat(currency === 'CZK' ? 'cs-CZ' : 'en', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2
    }).format(Math.abs(n) / 100);
</script>

<svelte:head
  ><title>Housik</title><meta name="description" content="Shared trip expenses." /></svelte:head
>
<div class="home-shell">
  {#if !data.user}
    <main class="auth-main">
      <section class="signin-card">
        <div class="auth-head">
          <h1>Sign in</h1>
          <ThemeToggle />
        </div>
        <div class="stack">
          {#if data.authError}<p class="form-error" role="alert">{data.authError}</p>{/if}
          {#if data.telegramConfigured}
            <a class="btn primary full" href="/auth/telegram/start" data-sveltekit-reload>
              <Send size={16} />Continue with Telegram
            </a>
          {:else}
            <p class="form-error" role="alert">Telegram sign-in is not configured.</p>
          {/if}
        </div>
      </section>
    </main>
  {:else}
    <main class="trips-home">
      <div class="page-title">
        <button
          class="btn primary"
          onclick={() => {
            error = '';
            createOpen = true;
          }}><Plus size={16} />New trip</button
        >
        <div class="header-right">
          <ThemeToggle />
          <NameBubble name={data.user.name} avatar={data.user.avatar} />
          <form method="POST" action="?/logout">
            <button class="icon-btn" aria-label="Sign out"><LogOut size={18} /></button>
          </form>
        </div>
      </div>
      {#if data.trips.length}<div class="trip-grid">
          {#each data.trips as trip}<a class="trip-card" href="/trip/{trip.id}"
              ><div class="trip-card-body">
                <div class="trip-card-title">
                  <h2>{trip.name}</h2>
                  <ArrowUpRight size={20} />
                </div>
                {#if trip.house}<p class="trip-card-house">{trip.house}</p>{/if}
                {#if trip.members.length}
                  <div class="trip-card-members">
                    {#each trip.members as m}
                      <NameBubble name={m.name} color={m.color} avatar={m.avatar} />
                    {/each}
                  </div>
                {/if}
              </div>
              <div class="trip-card-footer">
                <div class="trip-card-meta">
                  <span><CalendarDays size={15} />{trip.nights} nights</span>
                  <span><Users size={15} />{trip.people}</span>
                  {#if trip.missingVotes}<span
                      ><Vote size={15} /><span
                        class="nav-count"
                        aria-label="{trip.missingVotes} to vote">{trip.missingVotes}</span
                      ></span
                    >{/if}
                </div>
                <div class="trip-card-totals">
                  <div class="trip-card-stat">
                    <span class="trip-card-label">Total</span>
                    <strong>{money(trip.total, trip.currency)}</strong>
                  </div>
                  {#if trip.net !== 0}
                    <div
                      class="trip-card-stat trip-card-net"
                      class:positive={trip.net > 0}
                      class:negative={trip.net < 0}
                    >
                      <span class="trip-card-label">{trip.net > 0 ? 'You receive' : 'You pay'}</span
                      >
                      <strong>{money(trip.net, trip.currency)}</strong>
                    </div>
                  {/if}
                </div>
              </div></a
            >{/each}
        </div>
      {:else}<section class="empty-state">
          <h2>No trips</h2>
        </section>{/if}
      {#if error && !createOpen}<p class="form-error" role="alert">{error}</p>{/if}
    </main>
  {/if}
</div>
<Modal bind:open={createOpen} title="New trip"
  ><form method="POST" action="?/create" use:enhance={submit} class="stack">
    <label>Trip name<input name="trip" required maxlength="60" /></label><label
      >House / place<input name="house" maxlength="100" /></label
    >
    <label>Posting link<input type="url" name="posting_url" maxlength="2048" /></label>
    <label
      >Location link<input
        type="url"
        name="location_url"
        placeholder="Google Maps or Mapy.com pin for weather"
        maxlength="2048"
      /></label
    >
    <label>Text address<input name="address" maxlength="300" /></label>
    <div class="form-grid">
      <label>Arrival<input type="date" name="start" bind:value={arrival} required /></label><label
        >Departure<input
          type="date"
          name="departure"
          value={departureDate(arrival || date, 3)}
          min={arrival ? departureDate(arrival, 1) : undefined}
          max={arrival ? departureDate(arrival, 365) : undefined}
          required
        /></label
      >
    </div>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}<button
      class="btn primary full"
      disabled={busy}>Create trip <ArrowRight size={16} /></button
    >
  </form></Modal
>
