<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidate, refreshAll } from '$app/navigation';
  import { onMount } from 'svelte';
  import type { SubmitFunction } from '$app/forms';
  import {
    House,
    LayoutGrid,
    ArrowLeft,
    ArrowRight,
    ArrowUpRight,
    Plus,
    Users,
    ReceiptText,
    Wallet,
    LogOut,
    Settings2,
    Check,
    ChevronRight,
    Search,
    ShoppingBasket,
    Car,
    X,
    Upload,
    Trash2,
    Pencil,
    Download,
    Tag as TagIcon,
    CalendarDays,
    MapPin,
    CircleCheck,
    Copy,
    Send,
    DoorOpen,
    ListChecks
  } from '@lucide/svelte';
  import Modal from '#lib/Modal.svelte';
  import Toast from '#lib/Toast.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import MemberSelect from '#lib/MemberSelect.svelte';
  import PlacePhotos from '#lib/PlacePhotos.svelte';
  import TripWeather from '#lib/TripWeather.svelte';
  import GooglePhotos from '#lib/GooglePhotos.svelte';
  import TagSelect from '#lib/TagSelect.svelte';
  import AmountInput from '#lib/AmountInput.svelte';
  import ReceiptImport from '#lib/ReceiptImport.svelte';
  import ReceiptPreview from '#lib/ReceiptPreview.svelte';
  import ReceiptSummary from '#lib/ReceiptSummary.svelte';
  import ReceiptViewer from '#lib/ReceiptViewer.svelte';
  import ThemeToggle from '#lib/ThemeToggle.svelte';
  import TripLists from '#lib/TripLists.svelte';
  import { slidePill } from '#lib/slide-pill.ts';
  import { cents } from '#lib/money.ts';
  import { inputCurrency, toCzk } from '#lib/currency.ts';
  import type { Expense, Tag, Payment } from '#lib/types.ts';
  import { allocate } from '#lib/money.ts';
  import { isPlaceVideo, maxPlaceVideoBytes, maxPlacePhotoBytes } from '#lib/place-media.ts';
  import { buildLocationLinks } from '#lib/location-links.ts';
  import { departureDate } from '#lib/dates.ts';
  import type { PageData } from '../routes/trip/[id]/$types';
  let { data }: { data: Extract<PageData, { access: 'member' }> } = $props();
  const tabOrder = ['home', 'lists', 'expenses', 'people', 'receipts', 'settle'] as const;
  let tab = $state('home'),
    tabDir = $state<'next' | 'prev' | 'none'>('none'),
    filter = $state('all'),
    receiptFilter = $state(''),
    groupReceipts = $state(false),
    search = $state('');
  function setTab(next: string) {
    if (next === tab) return;
    const from = tabOrder.indexOf(tab as (typeof tabOrder)[number]);
    const to = tabOrder.indexOf(next as (typeof tabOrder)[number]);
    tabDir = from >= 0 && to >= 0 ? (to > from ? 'next' : 'prev') : 'none';
    tab = next;
  }
  let receiptPopupId = $state(''),
    deletingReceiptId = $state(''),
    deleteReceiptBack = $state(false);
  let modal = $state(''),
    busy = $state(false),
    message = $state(''),
    notice = $state('');
  let expenseTags = $state<string[]>([]),
    expensePeople = $state<string[]>([]);
  let expenseCurrency = $state('CZK'),
    paymentCurrency = $state('CZK'),
    choiceCurrency = $state('CZK');
  let pendingPayment = $state<Payment | null>(null);
  let editing = $state<Expense | null>(null),
    selected = $state<Expense | null>(null),
    editingTag = $state<Tag | null>(null);
  let kind = $state('product'),
    expenseAmount = $state(''),
    nightly = $state(false),
    choiceMode = $state('default'),
    choiceExtra = $state('');
  let paymentFrom = $state(''),
    paymentTo = $state(''),
    paymentAmount = $state('');
  let viewedReceipt = $state<{ src: string; mime: string; name: string } | null>(null);
  let memberUsername = $state('');
  let settingsArrival = $state('');
  let placePhotoInput: HTMLInputElement;
  let placePhotoViewer = $state(false);
  onMount(() => {
    let checked = Date.now();
    async function refreshWeather() {
      if (
        document.hidden ||
        tab !== 'home' ||
        modal ||
        placePhotoViewer ||
        Date.now() - checked < 30 * 60_000
      )
        return;
      checked = Date.now();
      const report = await data.weather;
      if (report && report !== 'location') await invalidate('trip:weather', true);
    }
    const timer = setInterval(refreshWeather, 60_000);
    document.addEventListener('visibilitychange', refreshWeather);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWeather);
    };
  });
  let photosUploading = $state(false),
    photoProgress = $state(''),
    photoError = $state('');
  async function uploadPlacePhotos() {
    const files = Array.from(placePhotoInput.files ?? []);
    placePhotoInput.value = '';
    if (!files.length || photosUploading) return;
    const tripId = data.trip.id;
    photosUploading = true;
    photoError = '';
    let saved = 0,
      failed = 0,
      lastError = '';
    try {
      for (const [index, file] of files.entries()) {
        photoProgress = `Adding (${index + 1}/${files.length})`;
        try {
          if (file.size > (isPlaceVideo(file) ? maxPlaceVideoBytes : maxPlacePhotoBytes))
            throw new Error(
              isPlaceVideo(file)
                ? 'Choose videos up to 250 MB each.'
                : 'Choose photos up to 10 MB each.'
            );
          const form = new FormData();
          form.set('file', file);
          const response = await fetch(`/trip/${tripId}/photos`, {
            method: 'POST',
            body: form
          });
          const result = await response.json().catch(() => ({}));
          if (response.status !== 201 || typeof result.id !== 'string')
            throw new Error(result.error || 'Could not add this photo.');
          saved++;
        } catch (error) {
          failed++;
          lastError = error instanceof Error ? error.message : 'Could not add this photo.';
        }
      }
      if (saved) {
        await refreshAll();
        notice = `${saved} added`;
        setTimeout(() => (notice = ''), 3000);
      }
      if (failed) photoError = `${failed} couldn't be added. ${lastError}`;
    } catch {
      photoError = 'Photos saved. Reload to view them.';
    } finally {
      photosUploading = false;
      photoProgress = '';
    }
  }
  const total = $derived(data.expenses.reduce((s, e) => s + e.amount, 0));
  const mine = $derived(data.ledger.find((r) => r.id === data.session.member_id)!);
  const outstanding = $derived(data.ledger.reduce((s, e) => s + Math.max(0, e.net), 0));
  const visible = $derived(
    data.expenses.filter(
      (e) =>
        (filter === 'all' ||
          (filter === 'receipt'
            ? !!e.receipt_id && (!receiptFilter || e.receipt_id === receiptFilter)
            : e.kind === filter)) &&
        `${e.title} ${e.note} ${person(e.payer_id).name} ${data.receipts.find((receipt) => receipt.id === e.receipt_id)?.merchant ?? ''} ${data.tags
          .filter((t) => (e.tag_ids ?? (e.tag_id ? [e.tag_id] : [])).includes(t.id))
          .map((t) => t.name)
          .join(' ')}`
          .toLowerCase()
          .includes(search.toLowerCase())
    )
  );
  const expenseRows = $derived.by(() => {
    const rows: { expense: Expense; receiptId: string | null; items: Expense[] }[] = [];
    const seen = new Set<string>();
    for (const expense of visible) {
      if (groupReceipts && expense.receipt_id) {
        if (seen.has(expense.receipt_id)) continue;
        seen.add(expense.receipt_id);
        rows.push({
          expense,
          receiptId: expense.receipt_id,
          items: data.expenses.filter((item) => item.receipt_id === expense.receipt_id)
        });
      } else rows.push({ expense, receiptId: null, items: [expense] });
    }
    return rows;
  });
  const popupReceipt = $derived(data.receipts.find((receipt) => receipt.id === receiptPopupId));
  const popupItems = $derived(
    data.expenses.filter((expense) => expense.receipt_id === receiptPopupId)
  );
  const deletingReceipt = $derived(
    data.receipts.find((receipt) => receipt.id === deletingReceiptId)
  );
  const deletingItemCount = $derived(
    data.expenses.filter((expense) => expense.receipt_id === deletingReceiptId).length
  );
  const current = $derived(
    selected ? (data.expenses.find((e) => e.id === selected?.id) ?? null) : null
  );
  const shares = $derived(
    current ? allocate(current, data.members, data.tags) : new Map<string, number>()
  );
  const currentReceipt = $derived(
    data.receipts.find((receipt) => receipt.id === current?.receipt_id)
  );
  function visibleTags(expense: Expense) {
    const receipt = data.receipts.find((receipt) => receipt.id === expense.receipt_id);
    return data.tags.filter(
      (tag) => expense.tag_ids?.includes(tag.id) && tag.name !== receipt?.merchant
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const money = (n: number) =>
    new Intl.NumberFormat(data.trip.currency === 'CZK' ? 'cs-CZ' : 'en', {
      style: 'currency',
      currency: data.trip.currency,
      minimumFractionDigits: 2
    }).format(Math.abs(n) / 100);
  const person = (id: string) => data.members.find((m) => m.id === id)!;
  const dateRange = $derived.by(() => {
    const start = new Date(`${data.trip.start}T12:00:00`),
      end = new Date(start);
    end.setDate(end.getDate() + data.trip.nights);
    return `${start.toLocaleDateString('en', { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  });
  const locationLinks = $derived(
    buildLocationLinks(data.trip.location_url, data.trip.location_resolved_url, data.trip.address)
  );
  function open(name: string) {
    if (name === 'settings') settingsArrival = data.trip.start;
    message = '';
    modal = name;
  }
  function addExpense(type = 'product') {
    receiptPopupId = '';
    editing = null;
    expenseTags = [];
    expensePeople = [];
    kind = type;
    expenseAmount = '';
    expenseCurrency = 'CZK';
    nightly = false;
    open('expense');
  }
  function editExpense(e: Expense) {
    editing = e;
    expensePeople = [...(e.member_ids ?? [])];
    expenseTags =
      !e.share_explicit && e.member_ids?.length
        ? []
        : [...(e.tag_ids ?? (e.tag_id ? [e.tag_id] : []))];
    kind = e.kind;
    expenseAmount = ((e.input_amount ?? e.amount) / 100).toFixed(2);
    expenseCurrency = e.input_currency ?? 'CZK';
    nightly = !!e.input_nightly;
    open('expense');
  }
  function viewExpense(e: Expense) {
    if (modal !== 'receipt-detail') receiptPopupId = '';
    selected = e;
    syncChoice(data.session.member_id!, e);
    open('detail');
  }
  function openReceipt(receiptId: string) {
    receiptPopupId = receiptId;
    open('receipt-detail');
  }
  function closeReceipt() {
    receiptPopupId = '';
    selected = null;
    modal = '';
  }
  function closeExpense() {
    message = '';
    modal = receiptPopupId ? 'receipt-detail' : '';
  }
  function confirmDeleteReceipt(receiptId: string) {
    deletingReceiptId = receiptId;
    deleteReceiptBack = modal === 'receipt-detail';
    open('delete-receipt');
  }
  function cancelDeleteReceipt() {
    message = '';
    modal = deleteReceiptBack ? 'receipt-detail' : '';
    deletingReceiptId = '';
  }
  function syncChoice(member: string, e: Expense | null = current) {
    const c = e?.choices.find((c) => c.member_id === member);
    choiceCurrency = c?.input_currency ?? 'CZK';
    choiceMode = c?.mode || 'default';
    const extra = c?.input_extra ?? c?.extra;
    choiceExtra = extra ? String(extra / 100) : '';
  }
  const pendingPayments = $derived(
    data.payments.filter((payment) => payment.confirmed_at === null)
  );
  const paidPayments = $derived(data.payments.filter((payment) => payment.confirmed_at !== null));
  const duplicatePayment = $derived(
    data.payments.find(
      (payment) =>
        payment.from_id === paymentFrom &&
        payment.to_id === paymentTo &&
        payment.amount === czkPreview(paymentAmount, paymentCurrency) &&
        payment.amount > 0
    )
  );
  function recordPayment(
    from = data.session.member_id!,
    to = data.members.find((member) => member.id !== from)?.id ?? '',
    amount = 0
  ) {
    paymentFrom = from;
    paymentTo = to;
    paymentAmount = amount ? String(amount / 100) : '';
    paymentCurrency = 'CZK';
    open('payment');
  }
  $effect(() => {
    if (paymentFrom && paymentFrom !== data.session.member_id) paymentTo = data.session.member_id!;
  });
  function newReceipt() {
    open('receipt');
  }
  const submit: SubmitFunction = () => {
    busy = true;
    message = '';
    return async ({ result, update }) => {
      busy = false;
      if (result.type === 'failure') message = String(result.data?.error || 'Could not save.');
      else if (result.type === 'success') {
        await refreshAll();
        if (modal === 'expense') closeExpense();
        else if (modal === 'delete-receipt') {
          if (receiptFilter === deletingReceiptId) receiptFilter = '';
          deletingReceiptId = '';
          closeReceipt();
        } else if (!['detail', 'tags', 'receipt-detail'].includes(modal)) modal = '';
        notice = 'Saved';
        setTimeout(() => (notice = ''), 2400);
      } else await update();
    };
  };
  function czkPreview(value: string, currency: string, nights = 1) {
    try {
      return toCzk(
        cents(value || '0'),
        inputCurrency(currency),
        data.exchangeRate?.rate ?? null,
        nights
      );
    } catch {
      return 0;
    }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notice = 'Trip link copied';
      setTimeout(() => (notice = ''), 2500);
    } catch {
      notice = 'Copy the trip URL from your address bar.';
    }
  }
  function exportTransfers() {
    const cell = (s: string) =>
      '"' + (/^[=+@\-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
    const rows = [
      ['From', 'To', `Amount (${data.trip.currency})`, 'Status'],
      ...data.settlement.transfers.map((t) => [
        person(t.from).name,
        person(t.to).name,
        (t.amount / 100).toFixed(2),
        'Unpaid'
      ]),
      ...data.payments.map((p) => [
        person(p.from_id).name,
        person(p.to_id).name,
        (p.amount / 100).toFixed(2),
        p.confirmed_at === null ? 'Pending' : 'Paid'
      ])
    ];
    const url = URL.createObjectURL(
      new Blob([rows.map((r) => r.map(cell).join(',')).join('\r\n')], {
        type: 'text/csv;charset=utf-8'
      })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'housik-settlements.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
  const barcodeWidths = [
    2, 1, 3, 1, 2, 4, 1, 2, 1, 3, 2, 1, 3, 1, 2, 4, 1, 2, 3, 1, 2, 1, 3, 2, 1, 3
  ];
</script>

{#snippet balanceAmount(
  amount: number,
  original = 0,
  showSettledTotal = false,
  tone?: 'positive' | 'negative' | 'neutral'
)}
  {@const resolvedTone = tone ?? (amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'neutral')}
  <span class="balance-amount">
    <span class:positive={resolvedTone === 'positive'} class:negative={resolvedTone === 'negative'}>
      {money(amount === 0 && showSettledTotal ? original : amount)}
    </span>
    {#if Math.abs(amount) > 0 && Math.abs(original) > Math.abs(amount) && amount * original >= 0}
      <span class="settled-amount"> / {money(original)}</span>
    {/if}
  </span>
{/snippet}

{#snippet paymentRow(payment: Payment)}
  {@const isPending = payment.confirmed_at === null}
  {@const isMineReceiver = payment.to_id === data.session.member_id}
  {@const isMineSender = payment.from_id === data.session.member_id}
  <div class="ticket-wrap" class:paid={!isPending}>
    <div
      class="payment-row ticket"
      class:pending={isPending}
      class:paid={!isPending}
      data-state={isPending ? 'pending' : 'paid'}
    >
      <div class="ticket-main">
        <div class="payment-parties">
          <NameBubble
            name={person(payment.from_id).name}
            color={person(payment.from_id).color}
            avatar={person(payment.from_id).avatar}
          />
          <ArrowRight size={16} />
          <NameBubble
            name={person(payment.to_id).name}
            color={person(payment.to_id).color}
            avatar={person(payment.to_id).avatar}
          />
        </div>
        {#if payment.note || payment.date || payment.confirmed_at}
          <div class="ticket-meta">
            {#if payment.note}<p class="payment-note">{payment.note}</p>{/if}
            <div class="payment-timeline">
              <span
                ><Send size={13} aria-label="Sent" /><time datetime={payment.date}
                  >{payment.date}</time
                ></span
              >
              {#if payment.confirmed_at}<span
                  ><CircleCheck size={13} aria-label="Confirmed" /><time
                    datetime={payment.confirmed_at}>{payment.confirmed_at.slice(0, 10)}</time
                  ></span
                >{/if}
            </div>
          </div>
        {/if}
      </div>
      <div class="payment-actions ticket-actions">
        {#if isPending && isMineReceiver}
          <form method="POST" action="?/confirmPayment" use:enhance={submit}>
            <input type="hidden" name="id" value={payment.id} />
            <button class="btn primary compact" disabled={busy}
              ><Check size={15} />Confirm received</button
            >
          </form>
        {/if}
        {#if isMineSender || isMineReceiver}
          <button
            class="icon-btn sm payment-undo"
            aria-label={isPending ? 'Remove payment' : 'Move to Pending'}
            title={isPending ? 'Remove payment' : 'Move to Pending'}
            disabled={busy}
            onclick={() => {
              pendingPayment = payment;
              open('undo');
            }}><X size={16} /></button
          >
        {/if}
      </div>
      <div class="ticket-stub">
        <div class="stub-row">
          <strong
            class="payment-amount"
            class:negative={isPending && isMineSender}
            class:positive={isPending && isMineReceiver}
            class:muted={!isPending}>{money(payment.amount)}</strong
          >
          {#if !isPending}
            <span class="paid-stamp" aria-hidden="true"><Check size={12} /></span>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/snippet}

<div class="app-shell">
  <header class="top-dock">
    <a href="/" class="dock-back"><ArrowLeft size={16} /><span>Trips</span></a>
    <nav class="dock-nav" aria-label="Trip" use:slidePill={tab}>
      <button class:active={tab === 'home'} onclick={() => setTab('home')}
        ><House size={16} />Home</button
      ><button class:active={tab === 'lists'} onclick={() => setTab('lists')}
        ><ListChecks size={16} />Lists</button
      ><button class:active={tab === 'expenses'} onclick={() => setTab('expenses')}
        ><LayoutGrid size={16} />Expenses</button
      ><button class:active={tab === 'people'} onclick={() => setTab('people')}
        ><Users size={16} />People</button
      ><button class:active={tab === 'receipts'} onclick={() => setTab('receipts')}
        ><ReceiptText size={16} />Receipts</button
      ><button class:active={tab === 'settle'} onclick={() => setTab('settle')}
        ><Wallet size={16} />Settle up{#if outstanding > 0}<span class="nav-dot"
          ></span>{/if}</button
      >
    </nav>
    <div class="dock-right">
      <ThemeToggle />
      <NameBubble name={data.session.user.name} color={0} avatar={data.session.user.avatar} />
      <form method="POST" action="?/logout">
        <button class="icon-btn" aria-label="Sign out"><LogOut size={17} /></button>
      </form>
    </div>
  </header>

  <main class="trip-main">
    <div class="mobile-bar">
      <a href="/" class="dock-back"><ArrowLeft size={16} />Trips</a>
      <div class="mobile-bar-right">
        <ThemeToggle />
        <form method="POST" action="?/logout">
          <button class="icon-btn" aria-label="Sign out"><LogOut size={17} /></button>
        </form>
      </div>
    </div>

    {#key tab}
      <div class="tab-panel" data-dir={tabDir}>
        {#if tab === 'home'}
          <header class="trip-heading">
            <div class="trip-title-row">
              <h1>{data.trip.name}</h1>
              <button class="icon-btn" aria-label="Trip settings" onclick={() => open('settings')}
                ><Settings2 size={19} /></button
              >
            </div>
            <div class="trip-meta-row">
              <div class="trip-subtitle">
                <div class="trip-detail meta-chip">
                  <CalendarDays size={16} />
                  <div class="trip-detail-value">
                    <span>{dateRange}</span><span class="dot-sep">·</span><span
                      >{data.trip.nights} nights</span
                    >
                  </div>
                </div>
                {#if data.trip.house || data.trip.posting_url}
                  {#if data.trip.posting_url}
                    <a
                      class="trip-detail location-link link-chip"
                      href={data.trip.posting_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <House size={16} class="chip-ico" />
                      <span>{data.trip.house || 'Posting link'}</span>
                      <ArrowUpRight size={15} class="chip-arrow" />
                    </a>
                  {:else}
                    <div class="trip-detail meta-chip">
                      <House size={16} />
                      <div class="trip-detail-value"><span>{data.trip.house}</span></div>
                    </div>
                  {/if}
                {/if}
                {#if locationLinks.length}
                  <div class="trip-detail location-group">
                    {#each locationLinks as link}
                      <a
                        class="location-link link-chip"
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <MapPin size={16} class="chip-ico" />
                        <span>{link.label}</span>
                        <ArrowUpRight size={15} class="chip-arrow" />
                      </a>
                    {/each}
                  </div>
                {:else if data.trip.address}
                  <div class="trip-detail meta-chip">
                    <MapPin size={16} />
                    <div class="trip-detail-value"><span>{data.trip.address}</span></div>
                  </div>
                {/if}
              </div>
              <div class="name-list">
                {#each data.members as m}<NameBubble
                    name={m.name}
                    color={m.color}
                    avatar={m.avatar}
                  />{/each}
              </div>
            </div>
          </header>

          <div class="ticket-wrap">
            <section class="stats balance-plaque" aria-label="Trip totals">
              <div class="stat plaque-primary">
                <div class="stat-label">
                  {mine.net === 0 ? 'Settled' : mine.net > 0 ? 'You receive' : 'You pay'}
                </div>
                <strong class:positive={mine.net > 0} class:negative={mine.net < 0}
                  >{money(mine.net)}</strong
                >
              </div>
              <div class="plaque-sep" aria-hidden="true"></div>
              <div class="stat plaque-total">
                <div class="stat-label">Total</div>
                <strong>{money(total)}</strong>
              </div>
              <button class="btn-tactile balance-stat" onclick={() => setTab('settle')}
                ><span>Settle</span><ArrowRight size={17} /></button
              >
            </section>
          </div>

          <div class="weather-barograph">
            <TripWeather
              weather={data.weather}
              expectWeather={Boolean(
                data.trip.location_url || data.trip.location_resolved_url || data.trip.address
              ) && departureDate(data.trip.start, data.trip.nights) >= today}
              daysCount={data.trip.nights + 1}
              onLocation={() => open('settings')}
            />
          </div>

          {#if data.placePhotos.length}
            <PlacePhotos
              photos={data.placePhotos}
              tripId={data.trip.id}
              onViewerChange={(open) => (placePhotoViewer = open)}
              onRemoved={() => {
                notice = 'Removed';
                setTimeout(() => (notice = ''), 3000);
              }}
            />
          {:else}
            <button
              type="button"
              class="add-place-photos"
              disabled={photosUploading}
              onclick={() => placePhotoInput.click()}
            >
              <Plus size={20} />{photosUploading ? photoProgress : 'Add place photos'}
            </button>
          {/if}
          {#if photoError && modal !== 'settings'}<p class="form-error" role="alert">
              {photoError}
            </p>{/if}
        {:else if tab === 'lists'}
          <TripLists
            members={data.members}
            currentMemberId={data.session.member_id}
            shoppingLists={data.shoppingLists}
            bringItems={data.bringItems}
            onNotice={(text) => {
              notice = text;
              setTimeout(() => (notice = ''), 2400);
            }}
          />
        {:else if tab === 'expenses'}
          <section class="expenses-section">
            <div class="section-heading">
              <h2>Expenses</h2>
              <button class="btn primary" onclick={() => addExpense()}
                ><Plus size={16} />Add expense</button
              >
            </div>
            <div class="expense-toolbar">
              <div class="filters" aria-label="Expense type" use:slidePill={filter}>
                {#each [['all', 'All'], ['rent', 'Stay'], ['product', 'Groceries'], ['other', 'Extras']] as [value, label]}<button
                    class:active={filter === value}
                    onclick={() => {
                      filter = value;
                      receiptFilter = '';
                    }}>{label}</button
                  >{/each}
              </div>
              <div class="toolbar-right">
                <label class="receipt-group-toggle"
                  ><input type="checkbox" bind:checked={groupReceipts} />Group receipts</label
                >
                <button
                  class="icon-btn"
                  aria-label="Tags"
                  title="Tags"
                  onclick={() => {
                    editingTag = null;
                    open('tags');
                  }}><TagIcon size={17} /></button
                ><label class="search-box"
                  ><Search size={16} /><input
                    aria-label="Search expenses"
                    placeholder="Search"
                    bind:value={search}
                  /></label
                >
              </div>
            </div>
            <div class="expense-table">
              {#each expenseRows as row}
                {@const expense = row.expense}
                {@const receipt = data.receipts.find((receipt) => receipt.id === row.receiptId)}
                {@const rentShare =
                  expense.kind === 'rent'
                    ? (allocate(expense, data.members, data.tags).get(data.session.member_id!) ?? 0)
                    : 0}
                <button
                  class="expense-row"
                  onclick={() =>
                    row.receiptId ? openReceipt(row.receiptId) : viewExpense(expense)}
                  ><span class="expense-info"
                    ><span class="expense-icon {expense.kind}"
                      >{#if row.receiptId}<ReceiptText
                          size={20}
                          strokeWidth={1.8}
                        />{:else if expense.kind === 'rent'}<House
                          size={20}
                          strokeWidth={1.8}
                        />{:else if expense.kind === 'other'}<Car
                          size={20}
                          strokeWidth={1.8}
                        />{:else}<ShoppingBasket size={20} strokeWidth={1.8} />{/if}</span
                    ><span class="expense-name"
                      ><strong
                        >{row.receiptId
                          ? `${person(receipt?.uploader_id ?? expense.payer_id).name}: ${row.items.length} items`
                          : expense.title}</strong
                      ><span class="expense-meta"
                        >{#if expense.receipt_id}<span class="tag-pill with-receipt"
                            ><ReceiptText size={14} />With receipt</span
                          >{/if}{#if !row.receiptId}{#each visibleTags(expense) as tag}<span
                              class="tag-pill">{tag.name}</span
                            >{/each}{#if expense.kind === 'rent'}<span
                              >{money(rentShare)} ({money(Math.round(rentShare / data.trip.nights))} /
                              night)</span
                            >{:else if !expense.tag_ids?.length}{expense.note ||
                              ''}{/if}{#if expense.kind !== 'rent' && expense.choices.length}<span
                              class="custom-share">Custom split</span
                            >{/if}{/if}</span
                      ></span
                    ></span
                  ><span class="paid-by"
                    ><NameBubble
                      name={person(receipt?.uploader_id ?? expense.payer_id).name}
                      color={person(receipt?.uploader_id ?? expense.payer_id).color}
                      avatar={person(receipt?.uploader_id ?? expense.payer_id).avatar}
                    /></span
                  ><strong class="expense-total"
                    >{money(row.items.reduce((sum, item) => sum + item.amount, 0))}</strong
                  ><ChevronRight size={16} class="muted exp-chev" /></button
                >{:else}<div class="empty-state">
                  <ShoppingBasket size={31} strokeWidth={1.3} />
                  <h3>{search ? 'No matches' : 'No expenses'}</h3>
                </div>{/each}
            </div>
          </section>
        {:else if tab === 'people'}
          <section>
            <div class="section-heading">
              <h2>People</h2>
              <button
                class="btn primary"
                onclick={() => {
                  memberUsername = '';
                  open('invite');
                }}><Plus size={16} />Invite</button
              >
            </div>
            <div class="people-grid">
              {#each data.ledger as row}<article class="person-card">
                  <div class="person-card-top">
                    <NameBubble
                      name={person(row.id).name}
                      color={person(row.id).color}
                      avatar={person(row.id).avatar}
                    />
                    <span
                      class="person-status"
                      class:positive={row.net > 0}
                      class:negative={row.net < 0}
                      >{row.net === 0 ? 'All square' : row.net > 0 ? 'Gets back' : 'Owes'}</span
                    >
                  </div>
                  <strong class="person-net">
                    {@render balanceAmount(row.net, row.spent - row.share, true)}
                  </strong>
                  <div class="person-details">
                    <span>Share<strong>{money(-row.share)}</strong></span><span
                      >Purchases paid<strong>{money(row.spent)}</strong></span
                    ><span>Transfers sent<strong>{money(row.sent)}</strong></span><span
                      >Received<strong>{money(-row.received)}</strong></span
                    >
                  </div>
                </article>{/each}
            </div>
          </section>
        {:else if tab === 'settle'}
          <section>
            <div class="section-heading">
              <h2>Settle up</h2>
              <div class="button-group">
                <button class="btn secondary" onclick={exportTransfers}
                  ><Download size={16} /><span class="hide-small">Export</span></button
                >{#if data.members.length > 1}<button
                    class="btn primary"
                    onclick={() => recordPayment()}><Plus size={16} />Payment</button
                  >{/if}
              </div>
            </div>
            <div class="settlement-tiers">
              <div class="settle-tier unpaid-panel">
                <h3 class="tier-heading">Unpaid</h3>
                <div class="ticket-list">
                  {#each data.settlement.transfers as t}
                    {@const isMineReceive = t.to === data.session.member_id}
                    {@const isMinePay = t.from === data.session.member_id}
                    {@const tone = isMineReceive ? 'positive' : isMinePay ? 'negative' : 'neutral'}
                    <div class="ticket-wrap">
                      <div class="transfer-row ticket">
                        <div class="ticket-main">
                          <div class="transfer-people">
                            <NameBubble
                              name={person(t.from).name}
                              color={person(t.from).color}
                              avatar={person(t.from).avatar}
                            /><ArrowRight size={16} />
                            <NameBubble
                              name={person(t.to).name}
                              color={person(t.to).color}
                              avatar={person(t.to).avatar}
                            />
                          </div>
                        </div>
                        <div class="ticket-actions">
                          {#if isMineReceive || isMinePay}<button
                              class="btn primary compact"
                              onclick={() => recordPayment(t.from, t.to, t.amount)}
                            >
                              Settle<ArrowRight size={14} />
                            </button>{/if}
                        </div>
                        <div class="ticket-stub">
                          <strong class="transfer-amount">
                            {@render balanceAmount(t.amount, t.total, false, tone)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  {:else}<div class="empty-state success-state">
                      <CircleCheck size={38} strokeWidth={1.4} />
                      <h3>{pendingPayments.length ? 'Awaiting confirmation' : 'All square.'}</h3>
                    </div>{/each}
                </div>
              </div>

              <div class="settle-tier pending-panel">
                <h3 class="tier-heading pending-heading">Pending</h3>
                <div class="ticket-list">
                  {#each pendingPayments as payment}{@render paymentRow(payment)}{:else}
                    <div class="empty-state small-empty"><p>No pending payments</p></div>
                  {/each}
                </div>
              </div>

              <div class="settle-tier paid-panel">
                <h3 class="tier-heading">Paid</h3>
                <div class="ticket-list">
                  {#each paidPayments as payment}{@render paymentRow(payment)}{:else}
                    <div class="empty-state small-empty">
                      <Wallet size={24} strokeWidth={1.4} />
                      <p>No payments</p>
                    </div>
                  {/each}
                </div>
              </div>
            </div>
            {#if message && !modal}<p class="form-error" role="alert">{message}</p>{/if}
          </section>
        {:else if tab === 'receipts'}
          <section>
            <div class="section-heading">
              <h2>Receipts</h2>
              {#if data.session.member_id}<button class="btn primary" onclick={newReceipt}
                  ><Upload size={16} />Add receipt</button
                >{/if}
            </div>
            {#if data.receipts.length}<div class="receipt-grid">
                {#each data.receipts as receipt}
                  {@const items = data.expenses.filter(
                    (expense) => expense.receipt_id === receipt.id
                  )}
                  <article class="receipt-card joined-receipt">
                    <div class="joined-receipt-photo">
                      <ReceiptPreview
                        joined
                        src={`/trip/${data.trip.id}/receipt/${receipt.id}`}
                        mime={receipt.mime}
                        name={receipt.merchant}
                        label={`Open receipt ${receipt.merchant}`}
                        onEnlarge={() => openReceipt(receipt.id)}
                      />
                    </div>
                    <div class="joined-receipt-paper">
                      <ReceiptSummary
                        total={money(items.reduce((sum, expense) => sum + expense.amount, 0))}
                        count={items.length}
                      />
                      {#if items.length}
                        <div class="receipt-preview-lines">
                          {#each items.slice(0, 3) as item}
                            <div class="receipt-preview-line">
                              <span>{item.title}</span>
                              <span class="dot-leader" aria-hidden="true"></span>
                              <strong>{money(item.amount)}</strong>
                            </div>
                          {/each}
                          {#if items.length > 3}
                            <span class="receipt-more-count">+{items.length - 3} more</span>
                          {/if}
                        </div>
                      {/if}
                      <p class="receipt-author">
                        Uploaded by <NameBubble
                          name={person(receipt.uploader_id).name}
                          color={person(receipt.uploader_id).color}
                          avatar={person(receipt.uploader_id).avatar}
                        />
                      </p>
                      <div class="receipt-card-bottom">
                        <a
                          class="text-btn"
                          href="/trip/{data.trip.id}/receipt/{receipt.id}"
                          target="_blank"
                          rel="noreferrer">Original <ArrowUpRight size={15} /></a
                        >
                        <button
                          class="receipt-items-link text-btn"
                          onclick={() => openReceipt(receipt.id)}
                          >View items <ArrowRight size={14} /></button
                        >
                        <button
                          class="icon-btn sm danger"
                          aria-label={`Delete receipt ${receipt.merchant}`}
                          onclick={() => confirmDeleteReceipt(receipt.id)}
                          ><Trash2 size={16} /></button
                        >
                      </div>
                    </div>
                  </article>{/each}
              </div>{:else}<div class="empty-state receipt-empty">
                <ReceiptText size={42} strokeWidth={1.2} />
                <h3>No receipts</h3>
              </div>{/if}
          </section>
        {/if}
      </div>
    {/key}
  </main>

  <nav class="mobile-tabs" aria-label="Trip sections" use:slidePill={tab}>
    <button class:active={tab === 'home'} onclick={() => setTab('home')}
      ><House size={18} /><span>Home</span></button
    ><button class:active={tab === 'lists'} onclick={() => setTab('lists')}
      ><ListChecks size={18} /><span>Lists</span></button
    ><button class:active={tab === 'expenses'} onclick={() => setTab('expenses')}
      ><LayoutGrid size={18} /><span>Expenses</span></button
    ><button class:active={tab === 'people'} onclick={() => setTab('people')}
      ><Users size={18} /><span>People</span></button
    ><button class:active={tab === 'receipts'} onclick={() => setTab('receipts')}
      ><ReceiptText size={18} /><span>Receipts</span></button
    ><button class:active={tab === 'settle'} onclick={() => setTab('settle')}
      ><Wallet size={18} /><span>Settle up</span></button
    >
  </nav>
</div>
{#if notice}<Toast
    message={notice}
    layerKey={`${modal}:${placePhotoViewer}:${!!viewedReceipt}`}
  />{/if}
<input
  bind:this={placePhotoInput}
  type="file"
  accept="image/jpeg,image/png,image/webp,image/avif,image/tiff,video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm"
  multiple
  hidden
  aria-label="Place photos"
  onchange={uploadPlacePhotos}
/>

<Modal
  onClose={closeReceipt}
  open={modal === 'receipt-detail'}
  wide
  variant="surface"
  title={popupReceipt
    ? `${person(popupReceipt.uploader_id).name}: ${popupItems.length} items`
    : 'Receipt'}
>
  {#if popupReceipt}
    <div class="receipt-detail-split">
      <div class="receipt-detail-photo">
        <ReceiptPreview
          src={`/trip/${data.trip.id}/receipt/${popupReceipt.id}`}
          mime={popupReceipt.mime}
          name={popupReceipt.merchant}
          onEnlarge={() =>
            (viewedReceipt = {
              src: `/trip/${data.trip.id}/receipt/${popupReceipt.id}`,
              mime: popupReceipt.mime,
              name: popupReceipt.merchant
            })}
        />
        <a
          class="text-btn receipt-open-orig"
          href="/trip/{data.trip.id}/receipt/{popupReceipt.id}"
          target="_blank"
          rel="noreferrer">Original <ArrowUpRight size={15} /></a
        >
      </div>
      <div class="paper-sheet">
        <ReceiptSummary
          total={money(popupItems.reduce((sum, item) => sum + item.amount, 0))}
          count={popupItems.length}
        />
        <div class="receipt-item-list">
          {#each popupItems as item, index (item.id)}
            <div class="receipt-detail-item" style:--i={Math.min(index, 10)}>
              <button class="receipt-item-open" onclick={() => viewExpense(item)}>
                <span class="receipt-item-name">{item.title}</span>
                <span class="dot-leader" aria-hidden="true"></span>
                <strong>{money(item.amount)}</strong>
              </button>
              <button
                class="icon-btn sm"
                aria-label={`Edit ${item.title}`}
                onclick={() => editExpense(item)}><Pencil size={15} /></button
              >
              <form method="POST" action="?/deleteExpense" use:enhance={submit}>
                <input type="hidden" name="id" value={item.id} />
                <button
                  class="icon-btn sm danger"
                  aria-label={`Delete ${item.title}`}
                  disabled={busy}><Trash2 size={15} /></button
                >
              </form>
            </div>
          {:else}<p class="muted">No items</p>{/each}
        </div>
        {#if message}<p class="form-error" role="alert">{message}</p>{/if}
        <div class="receipt-popup-actions">
          <div class="barcode" aria-hidden="true">
            {#each barcodeWidths as w}<i style:width={`${w}px`}></i>{/each}
          </div>
          <button
            class="icon-btn sm danger"
            aria-label={`Delete receipt ${popupReceipt.merchant}`}
            onclick={() => confirmDeleteReceipt(popupReceipt.id)}><Trash2 size={16} /></button
          >
        </div>
      </div>
    </div>
  {/if}
</Modal>
<Modal onClose={cancelDeleteReceipt} open={modal === 'delete-receipt'} title="Delete receipt?">
  {#if deletingReceipt}
    <form method="POST" action="?/deleteReceipt" use:enhance={submit} class="stack">
      <input type="hidden" name="id" value={deletingReceipt.id} />
      <p>
        Delete this receipt and its {deletingItemCount}
        {deletingItemCount === 1 ? 'item' : 'items'}?
      </p>
      {#if message}<p class="form-error" role="alert">{message}</p>{/if}
      <div class="modal-actions">
        <button type="button" class="btn secondary" onclick={cancelDeleteReceipt}>Cancel</button>
        <button class="btn primary" disabled={busy}>Delete receipt</button>
      </div>
    </form>
  {/if}
</Modal>
<Modal
  onClose={closeExpense}
  open={modal === 'expense'}
  title={editing ? 'Edit expense' : 'Add expense'}
>
  <form method="POST" action="?/expense" use:enhance={submit} class="stack">
    {#if editing}<input type="hidden" name="id" value={editing.id} />{/if}
    <div class="segmented" use:slidePill={kind}>
      {#each [['rent', 'Stay'], ['product', 'Groceries'], ['other', 'Extra']] as [v, l]}<button
          type="button"
          class:active={kind === v}
          onclick={() => {
            kind = v;
            nightly = false;
          }}>{l}</button
        >{/each}
    </div>
    <input type="hidden" name="kind" value={kind} />
    <label>Name<input name="title" value={editing?.title || ''} required maxlength="100" /></label>
    <AmountInput
      bind:value={expenseAmount}
      bind:currency={expenseCurrency}
      label={nightly ? 'Per night' : 'Amount'}
      rate={data.exchangeRate?.rate ?? null}
    />
    <input type="hidden" name="nightly" value={String(nightly)} />
    {#if kind === 'rent'}<div class="rent-calculator">
        <label class="checkbox"
          ><input type="checkbox" bind:checked={nightly} /> Amount per night</label
        ><span class="rent-summary"
          ><span>{data.trip.nights} nights</span><span class="rent-total"
            ><strong
              >{money(
                czkPreview(expenseAmount, expenseCurrency, nightly ? data.trip.nights : 1)
              )}</strong
            > total</span
          ></span
        >
      </div>{/if}
    <div class="form-grid">
      <label
        >Paid by<select
          name="payer"
          value={editing?.payer_id || data.session.member_id || data.members[0].id}
        >
          {#each data.members as m}<option value={m.id}>{m.name}</option>{/each}
        </select></label
      >
      <label>Date<input type="date" name="date" value={editing?.date || today} required /></label>
    </div>
    <TagSelect
      tags={data.tags}
      members={data.members}
      bind:selected={expenseTags}
      bind:selectedMembers={expensePeople}
    />
    <label>Note<input name="note" value={editing?.note || ''} maxlength="300" /></label>
    {#if message}<p class="form-error" role="alert">{message}</p>{/if}
    <div class="modal-actions">
      <button class="btn secondary" type="button" onclick={closeExpense}>Cancel</button><button
        class="btn primary"
        disabled={busy}
        >{busy ? 'Saving…' : editing ? 'Save changes' : 'Add expense'}<Plus size={16} /></button
      >
    </div>
  </form>
</Modal>
<Modal
  onClose={closeExpense}
  open={modal === 'detail'}
  variant="receipt"
  title={current?.title || 'Expense'}
>
  {#if current}
    {#if currentReceipt}<div class="expense-receipt-preview">
        <ReceiptPreview
          src={`/trip/${data.trip.id}/receipt/${currentReceipt.id}`}
          mime={currentReceipt.mime}
          name={currentReceipt.merchant}
          onEnlarge={() =>
            (viewedReceipt = {
              src: `/trip/${data.trip.id}/receipt/${currentReceipt.id}`,
              mime: currentReceipt.mime,
              name: currentReceipt.merchant
            })}
        />
      </div>{/if}
    <div class="detail-total">
      <strong>{money(current.amount)}</strong>
      <div class="expense-payment">
        <span>Paid by</span><NameBubble
          name={person(current.payer_id).name}
          color={person(current.payer_id).color}
          avatar={person(current.payer_id).avatar}
        /><span>{current.date}</span>
      </div>
      {#if current.note}<p>{current.note}</p>{/if}
    </div>
    <div class="split-list">
      <h3>Shares</h3>
      {#each data.members as m}<div class="split-person">
          <NameBubble
            name={m.name}
            color={m.color}
            avatar={m.avatar}
          />{#if current.choices.find((c) => c.member_id === m.id)?.mode === 'full'}<span
              class="tag-pill">Full share</span
            >{:else if current.choices.find((c) => c.member_id === m.id)?.mode === 'extra'}<span
              class="tag-pill">Extra</span
            >{/if}
          <span class="dot-leader" aria-hidden="true"></span>
          <strong class:muted={!shares.get(m.id)}>{money(shares.get(m.id) || 0)}</strong>
        </div>{/each}
    </div>
    <form method="POST" action="?/choice" use:enhance={submit} class="stack choice-form">
      <input type="hidden" name="expense" value={current.id} />
      <div class="choice-control">
        <label class="choice-select-label"
          >Participation<select name="mode" bind:value={choiceMode} class="sr-only-select"
            ><option value="default">Default</option><option value="share">Include me</option
            ><option value="exclude">Exclude me</option><option value="full"
              >Cover the full cost</option
            ><option value="extra">Extra contribution</option></select
          ></label
        >
        <div class="part-pills" role="group" aria-label="Share mode">
          {#each [['default', 'Default'], ['share', 'Include me'], ['exclude', 'Exclude me'], ['full', 'Cover full'], ['extra', '+ Extra']] as [value, label]}
            <button
              type="button"
              class:active={choiceMode === value}
              aria-pressed={choiceMode === value}
              onclick={() => (choiceMode = value)}>{label}</button
            >
          {/each}
        </div>
        {#if choiceMode === 'extra'}
          <AmountInput
            name="extra"
            label="Extra"
            bind:value={choiceExtra}
            bind:currency={choiceCurrency}
            rate={data.exchangeRate?.rate ?? null}
          />
        {/if}
      </div>
      {#if message}<p class="form-error" role="alert">{message}</p>{/if}<button
        class="btn primary full"
        disabled={busy}>Update share <Check size={16} /></button
      >
    </form>
    <div class="detail-actions">
      <button class="text-btn" onclick={() => editExpense(current!)}
        ><Pencil size={14} />Edit expense</button
      >
      <form
        method="POST"
        action="?/deleteExpense"
        use:enhance={() => {
          busy = true;
          return async ({ result, update }) => {
            busy = false;
            if (result.type === 'success') {
              await refreshAll();
              closeExpense();
            } else await update();
          };
        }}
      >
        <input type="hidden" name="id" value={current.id} /><button
          class="text-btn danger"
          disabled={busy}><Trash2 size={14} />Delete</button
        >
      </form>
    </div>{/if}
</Modal>
<Modal onClose={() => (modal = '')} open={modal === 'invite'} title="Invite"
  ><form method="POST" action="?/member" use:enhance={submit} class="stack">
    <label>Name<input name="name" bind:value={memberUsername} required maxlength="20" /></label>
    {#if message}<p class="form-error" role="alert">{message}</p>{/if}<button
      class="btn primary full"
      disabled={busy}>Invite to trip <Plus size={16} /></button
    ><button class="btn secondary full" type="button" onclick={copyLink}
      ><Copy size={15} />Copy trip link</button
    >
  </form></Modal
>
<Modal onClose={() => (modal = '')} open={modal === 'payment'} title="Payment">
  <form method="POST" action="?/payment" use:enhance={submit} class="stack">
    <div class="payment-entry-parties">
      <MemberSelect members={data.members} bind:value={paymentFrom} name="from" label="Sender" />
      <ArrowRight size={18} />
      <MemberSelect
        members={data.members}
        bind:value={paymentTo}
        name="to"
        label="Receiver"
        disabled={paymentFrom !== data.session.member_id}
      />
    </div>
    <AmountInput
      bind:value={paymentAmount}
      bind:currency={paymentCurrency}
      rate={data.exchangeRate?.rate ?? null}
    />
    <div class="form-grid">
      <label>Date<input type="date" name="date" value={today} required /></label>
      <label>Note<input name="note" maxlength="200" /></label>
    </div>
    {#if paymentFrom === paymentTo}<p class="form-error">Choose two different people.</p>{/if}
    {#if message}<p class="form-error" role="alert">{message}</p>{/if}
    {#if duplicatePayment}<p class="payment-warning" role="status">
        Same amount is already {duplicatePayment.confirmed_at === null
          ? 'Pending'
          : paymentTo === data.session.member_id
            ? 'Received'
            : 'Sent'}
      </p>{/if}
    <button class="btn primary payment-submit" disabled={busy || paymentFrom === paymentTo}>
      {paymentTo === data.session.member_id ? 'Confirm received' : 'Add payment'}<Check size={16} />
    </button>
  </form>
</Modal>
<Modal onClose={() => (modal = '')} open={modal === 'tags'} title="Tags"
  ><div class="tag-list">
    {#each data.tags as t}<button
        class:chosen={editingTag?.id === t.id}
        onclick={() => {
          editingTag = t;
          message = '';
        }}
        ><span><TagIcon size={15} /><strong>{t.name}</strong></span><span
          >{#each t.members as member}<NameBubble
              name={person(member).name}
              color={person(member).color}
              avatar={person(member).avatar}
            />{/each}
          <Pencil size={13} /></span
        ></button
      >{/each}
  </div>
  <form
    method="POST"
    action="?/tag"
    use:enhance={() => {
      busy = true;
      message = '';
      return async ({ result, update }) => {
        busy = false;
        if (result.type === 'success') {
          editingTag = null;
          await refreshAll();
        } else if (result.type === 'failure') message = String(result.data?.error);
        else await update();
      };
    }}
    class="stack"
  >
    {#key editingTag?.id}<input type="hidden" name="id" value={editingTag?.id || ''} /><label
        >{editingTag ? 'Edit tag' : 'New tag'}<input
          name="name"
          value={editingTag?.name || ''}
          required
          maxlength="40"
        /></label
      >
      <fieldset class="member-checkboxes">
        <legend>Shared by</legend>{#each data.members as m}<label class="checkbox"
            ><input
              type="checkbox"
              name="members"
              value={m.id}
              checked={!editingTag || editingTag.members.includes(m.id)}
            /><NameBubble name={m.name} color={m.color} avatar={m.avatar} /></label
          >{/each}
      </fieldset>{/key}{#if message}<p class="form-error" role="alert">{message}</p>{/if}
    <div class="modal-actions">
      {#if editingTag}<button
          type="button"
          class="btn secondary"
          onclick={() => (editingTag = null)}>New tag</button
        >{/if}<button class="btn primary" disabled={busy}
        >{editingTag ? 'Save tag' : 'Create tag'}<Check size={15} /></button
      >
    </div>
  </form>
  {#if editingTag}<form
      method="POST"
      action="?/deleteTag"
      use:enhance={() =>
        ({ result, update }) => {
          if (result.type === 'success') {
            editingTag = null;
            void refreshAll();
          } else void update();
        }}
    >
      <input type="hidden" name="id" value={editingTag.id} /><button class="text-btn danger"
        ><Trash2 size={14} />Remove tag</button
      >
    </form>{/if}</Modal
>
<Modal onClose={() => (modal = '')} open={modal === 'settings'} title="Trip"
  ><form method="POST" action="?/settings" use:enhance={submit} class="stack">
    <label>Trip name<input name="name" value={data.trip.name} required maxlength="60" /></label
    ><label>House / place<input name="house" value={data.trip.house} maxlength="100" /></label>
    <label
      >Posting link<input
        type="url"
        name="posting_url"
        value={data.trip.posting_url}
        maxlength="2048"
      /></label
    >
    <label
      >Location link<input
        type="url"
        name="location_url"
        value={data.trip.location_url}
        placeholder="Google Maps or Mapy.com pin for weather"
        maxlength="2048"
      /></label
    >
    <label>Text address<input name="address" value={data.trip.address} maxlength="300" /></label>
    <div class="form-grid">
      <label>Arrival<input type="date" name="start" bind:value={settingsArrival} required /></label
      ><label
        >Departure<input
          name="departure"
          type="date"
          min={settingsArrival ? departureDate(settingsArrival, 1) : undefined}
          max={settingsArrival ? departureDate(settingsArrival, 365) : undefined}
          value={departureDate(data.trip.start, data.trip.nights)}
          required
        /></label
      >
    </div>
    <button
      type="button"
      class="btn secondary"
      disabled={photosUploading}
      onclick={() => placePhotoInput.click()}
    >
      <Plus size={18} />{photosUploading ? photoProgress : 'Add place photos'}
    </button>
    {#if photoError}<p class="form-error" role="alert">{photoError}</p>{/if}
    <GooglePhotos
      tripId={data.trip.id}
      configured={data.googlePhotos.configured}
      connected={data.googlePhotos.connected}
      onImported={async (added) => {
        await refreshAll();
        if (added) {
          notice = `${added} added`;
          setTimeout(() => (notice = ''), 3000);
        }
      }}
    />
    {#if message}<p class="form-error" role="alert">{message}</p>{/if}<button
      class="btn primary full"
      disabled={busy || photosUploading}>Save trip <Check size={16} /></button
    >
  </form>
  <div class="settings-footer">
    <button type="button" class="text-btn danger" onclick={() => open('leave')}>
      <DoorOpen size={15} />Leave trip
    </button>
  </div>
</Modal>
<Modal onClose={() => (modal = '')} open={modal === 'leave'} title="Leave trip?">
  <form method="POST" action="?/leave" use:enhance={submit} class="stack">
    <p>Leave <strong>{data.trip.name}</strong>?</p>
    {#if message}<p class="form-error" role="alert">{message}</p>{/if}
    <div class="modal-actions">
      <button type="button" class="btn secondary" onclick={() => (modal = '')}>Cancel</button>
      <button class="btn primary danger-solid" disabled={busy}
        >{busy ? 'Leaving…' : 'Leave trip'}</button
      >
    </div>
  </form>
</Modal>
<Modal
  onClose={() => (modal = '')}
  open={modal === 'undo'}
  title={pendingPayment?.confirmed_at ? 'Move payment to Pending?' : 'Remove payment?'}
>
  {#if pendingPayment}<form method="POST" action="?/undoPayment" use:enhance={submit} class="stack">
      <input type="hidden" name="id" value={pendingPayment.id} />
      <input
        type="hidden"
        name="state"
        value={pendingPayment.confirmed_at === null ? 'pending' : 'paid'}
      />
      <div class="undo-mini-ticket">
        <div class="payment-parties">
          <NameBubble
            name={person(pendingPayment.from_id).name}
            color={person(pendingPayment.from_id).color}
            avatar={person(pendingPayment.from_id).avatar}
          /><ArrowRight size={16} /><NameBubble
            name={person(pendingPayment.to_id).name}
            color={person(pendingPayment.to_id).color}
            avatar={person(pendingPayment.to_id).avatar}
          />
        </div>
        <strong>{money(pendingPayment.amount)}</strong>
      </div>
      {#if message}<p class="form-error" role="alert">{message}</p>{/if}
      <div class="modal-actions">
        <button type="button" class="btn secondary" onclick={() => (modal = '')}>Cancel</button
        ><button class="btn primary" disabled={busy}
          >{pendingPayment.confirmed_at === null ? 'Remove payment' : 'Move to Pending'}</button
        >
      </div>
    </form>{/if}
</Modal>
<ReceiptImport
  open={modal === 'receipt'}
  tripId={data.trip.id}
  members={data.members}
  tags={data.tags}
  rate={data.exchangeRate?.rate ?? null}
  onClose={() => (modal = '')}
  onSaved={async () => {
    await refreshAll();
    notice = 'Saved';
    setTimeout(() => (notice = ''), 2400);
  }}
/>
<ReceiptViewer
  bind:receipt={viewedReceipt}
  receipts={data.receipts.map((receipt) => ({
    src: `/trip/${data.trip.id}/receipt/${receipt.id}`,
    mime: receipt.mime,
    name: receipt.merchant
  }))}
  onClose={() => (viewedReceipt = null)}
/>
