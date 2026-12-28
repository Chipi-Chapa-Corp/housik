<script lang="ts">
  import Modal from '#lib/Modal.svelte';
  import PortionHint from '#lib/PortionHint.svelte';
  import Stepper from '#lib/Stepper.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { MEALS, type Meal, type MealKey } from '#lib/food.ts';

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
  const usual = (key: MealKey) => MEALS.find((meal) => meal.key === key)!;
  /** Snacks have no number. */
  const counted = (meal: Meal) => meal.on && usual(meal.key).needs > 0;
</script>

<Modal open={Boolean(day)} {title} {onClose} width="min(calc(100vw - 24px), 440px)">
  {#if meals.some(counted)}
    <div class="label"><PortionHint {plan} /><span>Portions<br />per person</span></div>
  {/if}
  {#each meals as meal (meal.key)}
    {@const name = usual(meal.key).title}
    <div class="meal">
      <button
        type="button"
        role="switch"
        aria-checked={meal.on}
        onclick={() => plan.setMeal({ day: meal.day, meal: meal.key }, { on: !meal.on })}
      >
        <i></i><span>{name}</span>
      </button>
      {#if counted(meal)}
        <Stepper
          label={`${name}, portions per person`}
          value={meal.needs}
          onChange={(value) => plan.setMeal({ day: meal.day, meal: meal.key }, { needs: value })}
        />
      {/if}
    </div>
  {/each}
  {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
  <div class="modal-actions">
    <button type="button" class="btn primary" onclick={onClose}>Done</button>
  </div>
</Modal>

<style>
  .label {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    margin: -14px 0 4px;
  }

  /* As wide as the buttons and the number below it. */
  .label > span:last-child {
    width: 124px;
    margin-left: -18px;
    font-size: 0.9375rem;
    font-weight: 650;
    line-height: 1.25;
    text-align: center;
    color: var(--ink-2);
  }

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

  @media (min-width: 821px) {
    .label > span:last-child {
      width: 112px;
      margin-left: -12px;
    }
  }
</style>
