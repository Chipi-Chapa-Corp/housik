<script lang="ts">
  import Modal from '#lib/Modal.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { MEALS, type MealKey } from '#lib/food.ts';

  let { plan, day, onClose }: { plan: FoodPlan; day: string | null; onClose: () => void } =
    $props();

  const meals = $derived(plan.table.find((row) => row[0].day === day) ?? []);
  const title = $derived(
    day
      ? new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', {
          weekday: 'long',
          day: 'numeric',
          month: 'long'
        })
      : ''
  );
  const titleOf = (key: MealKey) => MEALS.find((meal) => meal.key === key)!.title;
</script>

<Modal open={Boolean(day)} {title} {onClose} width="min(calc(100vw - 24px), 440px)">
  {#each meals as meal (meal.key)}
    <div class="meal">
      <button
        type="button"
        role="switch"
        aria-checked={meal.on}
        onclick={() => plan.setMeal({ day: meal.day, meal: meal.key }, !meal.on)}
      >
        <i></i><span>{titleOf(meal.key)}</span>
      </button>
    </div>
  {/each}
  {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
  <div class="modal-actions">
    <button type="button" class="btn primary" onclick={onClose}>Done</button>
  </div>
</Modal>

<style>
  .meal {
    display: flex;
    align-items: center;
    min-height: 56px;
  }

  .meal + .meal {
    border-top: 1px solid var(--line);
  }

  [role='switch'] {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    text-align: left;
    font-weight: 600;
  }

  [aria-checked='false'] {
    color: var(--ink-3);
    font-weight: 500;
  }

  i {
    position: relative;
    flex: none;
    width: 44px;
    height: 26px;
    border-radius: 99px;
    background: var(--ink-3);
    transition: background-color 0.15s var(--ease);
  }

  i::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--surface);
    transition: transform 0.15s var(--ease);
  }

  [aria-checked='true'] i {
    background: var(--green);
  }

  [aria-checked='true'] i::after {
    transform: translateX(18px);
  }
</style>
