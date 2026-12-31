<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { enhance, type SubmitFunction } from '$app/forms';
  import { Upload, X, Check, Plus, Pencil, Trash2 } from '@lucide/svelte';
  import Modal from './Modal.svelte';
  import ReceiptPreview from './ReceiptPreview.svelte';
  import ReceiptViewer from './ReceiptViewer.svelte';
  import AmountInput from './AmountInput.svelte';
  import MemberSelect from './MemberSelect.svelte';
  import PeopleSelect from './PeopleSelect.svelte';
  import { slidePill } from './slide-pill';
  import {
    maxReceipts,
    maxReceiptBytes,
    receiptScanConcurrency,
    expenseImageUrl,
    distinctOriginalTitle,
    type ReceiptReviewItem,
    type ReceiptReview
  } from './receipts';
  import type { Member, Expense, Tag } from './types';
  import { cents } from './money';
  import { inputCurrency, toCzk } from './currency';

  let {
    open,
    tripId,
    members,
    currentMemberId,
    tags,
    rate,
    onClose,
    onSaved
  }: {
    open: boolean;
    tripId: string;
    members: Member[];
    currentMemberId: string | null;
    tags: Tag[];
    rate: number | null;
    onClose: () => void;
    onSaved: () => void | Promise<void>;
  } = $props();

  type UploadReceipt = {
    key: string;
    file: File;
    src: string;
    mime: string;
    currency: string;
    status: 'ready' | 'processing' | 'succeeded' | 'failed';
    draft: string;
    payer: string;
    kind: Expense['kind'];
    date: string;
    members: string[];
    tag_ids: string[];
    items: (ReceiptReviewItem & { currency: string; expanded?: boolean })[];
    error: string;
  };

  function initialPayer() {
    if (currentMemberId && members.some((member) => member.id === currentMemberId))
      return currentMemberId;
    return members[0]?.id ?? '';
  }

  let receipts = $state<UploadReceipt[]>([]);
  let defaultPayer = $state(untrack(() => initialPayer()));
  let activeKey = $state('');
  let phase = $state<'select' | 'processing' | 'review'>('select');
  let error = $state('');
  let busy = $state(false);
  let enlarged = $state<{ src: string; mime: string; name: string } | null>(null);
  let fileInput = $state<HTMLInputElement>();
  let generation = 0;
  let controller: AbortController | undefined;
  let wasOpen = false;

  const activeReceipt = $derived(
    receipts.find((receipt) => receipt.key === activeKey) ?? receipts[0] ?? null
  );
  const totalItems = $derived(receipts.reduce((sum, receipt) => sum + receipt.items.length, 0));
  const totalAmount = $derived(
    receipts.reduce((sum, receipt) => sum + receiptSubtotal(receipt), 0)
  );

  const money = (amount: number) =>
    new Intl.NumberFormat('cs-CZ', {
      style: 'currency',
      currency: 'CZK',
      minimumFractionDigits: 2
    }).format(amount / 100);

  function itemTotal(item: ReceiptReviewItem) {
    try {
      return toCzk(cents(item.amount || '0'), inputCurrency(item.currency), rate);
    } catch {
      return 0;
    }
  }

  function receiptSubtotal(receipt: UploadReceipt) {
    return receipt.items.reduce((sum, item) => sum + itemTotal(item), 0);
  }

  function itemPrice(item: ReceiptReviewItem) {
    try {
      return new Intl.NumberFormat('cs-CZ', {
        style: 'currency',
        currency: inputCurrency(item.currency),
        minimumFractionDigits: 2
      }).format(cents(item.amount || '0') / 100);
    } catch {
      return '—';
    }
  }

  function itemOverrideLabel(
    receipt: UploadReceipt,
    item: ReceiptReviewItem & { currency: string }
  ): string {
    const parts: string[] = [];
    if (item.members !== undefined || item.tag_ids !== undefined) {
      const tagIds = item.tag_ids ?? receipt.tag_ids;
      const memberIds = item.members ?? receipt.members;
      const isAll =
        members.length > 0 && memberIds.length === members.length && tagIds.length === 0;
      if (isAll) parts.push('Everyone');
      else {
        const names = [
          ...tags.filter((tag) => tagIds.includes(tag.id)).map((tag) => tag.name),
          ...members.filter((member) => memberIds.includes(member.id)).map((member) => member.name)
        ];
        if (!names.length) parts.push('No one');
        else if (names.length <= 2) parts.push(names.join(', '));
        else parts.push(`${names.length} selected`);
      }
    }
    if (item.date !== undefined && item.date !== receipt.date) parts.push(item.date);
    return parts.join(' · ');
  }

  function hasValidShare(memberIds: string[], tagIds: string[]) {
    return (
      memberIds.length > 0 || tags.some((tag) => tagIds.includes(tag.id) && tag.members.length > 0)
    );
  }

  function release() {
    generation++;
    controller?.abort();
    for (const receipt of receipts) URL.revokeObjectURL(receipt.src);
    receipts = [];
    defaultPayer = initialPayer();
    activeKey = '';
    phase = 'select';
    error = '';
    busy = false;
    enlarged = null;
  }

  function setDefaultPayer(payerId: string) {
    defaultPayer = payerId;
    for (const receipt of receipts) receipt.payer = payerId;
  }

  $effect(() => {
    if (open !== wasOpen) {
      wasOpen = open;
      untrack(release);
    }
  });

  onDestroy(() => {
    controller?.abort();
    for (const receipt of receipts) URL.revokeObjectURL(receipt.src);
  });

  function discard(draft: string) {
    if (draft) void fetch(`/trip/${tripId}/receipt/${draft}`, { method: 'DELETE' }).catch(() => {});
  }

  function close() {
    controller?.abort();
    for (const receipt of receipts) discard(receipt.draft);
    onClose();
  }

  function addFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    error = '';
    for (const file of Array.from(input.files || [])) {
      if (receipts.length >= maxReceipts) {
        error = `Choose up to ${maxReceipts} receipts.`;
        break;
      }
      if (!file.size || file.size > maxReceiptBytes) {
        error = `${file.name}: file limit is 10 MB.`;
        continue;
      }
      if (
        receipts.some(
          (receipt) =>
            receipt.file.name === file.name &&
            receipt.file.size === file.size &&
            receipt.file.lastModified === file.lastModified
        )
      )
        continue;
      receipts.push({
        key: crypto.randomUUID(),
        file,
        src: URL.createObjectURL(file),
        mime: file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'image/png'),
        currency: 'CZK',
        status: 'ready',
        draft: '',
        payer: defaultPayer || initialPayer(),
        kind: 'product',
        date: new Date().toISOString().slice(0, 10),
        members: members.map((member) => member.id),
        tag_ids: [],
        items: [{ title: '', amount: '', currency: 'CZK', expanded: true }],
        error: ''
      });
    }
    input.value = '';
  }

  function remove(receipt: UploadReceipt) {
    const index = receipts.findIndex((entry) => entry.key === receipt.key);
    discard(receipt.draft);
    URL.revokeObjectURL(receipt.src);
    receipts = receipts.filter((entry) => entry.key !== receipt.key);
    if (!receipts.length) {
      activeKey = '';
      if (phase === 'review') phase = 'select';
    } else if (activeKey === receipt.key) {
      activeKey = receipts[Math.min(index, receipts.length - 1)].key;
    }
  }

  function enlarge(receipt: UploadReceipt) {
    enlarged = { src: receipt.src, mime: receipt.mime, name: receipt.file.name };
  }

  async function upload(receipt: UploadReceipt, manual = false) {
    const form = new FormData();
    form.set('file', receipt.file);
    form.set('manual', String(manual));
    const response = await fetch(`/trip/${tripId}/scan`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.any([
        AbortSignal.timeout(150_000),
        ...(controller ? [controller.signal] : [])
      ])
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error || 'Upload failed. Try again.');
    return value;
  }

  async function processReceipts() {
    if (!receipts.length) return;
    phase = 'processing';
    error = '';
    controller = new AbortController();
    const token = generation;
    const files = [...receipts];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(receiptScanConcurrency, files.length) }, async () => {
        while (next < files.length && token === generation && !controller?.signal.aborted) {
          const receipt = files[next++];
          receipt.status = 'processing';
          try {
            const value = await upload(receipt);
            if (token !== generation) {
              discard(value.id);
              return;
            }
            receipt.draft = value.id;
            receipt.currency = value.currency === 'EUR' ? 'EUR' : 'CZK';
            receipt.status = value.status;
            receipt.error = value.error || '';
            receipt.items = value.items.length
              ? value.items.map(
                  (item: {
                    title: string;
                    original_title?: string;
                    image?: string;
                    amount: number;
                    currency: string;
                  }) => ({
                    title: item.title,
                    original_title: item.original_title || '',
                    image: item.image || '',
                    amount: (item.amount / 100).toFixed(2),
                    currency: item.currency === 'EUR' ? 'EUR' : 'CZK'
                  })
                )
              : [{ title: '', amount: '', currency: 'CZK', expanded: true }];
          } catch (cause) {
            if (token !== generation) return;
            receipt.status = 'failed';
            receipt.error = cause instanceof Error ? cause.message : 'Upload failed. Try again.';
          }
        }
      })
    );
    if (token === generation && !controller.signal.aborted) {
      activeKey = receipts[0]?.key ?? '';
      phase = 'review';
    }
  }

  function validateAll(): string | null {
    for (const receipt of receipts) {
      if (!members.some((member) => member.id === receipt.payer)) {
        activeKey = receipt.key;
        return 'Choose who paid.';
      }
      if (!receipt.date) {
        activeKey = receipt.key;
        return 'Choose a date for each receipt.';
      }
      if (!hasValidShare(receipt.members, receipt.tag_ids)) {
        activeKey = receipt.key;
        return 'Select at least one person.';
      }
      if (!receipt.items.length) {
        activeKey = receipt.key;
        return 'Add at least one item to each receipt.';
      }
      for (const item of receipt.items) {
        if (!item.title.trim()) {
          activeKey = receipt.key;
          item.expanded = true;
          return 'Enter a name for each item.';
        }
        try {
          if (cents(item.amount || '') <= 0) throw new Error();
        } catch {
          activeKey = receipt.key;
          item.expanded = true;
          return 'Enter a valid amount for each item.';
        }
        if (!['EUR', 'CZK'].includes(item.currency)) {
          activeKey = receipt.key;
          item.expanded = true;
          return 'Choose EUR or CZK for each item.';
        }
        if (!hasValidShare(item.members ?? receipt.members, item.tag_ids ?? receipt.tag_ids)) {
          activeKey = receipt.key;
          item.expanded = true;
          return 'Select at least one person.';
        }
      }
    }
    return null;
  }

  const save: SubmitFunction = async ({ formData, cancel }) => {
    const validationError = validateAll();
    if (validationError) {
      error = validationError;
      cancel();
      return;
    }
    busy = true;
    error = '';
    try {
      for (const receipt of receipts) {
        if (!receipt.draft) {
          const value = await upload(receipt, true);
          receipt.draft = value.id;
          receipt.currency = value.currency;
        }
      }
      const reviews: ReceiptReview[] = receipts.map(
        ({ draft, payer, kind, date, members, tag_ids, items }) => ({
          draft,
          payer,
          kind,
          date,
          members,
          tag_ids,
          items: items.map(
            ({ title, original_title, image, amount, currency, date, members, tag_ids }) => ({
              title,
              original_title,
              image,
              amount,
              currency,
              date,
              members,
              tag_ids
            })
          )
        })
      );
      formData.set('receipts', JSON.stringify(reviews));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Upload failed. Try again.';
      busy = false;
      cancel();
      return;
    }
    return async ({ result, update }) => {
      busy = false;
      if (result.type === 'success') {
        await onSaved();
        onClose();
      } else if (result.type === 'failure')
        error = String(result.data?.error || 'Could not import receipts.');
      else await update();
    };
  };
</script>

{#snippet reviewTabs()}
  {#if phase === 'review' && receipts.length > 1}
    <div
      class="receipt-tabs"
      role="tablist"
      aria-label="Receipts"
      use:slidePill={`${activeReceipt?.key}:${receipts.map((r) => receiptSubtotal(r)).join(',')}`}
    >
      {#each receipts as receipt, index (receipt.key)}
        <button
          type="button"
          role="tab"
          aria-selected={activeReceipt?.key === receipt.key}
          class:active={activeReceipt?.key === receipt.key}
          onclick={() => {
            activeKey = receipt.key;
            error = '';
          }}
        >
          <span
            class="status-dot"
            class:warn={receipt.status === 'failed'}
            role="img"
            aria-label={receipt.status === 'succeeded' ? 'Scan succeeded' : 'Scan failed'}
          ></span>
          <span>#{index + 1} · {money(receiptSubtotal(receipt))}</span>
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

<Modal
  {open}
  title={phase === 'review'
    ? receipts.length === 1
      ? 'Review receipt'
      : 'Review receipts'
    : 'Receipts'}
  headerExtra={phase === 'review' && receipts.length > 1 ? reviewTabs : undefined}
  onClose={close}
  flush={phase === 'review'}
  variant="default"
  width={phase === 'review' ? '860px' : '760px'}
>
  <div class="receipt-workspace">
    {#if phase !== 'review'}
      <div class="stack">
        <input
          class="file-input"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          aria-label="Receipt files"
          bind:this={fileInput}
          onchange={addFiles}
          disabled={phase === 'processing'}
        />
        <button
          class="btn primary full receipt-upload"
          type="button"
          disabled={phase === 'processing'}
          onclick={() => fileInput?.click()}><Upload size={16} />Upload receipts</button
        >
        {#if members.length}
          <div class="select-payer-row">
            <span class="select-payer-label">Paid by</span>
            <MemberSelect
              {members}
              value={defaultPayer}
              onchange={setDefaultPayer}
              label="Paid by"
              disabled={phase === 'processing'}
            />
          </div>
        {/if}
        {#if receipts.length}
          <div class="receipt-selection" aria-label="Selected receipts">
            {#each receipts as receipt (receipt.key)}
              <article class="receipt-selection-card" data-status={receipt.status}>
                <ReceiptPreview
                  src={receipt.src}
                  mime={receipt.mime}
                  name={receipt.file.name}
                  onEnlarge={() => enlarge(receipt)}
                />
                {#if phase === 'select'}
                  <button
                    class="icon-btn receipt-remove"
                    type="button"
                    aria-label={`Remove receipt ${receipt.file.name}`}
                    onclick={() => remove(receipt)}><Trash2 size={16} /></button
                  >
                {/if}
                {#if receipt.status === 'processing'}
                  <div
                    class="receipt-scan"
                    role="status"
                    aria-label={`Processing ${receipt.file.name}`}
                  >
                    <div class="receipt-scan-band" aria-hidden="true"></div>
                  </div>
                {:else if receipt.status === 'succeeded' || receipt.status === 'failed'}
                  <span
                    class="receipt-status"
                    class:succeeded={receipt.status === 'succeeded'}
                    class:failed={receipt.status === 'failed'}
                    role="img"
                    aria-label={receipt.status === 'succeeded' ? 'Scan succeeded' : 'Scan failed'}
                  >
                    {#if receipt.status === 'succeeded'}<Check size={17} />{:else}<X
                        size={17}
                      />{/if}
                  </span>
                {/if}
                <span class="receipt-filename">{receipt.file.name}</span>
              </article>
            {/each}
          </div>
        {/if}
        {#if error}<p class="form-error" role="alert">{error}</p>{/if}
        <button
          class="btn primary full"
          type="button"
          disabled={!receipts.length || phase === 'processing'}
          onclick={processReceipts}>{phase === 'processing' ? 'Processing…' : 'Continue'}</button
        >
      </div>
    {:else if activeReceipt}
      <form
        method="POST"
        action="?/importReceipts"
        use:enhance={save}
        class="review-form"
        novalidate
      >
        <div
          class="review-split"
          data-status={activeReceipt.status}
          data-receipt={activeReceipt.file.name}
        >
          <aside class="review-photo-pane">
            <div class="review-photo-wrap">
              <ReceiptPreview
                src={activeReceipt.src}
                mime={activeReceipt.mime}
                name={activeReceipt.file.name}
                onEnlarge={() => enlarge(activeReceipt)}
              />
            </div>

            <div class="review-photo-summary">
              <div class="summary-top">
                <strong class="summary-total">{money(receiptSubtotal(activeReceipt))}</strong>
                <span class="summary-count">
                  {activeReceipt.items.length}
                  {activeReceipt.items.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              <div class="summary-meta">
                <span
                  class="scan-badge"
                  class:warn={activeReceipt.status === 'failed'}
                  role={receipts.length === 1 ? 'img' : undefined}
                  aria-label={receipts.length === 1
                    ? activeReceipt.status === 'succeeded'
                      ? 'Scan succeeded'
                      : 'Scan failed'
                    : undefined}
                >
                  <span class="status-dot" class:warn={activeReceipt.status === 'failed'}></span>
                  {activeReceipt.status === 'failed' ? 'Manual review' : 'Scanned'}
                </span>
                <button
                  class="icon-btn sm danger"
                  type="button"
                  aria-label={`Remove receipt ${activeReceipt.file.name}`}
                  disabled={busy}
                  onclick={() => remove(activeReceipt)}><Trash2 size={15} /></button
                >
              </div>
            </div>
          </aside>

          <section class="review-items-pane">
            <div class="review-controls">
              <div class="review-controls-row">
                <div
                  class="segmented review-type"
                  role="group"
                  aria-label="Receipt type"
                  use:slidePill={activeReceipt.kind}
                >
                  {#each [['product', 'Groceries'], ['other', 'Extra'], ['rent', 'Rent']] as [value, label]}
                    <button
                      type="button"
                      class:active={activeReceipt.kind === value}
                      aria-pressed={activeReceipt.kind === value}
                      onclick={() => (activeReceipt.kind = value as Expense['kind'])}
                      >{label}</button
                    >
                  {/each}
                </div>

                <label class="ctrl-date">
                  <input type="date" aria-label="Date" bind:value={activeReceipt.date} required />
                </label>
              </div>

              <div class="review-controls-row">
                <div class="ctrl-payer">
                  <span class="ctrl-label">Paid by</span>
                  <MemberSelect
                    {members}
                    bind:value={activeReceipt.payer}
                    label="Paid by"
                    disabled={busy}
                  />
                </div>

                <PeopleSelect
                  {members}
                  {tags}
                  selectedTags={activeReceipt.tag_ids}
                  onTagsChange={(ids) => (activeReceipt.tag_ids = ids)}
                  selected={activeReceipt.members}
                  onchange={(ids) => (activeReceipt.members = ids)}
                />
              </div>
            </div>

            {#if activeReceipt.error}
              <p class="review-banner-error">{activeReceipt.error}</p>
            {/if}

            <div class="review-item-list native-scroll">
              {#each activeReceipt.items as item, i}
                {@const override = itemOverrideLabel(activeReceipt, item)}
                {@const original = distinctOriginalTitle(item.title, item.original_title)}
                <div class="review-product" class:editing={Boolean(item.expanded)}>
                  <div class="review-item-row">
                    <button
                      type="button"
                      class="review-item-open"
                      onclick={() => (item.expanded = !item.expanded)}
                    >
                      {#if item.image}
                        <span class="expense-thumb sm">
                          <img
                            src={expenseImageUrl(tripId, item.image)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                        </span>
                      {/if}
                      <span class="review-item-text">
                        <span class="review-item-name-wrap">
                          <span class="review-item-name" class:placeholder={!item.title}
                            >{item.title || 'New item'}</span
                          >
                          {#if override}<span class="override-badge">{override}</span>{/if}
                        </span>
                        {#if original}<span class="review-item-orig">{original}</span>{/if}
                      </span>
                      <span class="dot-leader" aria-hidden="true"></span>
                      <strong class="review-item-price">{itemPrice(item)}</strong>
                    </button>
                    <div class="review-row-acts">
                      <button
                        class="icon-btn sm"
                        type="button"
                        aria-label={item.expanded ? 'Done editing item' : 'Edit item'}
                        aria-expanded={Boolean(item.expanded)}
                        aria-controls={`item-settings-${activeReceipt.key}-${i}`}
                        onclick={() => (item.expanded = !item.expanded)}
                      >
                        {#if item.expanded}<Check size={15} />{:else}<Pencil size={14} />{/if}
                      </button>
                      <button
                        class="icon-btn sm danger"
                        type="button"
                        aria-label="Remove item"
                        onclick={() => activeReceipt.items.splice(i, 1)}><X size={15} /></button
                      >
                    </div>
                  </div>

                  {#if item.expanded}
                    <div
                      class="review-inline-editor"
                      id={`item-settings-${activeReceipt.key}-${i}`}
                    >
                      <div class="inline-top">
                        <input
                          class="inline-name"
                          aria-label="Item name"
                          placeholder="Item name"
                          bind:value={item.title}
                          required
                          maxlength="100"
                        />
                        <AmountInput
                          name={null}
                          currencyName={null}
                          compact
                          label="Item amount"
                          bind:value={item.amount}
                          bind:currency={item.currency}
                          {rate}
                        />
                      </div>
                      <div class="inline-bottom">
                        <label class="ctrl-date subtle">
                          <input
                            type="date"
                            aria-label="Date"
                            value={item.date ?? activeReceipt.date}
                            onchange={(event) => (item.date = event.currentTarget.value)}
                            required
                          />
                        </label>
                        <PeopleSelect
                          {members}
                          {tags}
                          subtle
                          selectedTags={item.tag_ids ?? activeReceipt.tag_ids}
                          onTagsChange={(ids) => (item.tag_ids = ids)}
                          selected={item.members ?? activeReceipt.members}
                          onchange={(ids) => (item.members = ids)}
                        />
                        {#if item.image}
                          <button
                            class="text-btn reset-btn danger"
                            type="button"
                            onclick={() => (item.image = '')}>Remove photo</button
                          >
                        {/if}
                        {#if item.date !== undefined || item.members !== undefined || item.tag_ids !== undefined}
                          <button
                            class="text-btn reset-btn"
                            type="button"
                            onclick={() => {
                              delete item.date;
                              delete item.members;
                              delete item.tag_ids;
                            }}>Use receipt defaults</button
                          >
                        {/if}
                        <button
                          class="inline-done"
                          type="button"
                          onclick={() => (item.expanded = false)}>Done</button
                        >
                      </div>
                    </div>
                  {/if}
                </div>
              {/each}
            </div>

            {#if activeReceipt.items.some((item) => !['EUR', 'CZK'].includes(item.currency))}
              <p class="review-banner-error">Choose EUR or CZK for each item.</p>
            {/if}

            <div class="review-add-row">
              <button
                type="button"
                class="review-add-btn"
                onclick={() =>
                  activeReceipt.items.push({
                    title: '',
                    amount: '',
                    currency: activeReceipt.currency === 'EUR' ? 'EUR' : 'CZK',
                    expanded: true
                  })}><Plus size={15} />Add item</button
              >
            </div>
          </section>
        </div>

        {#if error}<p class="form-error review-error-bar" role="alert">{error}</p>{/if}

        <div class="review-footer">
          <button class="btn secondary" type="button" onclick={close}>Cancel</button>
          <button
            class="btn primary"
            disabled={busy ||
              !receipts.length ||
              receipts.some(
                (receipt) =>
                  !receipt.items.length ||
                  receipt.items.some((item) => !['EUR', 'CZK'].includes(item.currency))
              )}
          >
            {busy
              ? 'Saving…'
              : `Add ${totalItems} ${totalItems === 1 ? 'item' : 'items'} for ${money(totalAmount)}`}
            <Check size={16} />
          </button>
        </div>
      </form>
    {/if}
  </div>
</Modal>

<ReceiptViewer
  bind:receipt={enlarged}
  receipts={receipts.map((receipt) => ({
    src: receipt.src,
    mime: receipt.mime,
    name: receipt.file.name
  }))}
  onClose={() => (enlarged = null)}
/>

<style>
  .receipt-workspace {
    width: 100%;
    min-width: 0;
  }
  .file-input {
    display: none;
  }
  .receipt-upload {
    min-height: 46px;
  }
  .select-payer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 12px 8px 14px;
    border-radius: 14px;
    background: var(--surface-sub);
  }
  .select-payer-label {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink-2);
    white-space: nowrap;
  }
  .receipt-selection {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    max-height: 54dvh;
    overflow-y: auto;
    padding: 2px;
  }
  .receipt-selection-card {
    position: relative;
    min-width: 0;
    border-radius: 16px;
    background: var(--surface-sub);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .receipt-filename {
    font-size: 0.875rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .receipt-remove {
    position: absolute;
    top: 16px;
    right: 16px;
    z-index: 2;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-sm);
  }
  .receipt-status {
    position: absolute;
    top: 16px;
    left: 16px;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    z-index: 1;
  }
  .receipt-status.succeeded {
    color: var(--green);
    background: var(--green-soft);
  }
  .receipt-status.failed {
    color: var(--red);
    background: var(--red-soft);
  }
  .receipt-scan {
    position: absolute;
    inset: 12px 12px auto;
    height: 160px;
    overflow: hidden;
    background: color-mix(in srgb, var(--ink) 6%, transparent);
    border-radius: 12px;
    pointer-events: none;
  }
  .receipt-scan-band {
    position: absolute;
    inset: 0 0 auto;
    height: 35%;
    background: linear-gradient(transparent, color-mix(in srgb, var(--ink) 20%, transparent));
    border-bottom: 2px solid var(--ink-2);
    animation: receipt-sweep 1.6s ease-in-out infinite alternate;
  }
  @keyframes receipt-sweep {
    from {
      transform: translateY(-100%);
    }
    to {
      transform: translateY(186%);
    }
  }

  /* Header multi-receipt switcher */
  .receipt-tabs {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: 999px;
    background: var(--surface-sub);
    max-width: 100%;
    overflow-x: auto;
  }
  .receipt-tabs button {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 999px;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--ink-3);
    white-space: nowrap;
  }
  .receipt-tabs button:hover {
    color: var(--ink);
  }
  .receipt-tabs button.active {
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-sm);
    transition: none;
  }
  .receipt-tabs:global(.is-sliding) button.active {
    background: transparent;
    box-shadow: none;
    transition: none;
  }
  .receipt-tabs :global(.slide-pill) {
    border-radius: 999px;
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--green);
    flex-shrink: 0;
  }
  .status-dot.warn {
    background: var(--red);
  }

  /* Flat split review workspace */
  .review-form {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .review-split {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    min-height: 0;
  }

  /* Left photo rail */
  .review-photo-pane {
    padding: 18px;
    background: var(--canvas);
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }
  .review-photo-wrap :global(.receipt-preview) {
    height: 290px;
    padding: 10px;
    border-radius: 14px;
    background: var(--surface-sub);
    cursor: zoom-in;
    transition: background-color 0.16s var(--ease);
  }
  .review-photo-wrap :global(.receipt-preview:hover) {
    background: color-mix(in srgb, var(--surface-sub) 78%, var(--ink) 8%);
  }
  .review-photo-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .summary-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .summary-total {
    font-size: 1.25rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
  }
  .summary-count {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-3);
    white-space: nowrap;
  }
  .summary-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .scan-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--green);
  }
  .scan-badge.warn {
    color: var(--red);
  }

  /* Right items pane */
  .review-items-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .review-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 20px;
    border-bottom: 1px dashed var(--line-strong);
  }
  .review-controls-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .ctrl-payer {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-height: 36px;
    min-width: 0;
    max-width: 100%;
    padding: 3px 4px 3px 11px;
    border-radius: 10px;
    background: var(--surface-sub);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-2);
  }
  .ctrl-label {
    white-space: nowrap;
    flex-shrink: 0;
  }
  .ctrl-payer :global(.member-picker) {
    min-height: 30px;
    padding: 3px 9px 3px 10px;
    font-size: 0.875rem;
  }
  .ctrl-payer :global(.member-picker.has-avatar) {
    padding: 2px 9px 2px 3px;
  }
  .ctrl-payer :global(.member-picker .name-avatar) {
    width: 22px;
    height: 22px;
  }
  .review-type {
    padding: 3px;
    border-radius: 10px;
    gap: 2px;
  }
  .review-type button {
    min-height: 30px;
    padding: 4px 11px;
    font-size: 0.875rem;
    border-radius: 7px;
  }
  .ctrl-date {
    display: inline-flex;
    flex-direction: row;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 11px;
    border-radius: 10px;
    background: var(--surface-sub);
    color: var(--ink-2);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .ctrl-date.subtle {
    min-height: 32px;
    padding: 0 10px;
    border-radius: 999px;
    background: var(--surface);
  }
  .ctrl-date input {
    width: auto;
    min-height: 32px;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .ctrl-date input:focus {
    background: transparent;
    box-shadow: none;
    outline: none;
  }
  .review-banner-error {
    margin: 10px 20px 0;
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--red-soft);
    color: var(--red);
    font-size: 0.875rem;
    font-weight: 600;
  }

  /* Scrollable dot-leader item list */
  .review-item-list {
    display: flex;
    flex-direction: column;
    padding: 4px 20px;
    max-height: min(46dvh, 380px);
    overflow-y: auto;
    flex: 1;
    min-height: 180px;
  }
  .review-product {
    border-bottom: 1px solid var(--line);
  }
  .review-product:last-child {
    border-bottom: 0;
  }
  .review-item-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 0;
  }
  .review-item-open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
    text-align: left;
  }
  .review-item-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex-shrink: 1;
  }
  .review-item-orig {
    font-size: 0.8125rem;
    color: var(--ink-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .review-item-name-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-shrink: 1;
  }
  .review-item-name {
    font-size: 0.9375rem;
    font-weight: 550;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .review-item-name.placeholder {
    color: var(--ink-3);
  }
  .override-badge {
    font-size: 0.8125rem;
    font-weight: 600;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .review-item-price {
    font-size: 0.9375rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--ink);
  }
  .review-row-acts {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    opacity: 0.45;
    transition: opacity 0.14s var(--ease);
  }
  .review-product:hover .review-row-acts,
  .review-product:focus-within .review-row-acts,
  .review-product.editing .review-row-acts {
    opacity: 1;
  }

  /* Flat inline item editor */
  .review-inline-editor {
    padding: 10px 12px 12px;
    margin: 0 0 10px;
    border-radius: 12px;
    background: var(--surface-sub);
    display: flex;
    flex-direction: column;
    gap: 8px;
    animation: card-slide-in 0.15s var(--ease) backwards;
  }
  .inline-top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 210px);
    gap: 8px;
    align-items: center;
  }
  .inline-top > :global(.amount-field) {
    min-width: 0;
  }
  .inline-name {
    min-height: 40px;
    padding: 6px 11px;
    border-radius: 10px;
    background: var(--surface);
    font-size: 0.9375rem;
  }
  .inline-top :global(.amount-field input) {
    min-height: 40px;
    background: var(--surface);
  }
  .inline-bottom {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .reset-btn {
    font-size: 0.8125rem;
    padding: 4px 8px;
  }
  .inline-done {
    margin-left: auto;
    padding: 5px 14px;
    border-radius: 999px;
    background: var(--cta-bg);
    color: var(--cta-fg);
    font-size: 0.875rem;
    font-weight: 650;
  }

  /* Bare add-item strip */
  .review-add-row {
    padding: 10px 20px;
    border-top: 1px dashed var(--line-strong);
  }
  .review-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink-2);
    padding: 4px 8px 4px 2px;
    border-radius: 8px;
    transition: color 0.15s var(--ease);
  }
  .review-add-btn:hover {
    color: var(--ink);
  }

  /* Pinned footer */
  .review-error-bar {
    margin: 0 20px 10px;
  }
  .review-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 20px;
    border-top: 1px solid var(--line);
    background: var(--surface);
    flex-shrink: 0;
  }

  @media (max-width: 720px) {
    .review-split {
      grid-template-columns: minmax(0, 1fr);
    }
    .review-photo-pane {
      flex-direction: row;
      align-items: center;
      border-right: 0;
      border-bottom: 1px solid var(--line);
      padding: 12px 16px;
    }
    .review-photo-wrap {
      width: 82px;
      flex-shrink: 0;
    }
    .review-photo-wrap :global(.receipt-preview) {
      height: 98px;
      padding: 6px;
    }
    .review-photo-summary {
      flex: 1;
      min-width: 0;
    }
    .review-controls {
      padding: 12px 16px;
    }
    .review-item-list {
      padding: 4px 16px;
      max-height: 38dvh;
      min-height: 120px;
    }
    .review-add-row {
      padding: 8px 16px;
    }
    .review-footer {
      padding: 12px 16px;
      flex-wrap: wrap;
    }
    .review-row-acts {
      opacity: 0.75;
    }
  }
  @media (max-width: 560px) {
    .receipt-selection {
      grid-template-columns: minmax(0, 1fr);
    }
    .inline-top {
      grid-template-columns: minmax(0, 1fr);
    }
    .review-footer {
      flex-direction: column-reverse;
      align-items: stretch;
    }
    .review-footer button {
      width: 100%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .receipt-scan-band {
      animation: none;
      top: 50%;
      transform: translateY(-50%);
    }
  }
</style>
