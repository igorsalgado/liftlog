<script setup lang="ts">
import { computed } from 'vue'
import type { DayExercise } from '@/db/types'
import { categoryTitle } from '@/domain/categories'
import { setsLine } from './format'

const props = defineProps<{ item: DayExercise }>()
defineEmits<{ edit: [] }>()

const line = computed(() => setsLine(props.item.sets))
</script>

<template>
  <li class="saved">
    <svg class="saved__check" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M7 12.5l3.2 3.2L17 9" />
    </svg>
    <div class="saved__body">
      <span class="saved__category">{{ categoryTitle(item.exercise.category) }}</span>
      <span class="saved__name">{{ item.exercise.name }}</span>
      <span class="saved__sets">{{ line }}</span>
    </div>
    <button
      type="button"
      class="saved__edit"
      :aria-label="`Editar ${item.exercise.name}`"
      @click="$emit('edit')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      </svg>
    </button>
  </li>
</template>

<style scoped>
.saved {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 8px 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.saved__check {
  flex: none;
  width: 22px;
  height: 22px;
}

.saved__check circle {
  fill: var(--accent);
}

.saved__check path {
  fill: none;
  stroke: var(--on-accent);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.saved__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.saved__category {
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.saved__name {
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.saved__sets {
  color: var(--muted);
  font-size: 13px;
}

.saved__edit {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.saved__edit svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
}
</style>
