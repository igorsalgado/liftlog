<script setup lang="ts" generic="T extends string = HistoryPeriod">
import { computed } from 'vue'
import { PERIODS, type HistoryPeriod } from './format'

const props = defineProps<{ options?: ReadonlyArray<{ value: T; label: string }> }>()
const model = defineModel<T>({ required: true })
const items = computed(() => (props.options ?? PERIODS) as ReadonlyArray<{ value: T; label: string }>)
</script>

<template>
  <div class="chips" role="radiogroup" aria-label="Período">
    <button
      v-for="period in items"
      :key="period.value"
      type="button"
      role="radio"
      class="chip"
      :class="{ 'chip--active': model === period.value }"
      :aria-checked="model === period.value"
      @click="model = period.value"
    >
      {{ period.label }}
    </button>
  </div>
</template>

<style scoped>
.chips {
  display: flex;
  gap: 8px;
  padding: 8px 16px 12px;
}

.chip {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.chip--active {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
</style>
