<script lang="ts">
  import { Cookie, CupSoda, Moon, Sun, Sunrise } from '@lucide/svelte';
  import type { MealKey } from '#lib/food.ts';

  let { meal, size = 17 }: { meal: MealKey; size?: number } = $props();
  const ICONS = { breakfast: Sunrise, lunch: Sun, dinner: Moon, snacks: Cookie, drinks: CupSoda };
  const Icon = $derived(ICONS[meal]);
</script>

<Icon {size} aria-hidden="true" />
