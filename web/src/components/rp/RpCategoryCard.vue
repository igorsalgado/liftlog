<script setup lang="ts">
import { computed } from 'vue'
import { CATEGORY_LABELS } from '@/domain/categories'
import { dayMonthYear } from '@/domain/dates'
import type { CategoryRecords } from '@/domain/records'
import { formatWeight } from '@/domain/weight'

const props = defineProps<{ group: CategoryRecords }>()

const count = computed(() => {
  const n = props.group.items.length
  return `${n} ${n === 1 ? 'exercício' : 'exercícios'}`
})
</script>

<template>
  <section class="rp-card" :aria-labelledby="`rp-${group.category}`">
    <header class="rp-card__header">
      <h2 :id="`rp-${group.category}`" class="rp-card__title">
        {{ CATEGORY_LABELS[group.category] }}
      </h2>
      <span v-if="group.items.length" class="rp-card__count">{{ count }}</span>
    </header>

    <ul v-if="group.items.length" class="rp-card__list">
      <li v-for="item in group.items" :key="item.exerciseId" class="rp-row">
        <div class="rp-row__info">
          <span class="rp-row__name">{{ item.name }}</span>
          <span class="rp-row__date">{{ dayMonthYear(item.date) }}</span>
        </div>
        <div class="rp-row__value">
          <span class="rp-row__weight">
            {{ formatWeight(item.weightKg) }}<span class="rp-row__unit"> kg</span>
          </span>
          <span class="rp-row__reps">× {{ item.reps }} reps</span>
        </div>
      </li>
    </ul>
    <p v-else class="rp-card__empty">Nenhum registro ainda</p>
  </section>
</template>

<style scoped>
.rp-card {
  margin: 0 16px 12px;
  padding: 14px 16px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}

.rp-card__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.rp-card__title {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--accent);
}

.rp-card__count,
.rp-card__empty {
  font-size: 12px;
  color: var(--muted);
}

.rp-card__empty {
  margin: 10px 0 0;
  font-size: 14px;
}

.rp-card__list {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.rp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  padding: 8px 0;
}

.rp-row + .rp-row {
  border-top: 1px solid var(--border);
}

.rp-row__info,
.rp-row__value {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.rp-row__value {
  align-items: flex-end;
  flex-shrink: 0;
}

.rp-row__name {
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.rp-row__date,
.rp-row__reps {
  font-size: 12px;
  color: var(--muted);
}

.rp-row__weight {
  font-size: 18px;
  font-weight: 700;
  white-space: nowrap;
}

.rp-row__unit {
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
}
</style>
