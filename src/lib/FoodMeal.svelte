<script lang="ts">
  import { Minus, Plus } from '@lucide/svelte';
  import FoodPicture from '#lib/FoodPicture.svelte';
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { formatCount, isPickable, MEALS, roundPortions, type MealSpot } from '#lib/food.ts';
  import type { Member } from '#lib/types.ts';

  let {
    plan,
    spot,
    actor,
    look,
    shortNames,
    onOpenItem,
    onNew,
    onClose
  }: {
    plan: FoodPlan;
    /** The meal to add food to, 'anytime', or null when closed. */
    spot: MealSpot | 'anytime' | null;
    actor: string | null;
    look: string | null;
    shortNames: Map<string, string>;
    onOpenItem: (itemId: string) => void;
    onNew: (spot: MealSpot | 'anytime') => void;
    onClose: () => void;
  } = $props();

  const place = $derived(spot && spot !== 'anytime' ? spot : null);
  const members = $derived(
    look ? plan.members.filter((member) => member.id === look) : plan.members
  );
  const labelFor = (member: Member) =>
    member.id === plan.me ? 'You' : (shortNames.get(member.id) ?? member.name);

  const title = $derived.by(() => {
    if (!spot) return '';
    if (spot === 'anytime') return 'Anytime';
    const day = new Date(`${spot.day}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    });
    return `${day}, ${MEALS.find((meal) => meal.key === spot.meal)!.title.toLowerCase()}`;
  });

  const foods = $derived.by(() => {
    if (!actor || !spot) return [];
    return [...plan.items.values()]
      .filter((item) => isPickable(item.kind))
      .map((item) => {
        const people: { member: Member; name: string; count: number }[] = [];
        let total = 0;
        for (const member of members) {
          const count = plan.cellPortions(member.id, item.id, place);
          if (count <= 0) continue;
          total = roundPortions(total + count);
          people.push({ member, name: labelFor(member), count });
        }
        return {
          id: item.id,
          title: item.title,
          emoji: item.emoji,
          image: item.image ?? '',
          mine: plan.cellPortions(actor, item.id, place),
          total,
          people
        };
      });
  });

  const inHere = $derived(foods.filter((food) => food.total > 0));
  const choices = $derived(foods.filter((food) => food.total <= 0));

  function step(itemId: string, current: number, delta: number) {
    if (!spot || !actor) return;
    plan.setCellPortion(actor, itemId, place, Math.max(0, roundPortions(current + delta)));
  }

  function add(itemId: string, current: number) {
    if (!spot || !actor) return;
    plan.setCellPortion(actor, itemId, place, roundPortions(current + 1));
    onClose();
  }
</script>

<Modal open={Boolean(spot)} {title} {onClose} width="min(calc(100vw - 24px), 640px)">
  {#snippet headerExtra()}
    {#if actor && actor !== plan.me}<span class="who-head">{plan.nameOf(actor)}</span>{/if}
  {/snippet}
  <button type="button" class="btn soft" onclick={() => spot && onNew(spot)}
    ><Plus size={16} />Something new</button
  >
  {#if inHere.length}
    <section class="here" aria-label="Already here">
      <h3>Already here</h3>
      <div class="here-list">
        {#each inHere as food (food.id)}
          <div class="here-item">
            <div class="here-top">
              <button
                type="button"
                class="dish-link"
                onclick={() => {
                  onClose();
                  onOpenItem(food.id);
                }}
              >
                <span class="pic"
                  ><FoodPicture emoji={food.emoji} image={food.image} title={food.title} /></span
                >
                <b>{food.title}</b>
              </button>
              <div class="stepper">
                <button
                  type="button"
                  class="round"
                  aria-label={`${food.title}: fewer portions`}
                  disabled={food.mine <= 0}
                  onclick={() => step(food.id, food.mine, -1)}><Minus size={16} /></button
                >
                <b class="count">{formatCount(food.mine)}</b>
                <button
                  type="button"
                  class="round pri"
                  aria-label={`${food.title}: more portions`}
                  onclick={() => step(food.id, food.mine, 1)}><Plus size={16} /></button
                >
              </div>
            </div>
            {#if !look && food.people.length}
              <div class="who">
                {#each food.people as person (person.member.id)}
                  <span class="who-pill name-bubble color-{person.member.color % 6}">
                    <MemberAvatar member={person.member} />
                    <span class="who-name">{person.name}</span>
                    {#if person.count !== 1}<b>×{formatCount(person.count)}</b>{/if}
                  </span>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {/if}
  {#if choices.length}
    <section aria-label="Add food">
      <h3>{inHere.length ? 'Other food' : 'Food'}</h3>
      <div class="choice-list">
        {#each choices as food (food.id)}
          <button type="button" class="food" onclick={() => add(food.id, food.mine)}>
            <span><FoodPicture emoji={food.emoji} image={food.image} title={food.title} /></span><b
              >{food.title}</b
            >
            <Plus size={17} />
          </button>
        {/each}
      </div>
    </section>
  {/if}
  {#if place}
    <button
      type="button"
      class="text-btn danger off"
      onclick={() => {
        plan.setMeal(place, false);
        onClose();
      }}>Remove this meal for everyone</button
    >
  {/if}
</Modal>

<style>
  .who-head {
    font-size: 0.9375rem;
    color: var(--ink-3);
  }

  section {
    margin-top: 18px;
  }

  h3 {
    padding-bottom: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    letter-spacing: 0;
    color: var(--ink-3);
  }

  .here h3 {
    color: var(--link);
  }

  .here-list {
    display: flex;
    flex-direction: column;
  }

  .here-item {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 0;
    border-top: 1px solid var(--line);
  }

  .here-top {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .dish-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
  }

  .dish-link .pic {
    flex: none;
    font-size: 1.5rem;
    line-height: 1;
  }

  .dish-link b {
    font-weight: 650;
    overflow-wrap: anywhere;
  }

  .dish-link:hover b {
    text-decoration: underline;
  }

  .stepper {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .count {
    min-width: 20px;
    text-align: center;
    font-size: 0.9375rem;
    font-variant-numeric: tabular-nums;
  }

  .round {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: var(--surface-sub);
    color: var(--ink);
  }

  .round.pri {
    background: var(--pill-0-bg);
    color: var(--pill-0-fg);
  }

  .round:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .who {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding-left: 34px;
  }

  .who-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    height: 26px;
    padding: 0 9px 0 3px;
    border-radius: 99px;
    font-size: 0.8125rem;
    font-weight: 600;
    --avatar-size: 20px;
    --avatar-ring: transparent;
  }

  .who-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who-pill b {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    opacity: 0.82;
  }

  .choice-list {
    display: grid;
    gap: 0 28px;
  }

  .food {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    min-height: 50px;
    border-top: 1px solid var(--line);
    text-align: left;
  }

  .food > span {
    font-size: 1.5rem;
    line-height: 1;
  }

  .food b {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .food :global(svg) {
    color: var(--ink-3);
  }

  button.food:hover b {
    text-decoration: underline;
  }

  .off {
    margin-top: 18px;
  }

  @media (min-width: 700px) {
    .choice-list {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
