<script lang="ts">
  import { enhance } from '$app/forms';
  import { refreshAll } from '$app/navigation';
  import type { SubmitFunction } from '$app/forms';
  import { Check, Pencil, Plus, ShoppingBasket, Trash2, X } from '@lucide/svelte';
  import Modal from '#lib/Modal.svelte';
  import NameBubble from '#lib/NameBubble.svelte';
  import type { BringItem, Member, ShoppingItem, ShoppingList } from '#lib/types.ts';

  let {
    members,
    currentMemberId,
    shoppingLists,
    bringItems,
    onNotice
  }: {
    members: Member[];
    currentMemberId: string | null;
    shoppingLists: ShoppingList[];
    bringItems: BringItem[];
    onNotice: (text: string) => void;
  } = $props();

  let mode = $state<'buy' | 'bring'>('buy');
  let buyFilter = $state('all');
  let hideBought = $state(false);
  let bringFilter = $state<'all' | 'mine' | 'unassigned'>('all');
  let showNewList = $state(false);
  let busy = $state(false);
  let error = $state('');

  let editingList = $state<ShoppingList | null>(null);
  let deletingList = $state<ShoppingList | null>(null);
  let editingShoppingItem = $state<ShoppingItem | null>(null);
  let editingBringItem = $state<BringItem | null>(null);

  const memberById = $derived(new Map(members.map((member) => [member.id, member])));
  const orderedMembers = $derived([
    ...members.filter((member) => member.id === currentMemberId),
    ...members.filter((member) => member.id !== currentMemberId)
  ]);

  const activeBuyFilter = $derived(
    buyFilter === 'all' || shoppingLists.some((list) => list.id === buyFilter) ? buyFilter : 'all'
  );
  const visibleLists = $derived(
    activeBuyFilter === 'all'
      ? shoppingLists
      : shoppingLists.filter((list) => list.id === activeBuyFilter)
  );
  const buyOpenCount = $derived(
    shoppingLists.reduce((sum, list) => sum + list.items.filter((item) => !item.bought).length, 0)
  );
  const totalBought = $derived(
    shoppingLists.reduce((sum, list) => sum + list.items.filter((item) => item.bought).length, 0)
  );
  const bringOpenCount = $derived(bringItems.filter((item) => !item.done).length);
  const unassignedBring = $derived(bringItems.filter((item) => item.member_id === null));
  const shownBringMembers = $derived(
    bringFilter === 'mine'
      ? orderedMembers.filter((member) => member.id === currentMemberId)
      : bringFilter === 'unassigned'
        ? []
        : orderedMembers
  );

  function submitAction(options?: {
    reset?: boolean;
    toast?: string;
    onSuccess?: (data: Record<string, unknown> | undefined) => void;
  }): SubmitFunction {
    return ({ formElement }) => {
      busy = true;
      error = '';
      return async ({ result, update }) => {
        busy = false;
        if (result.type === 'failure') {
          error = String(result.data?.error || 'Could not save.');
          return;
        }
        if (result.type === 'success') {
          if (options?.reset) formElement.reset();
          options?.onSuccess?.(result.data as Record<string, unknown> | undefined);
          await refreshAll();
          if (options?.toast) onNotice(options.toast);
          return;
        }
        await update();
      };
    };
  }

  function itemChoices(item: ShoppingItem) {
    const full = item.choices
      .filter((choice) => choice.mode === 'full')
      .map((choice) => memberById.get(choice.member_id))
      .filter((member): member is Member => Boolean(member));
    const excluded = item.choices
      .filter((choice) => choice.mode === 'exclude')
      .map((choice) => memberById.get(choice.member_id))
      .filter((member): member is Member => Boolean(member));
    const my = currentMemberId
      ? item.choices.find((choice) => choice.member_id === currentMemberId)?.mode
      : undefined;
    const otherFull = full.length > 0 && !full.some((member) => member.id === currentMemberId);
    return { full, excluded, my, otherFull };
  }
</script>

<section class="lists-section">
  <div class="section-heading lists-heading">
    <div class="lists-heading-left">
      <h2>Lists</h2>
      <div class="filters" role="tablist" aria-label="List type">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'buy'}
          class:active={mode === 'buy'}
          onclick={() => {
            mode = 'buy';
            error = '';
          }}
        >
          To buy{#if buyOpenCount > 0}<span class="pill-count">{buyOpenCount}</span>{/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'bring'}
          class:active={mode === 'bring'}
          onclick={() => {
            mode = 'bring';
            error = '';
          }}
        >
          To bring{#if bringOpenCount > 0}<span class="pill-count">{bringOpenCount}</span>{/if}
        </button>
      </div>
    </div>
    {#if mode === 'buy'}
      <button
        type="button"
        class="btn primary"
        onclick={() => {
          showNewList = !showNewList;
          error = '';
        }}
      >
        <Plus size={16} />New list
      </button>
    {/if}
  </div>

  {#if error && !editingList && !deletingList && !editingShoppingItem && !editingBringItem}
    <p class="form-error" role="alert">{error}</p>
  {/if}

  {#if mode === 'buy'}
    {#if shoppingLists.length > 1 || totalBought > 0}
      <div class="lists-toolbar">
        {#if shoppingLists.length > 1}
          <div class="filters" aria-label="Shopping lists">
            <button
              type="button"
              class:active={activeBuyFilter === 'all'}
              onclick={() => (buyFilter = 'all')}>All</button
            >
            {#each shoppingLists as list (list.id)}
              <button
                type="button"
                class:active={activeBuyFilter === list.id}
                onclick={() => (buyFilter = list.id)}>{list.name}</button
              >
            {/each}
          </div>
        {:else}
          <div></div>
        {/if}
        {#if totalBought > 0}
          <button
            type="button"
            class="text-btn lists-toggle"
            class:active={hideBought}
            onclick={() => (hideBought = !hideBought)}
          >
            {hideBought ? `Show bought (${totalBought})` : 'Hide bought'}
          </button>
        {/if}
      </div>
    {/if}

    {#if showNewList}
      <form
        method="POST"
        action="?/shoppingList"
        use:enhance={submitAction({
          reset: true,
          toast: 'List created',
          onSuccess: (data) => {
            showNewList = false;
            if (typeof data?.id === 'string' && buyFilter !== 'all') buyFilter = data.id;
          }
        })}
        class="new-list-card"
      >
        <input name="name" placeholder="List name" aria-label="List name" required maxlength="40" />
        <button class="btn primary compact" disabled={busy}>Create</button>
        <button
          type="button"
          class="text-btn"
          onclick={() => {
            showNewList = false;
            error = '';
          }}>Cancel</button
        >
      </form>
    {/if}

    {#if visibleLists.length}
      <div class="list-stack">
        {#each visibleLists as list (list.id)}
          {@const items = list.items.filter((item) => !hideBought || !item.bought)}
          {@const left = list.items.filter((item) => !item.bought).length}
          <section class="list-card" aria-label={list.name}>
            <div class="list-card-head">
              <div class="list-card-title">
                <h3>{list.name}</h3>
                <div class="list-head-actions">
                  <button
                    type="button"
                    class="icon-btn sm"
                    aria-label={`Rename ${list.name}`}
                    onclick={() => {
                      editingList = list;
                      error = '';
                    }}><Pencil size={14} /></button
                  >
                  <button
                    type="button"
                    class="icon-btn sm danger"
                    aria-label={`Delete ${list.name}`}
                    onclick={() => {
                      deletingList = list;
                      error = '';
                    }}><Trash2 size={14} /></button
                  >
                </div>
              </div>
              <span class="list-progress" class:all-done={left === 0 && list.items.length > 0}>
                {left === 0 && list.items.length > 0 ? 'All bought' : `${left} left`}
              </span>
            </div>

            {#if items.length}
              {#each items as item (item.id)}
                {@const split = itemChoices(item)}
                {@const mutedMe = split.my === 'exclude' || split.otherFull}
                <div class="buy-row" class:bought={item.bought} class:muted-me={mutedMe}>
                  <form method="POST" action="?/toggleShoppingItem" use:enhance={submitAction()}>
                    <input type="hidden" name="id" value={item.id} />
                    <button
                      class="check-circle"
                      class:checked={item.bought}
                      aria-label={item.bought
                        ? `Mark ${item.title} not bought`
                        : `Mark ${item.title} bought`}
                      aria-pressed={item.bought}
                      disabled={busy}
                    >
                      <Check size={13} strokeWidth={3} />
                    </button>
                  </form>

                  <div class="item-info">
                    <button
                      type="button"
                      class="item-headline"
                      onclick={() => {
                        editingShoppingItem = item;
                        error = '';
                      }}
                    >
                      <span class="item-title">{item.title}</span>
                      {#if item.quantity}<span class="item-qty">{item.quantity}</span>{/if}
                    </button>

                    {#if split.full.length}
                      <div class="split-line">
                        <span>Paid in full by</span>
                        {#each split.full as member (member.id)}
                          <NameBubble
                            name={member.name}
                            color={member.color}
                            avatar={member.avatar}
                          />
                        {/each}
                      </div>
                    {:else if split.excluded.length === members.length && members.length > 0}
                      <div class="split-line">
                        <span class="split-warn">No one included</span>
                      </div>
                    {:else if split.excluded.length}
                      <div class="split-line">
                        <span>Without</span>
                        {#each split.excluded as member (member.id)}
                          <NameBubble
                            name={member.name}
                            color={member.color}
                            avatar={member.avatar}
                          />
                        {/each}
                      </div>
                    {/if}
                  </div>

                  {#if currentMemberId}
                    <div class="row-actions">
                      {#if !split.otherFull}
                        <form method="POST" action="?/shoppingChoice" use:enhance={submitAction()}>
                          <input type="hidden" name="item_id" value={item.id} />
                          <input
                            type="hidden"
                            name="mode"
                            value={split.my === 'exclude' ? 'share' : 'exclude'}
                          />
                          <button
                            class="stance-link"
                            class:is-out={split.my === 'exclude'}
                            aria-pressed={split.my === 'exclude'}
                            disabled={busy}
                          >
                            {split.my === 'exclude' ? 'Excluded' : 'Exclude'}
                          </button>
                        </form>
                      {/if}
                      <form method="POST" action="?/shoppingChoice" use:enhance={submitAction()}>
                        <input type="hidden" name="item_id" value={item.id} />
                        <input
                          type="hidden"
                          name="mode"
                          value={split.my === 'full' ? 'share' : 'full'}
                        />
                        <button
                          class="stance-link"
                          class:is-full={split.my === 'full'}
                          aria-pressed={split.my === 'full'}
                          disabled={busy}
                        >
                          {split.my === 'full'
                            ? 'Full'
                            : split.otherFull
                              ? 'Split full'
                              : 'Pay full'}
                        </button>
                      </form>
                    </div>
                  {/if}
                </div>
              {/each}
            {:else if list.items.length > 0}
              <p class="list-empty-note">All items bought</p>
            {/if}

            <form
              method="POST"
              action="?/shoppingItem"
              use:enhance={submitAction({ reset: true })}
              class="write-row"
            >
              <input type="hidden" name="list_id" value={list.id} />
              <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
              <input
                class="write-name"
                name="title"
                placeholder="Add item"
                aria-label={`Add item to ${list.name}`}
                required
                maxlength="100"
              />
              <input
                class="write-qty"
                name="quantity"
                placeholder="Qty"
                aria-label={`Quantity for ${list.name}`}
                maxlength="40"
              />
              <button class="write-submit" disabled={busy}>Add</button>
            </form>
          </section>
        {/each}
      </div>
    {:else if !showNewList}
      <div class="empty-state">
        <ShoppingBasket size={34} strokeWidth={1.3} />
        <h3>No shopping lists</h3>
        <button
          type="button"
          class="btn primary compact"
          onclick={() => {
            showNewList = true;
            error = '';
          }}><Plus size={16} />New list</button
        >
      </div>
    {/if}
  {:else}
    <div class="lists-toolbar">
      <div class="filters" aria-label="Filter people">
        <button
          type="button"
          class:active={bringFilter === 'all'}
          onclick={() => (bringFilter = 'all')}>Everyone</button
        >
        {#if currentMemberId}
          <button
            type="button"
            class:active={bringFilter === 'mine'}
            onclick={() => (bringFilter = 'mine')}>Mine</button
          >
        {/if}
        <button
          type="button"
          class:active={bringFilter === 'unassigned'}
          onclick={() => (bringFilter = 'unassigned')}
        >
          Unassigned{#if unassignedBring.length > 0}<span class="pill-count"
              >{unassignedBring.length}</span
            >{/if}
        </button>
      </div>
    </div>

    <div class="people-grid bring-grid">
      {#each shownBringMembers as member (member.id)}
        {@const items = bringItems.filter((item) => item.member_id === member.id)}
        {@const done = items.filter((item) => item.done).length}
        <article class="person-card bring-card" aria-label={member.name}>
          <div class="person-card-top bring-card-top">
            <NameBubble name={member.name} color={member.color} avatar={member.avatar} />
            <span class="list-progress" class:all-done={items.length > 0 && done === items.length}>
              {done} / {items.length}
            </span>
          </div>

          <div class="bring-rows">
            {#each items as item (item.id)}
              <div class="bring-row" class:done={item.done}>
                <form method="POST" action="?/toggleBringItem" use:enhance={submitAction()}>
                  <input type="hidden" name="id" value={item.id} />
                  <button
                    class="check-circle"
                    class:checked={item.done}
                    aria-label={item.done ? `Uncheck ${item.title}` : `Mark ${item.title} packed`}
                    aria-pressed={item.done}
                    disabled={busy}
                  >
                    <Check size={13} strokeWidth={3} />
                  </button>
                </form>

                <button
                  type="button"
                  class="bring-label"
                  onclick={() => {
                    editingBringItem = item;
                    error = '';
                  }}
                >
                  <span>{item.title}</span>{#if item.quantity}<span class="bring-qty">
                      · {item.quantity}</span
                    >{/if}
                </button>

                <form method="POST" action="?/deleteBringItem" use:enhance={submitAction()}>
                  <input type="hidden" name="id" value={item.id} />
                  <button
                    class="icon-btn sm danger row-del"
                    aria-label={`Remove ${item.title}`}
                    disabled={busy}><X size={15} /></button
                  >
                </form>
              </div>
            {:else}
              <p class="bring-empty-note">Nothing yet</p>
            {/each}
          </div>

          <form
            method="POST"
            action="?/bringItem"
            use:enhance={submitAction({ reset: true })}
            class="write-row"
          >
            <input type="hidden" name="member_id" value={member.id} />
            <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
            <input
              class="write-name"
              name="title"
              placeholder="Add item"
              aria-label={`Add item for ${member.name}`}
              required
              maxlength="100"
            />
            <button class="write-submit" disabled={busy}>Add</button>
          </form>
        </article>
      {/each}

      {#if bringFilter === 'all' || bringFilter === 'unassigned'}
        <article class="person-card bring-card unassigned" aria-label="Unassigned">
          <div class="person-card-top bring-card-top">
            <h3>Unassigned</h3>
            <span class="list-progress">{unassignedBring.length}</span>
          </div>

          <div class="bring-rows">
            {#each unassignedBring as item (item.id)}
              <div class="bring-row">
                <button
                  type="button"
                  class="bring-label"
                  onclick={() => {
                    editingBringItem = item;
                    error = '';
                  }}
                >
                  <span>{item.title}</span>{#if item.quantity}<span class="bring-qty">
                      · {item.quantity}</span
                    >{/if}
                </button>

                {#if currentMemberId}
                  <form method="POST" action="?/claimBringItem" use:enhance={submitAction()}>
                    <input type="hidden" name="id" value={item.id} />
                    <button class="btn soft compact" disabled={busy}>I'll bring</button>
                  </form>
                {/if}
              </div>
            {:else}
              <p class="bring-empty-note">Nothing unassigned</p>
            {/each}
          </div>

          <form
            method="POST"
            action="?/bringItem"
            use:enhance={submitAction({ reset: true })}
            class="write-row"
          >
            <input type="hidden" name="member_id" value="" />
            <span class="write-plus" aria-hidden="true"><Plus size={16} /></span>
            <input
              class="write-name"
              name="title"
              placeholder="Add unassigned item"
              aria-label="Add unassigned item"
              required
              maxlength="100"
            />
            <button class="write-submit" disabled={busy}>Add</button>
          </form>
        </article>
      {/if}
    </div>
  {/if}
</section>

<Modal
  open={Boolean(editingList)}
  onClose={() => {
    editingList = null;
    error = '';
  }}
  title="Rename list"
>
  {#if editingList}
    <form
      method="POST"
      action="?/shoppingList"
      use:enhance={submitAction({
        toast: 'Saved',
        onSuccess: () => (editingList = null)
      })}
      class="stack"
    >
      <input type="hidden" name="id" value={editingList.id} />
      <label>Name<input name="name" value={editingList.name} required maxlength="40" /></label>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingList = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn primary" disabled={busy}>Save</button>
      </div>
    </form>
  {/if}
</Modal>

<Modal
  open={Boolean(deletingList)}
  onClose={() => {
    deletingList = null;
    error = '';
  }}
  title="Delete list?"
>
  {#if deletingList}
    <form
      method="POST"
      action="?/deleteShoppingList"
      use:enhance={submitAction({
        toast: 'Removed',
        onSuccess: () => (deletingList = null)
      })}
      class="stack"
    >
      <input type="hidden" name="id" value={deletingList.id} />
      <p>
        Delete “{deletingList.name}”{#if deletingList.items.length}
          and its {deletingList.items.length}
          {deletingList.items.length === 1 ? 'item' : 'items'}{/if}?
      </p>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            deletingList = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn danger-solid" disabled={busy}>Delete list</button>
      </div>
    </form>
  {/if}
</Modal>

<Modal
  open={Boolean(editingShoppingItem)}
  onClose={() => {
    editingShoppingItem = null;
    error = '';
  }}
  title="Edit item"
>
  {#if editingShoppingItem}
    <form
      method="POST"
      action="?/shoppingItem"
      use:enhance={submitAction({
        toast: 'Saved',
        onSuccess: () => (editingShoppingItem = null)
      })}
      class="stack"
    >
      <input type="hidden" name="id" value={editingShoppingItem.id} />
      <label
        >Item<input
          name="title"
          value={editingShoppingItem.title}
          required
          maxlength="100"
        /></label
      >
      <div class="form-grid">
        <label
          >Quantity<input
            name="quantity"
            value={editingShoppingItem.quantity}
            maxlength="40"
          /></label
        >
        <label
          >List<select name="list_id" value={editingShoppingItem.list_id}>
            {#each shoppingLists as list (list.id)}
              <option value={list.id}>{list.name}</option>
            {/each}
          </select></label
        >
      </div>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingShoppingItem = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn primary" disabled={busy}>Save</button>
      </div>
    </form>
    <div class="detail-actions">
      <form
        method="POST"
        action="?/deleteShoppingItem"
        use:enhance={submitAction({
          toast: 'Removed',
          onSuccess: () => (editingShoppingItem = null)
        })}
      >
        <input type="hidden" name="id" value={editingShoppingItem.id} />
        <button class="text-btn danger" disabled={busy}><Trash2 size={14} />Delete</button>
      </form>
    </div>
  {/if}
</Modal>

<Modal
  open={Boolean(editingBringItem)}
  onClose={() => {
    editingBringItem = null;
    error = '';
  }}
  title="Edit item"
>
  {#if editingBringItem}
    <form
      method="POST"
      action="?/bringItem"
      use:enhance={submitAction({
        toast: 'Saved',
        onSuccess: () => (editingBringItem = null)
      })}
      class="stack"
    >
      <input type="hidden" name="id" value={editingBringItem.id} />
      <label
        >Item<input name="title" value={editingBringItem.title} required maxlength="100" /></label
      >
      <div class="form-grid">
        <label
          >Quantity<input name="quantity" value={editingBringItem.quantity} maxlength="40" /></label
        >
        <label
          >Assigned to<select name="member_id" value={editingBringItem.member_id ?? ''}>
            <option value="">Unassigned</option>
            {#each members as member (member.id)}
              <option value={member.id}>{member.name}</option>
            {/each}
          </select></label
        >
      </div>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn secondary"
          onclick={() => {
            editingBringItem = null;
            error = '';
          }}>Cancel</button
        >
        <button class="btn primary" disabled={busy}>Save</button>
      </div>
    </form>
    <div class="detail-actions">
      <form
        method="POST"
        action="?/deleteBringItem"
        use:enhance={submitAction({
          toast: 'Removed',
          onSuccess: () => (editingBringItem = null)
        })}
      >
        <input type="hidden" name="id" value={editingBringItem.id} />
        <button class="text-btn danger" disabled={busy}><Trash2 size={14} />Delete</button>
      </form>
    </div>
  {/if}
</Modal>
