<script lang="ts">
  import MemberAvatar from '#lib/MemberAvatar.svelte';
  import Modal from '#lib/Modal.svelte';
  import PortionHint from '#lib/PortionHint.svelte';
  import Stepper from '#lib/Stepper.svelte';
  import type { FoodPlan } from '#lib/food-plan.svelte.ts';
  import { formatCount, judge } from '#lib/food.ts';

  let {
    plan,
    memberId,
    onClose
  }: { plan: FoodPlan; memberId: string | null; onClose: () => void } = $props();

  const member = $derived(plan.member(memberId));
</script>

<Modal
  open={Boolean(member)}
  title="Portions a day"
  {onClose}
  width="min(calc(100vw - 24px), 400px)"
>
  {#snippet headerExtra()}<PortionHint {plan} />{/snippet}
  {#if member}
    {@const { need, max } = judge(0, plan.needOf(member.id))}
    <div class="person">
      <MemberAvatar {member} /><b>{plan.nameOf(member.id)}</b>
      <Stepper
        label="Portions a day"
        value={plan.aDayOf(member.id)}
        min={1}
        onChange={(value) => plan.setADay(member.id, value)}
      />
    </div>
    <p>Enough for the trip<b>{formatCount(need)}–{formatCount(max)}</b></p>
  {/if}
  {#if plan.error}<p class="form-error" role="alert">{plan.error}</p>{/if}
  <div class="modal-actions">
    <button type="button" class="btn primary" onclick={onClose}>Done</button>
  </div>
</Modal>

<style>
  .person {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 56px;
    --avatar-size: 34px;
    --avatar-ring: transparent;
  }

  .person b {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  p:not(.form-error) {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin: 0;
    padding: 14px 0;
    border-top: 1px solid var(--line);
    color: var(--ink-2);
  }

  p b {
    color: var(--ink);
  }
</style>
