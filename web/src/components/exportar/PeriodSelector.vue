<script setup lang="ts">
import { VALID_DAYS, type ExportDays } from '@/export/markdown'

const model = defineModel<ExportDays>({ required: true })

const options = VALID_DAYS.map((value) => ({ value, label: value === 1 ? 'Hoje' : `${value} dias` }))
</script>

<template>
  <div class="period" role="radiogroup" aria-label="Período">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      class="period__option"
      :class="{ 'period__option--active': model === option.value }"
      :aria-checked="model === option.value"
      @click="model = option.value"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.period {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--surface);
  border: 1px solid var(--border);
}

.period__option {
  min-height: 44px;
  padding: 4px 1px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.period__option--active {
  background: var(--surface-2);
  color: var(--text);
}
</style>
