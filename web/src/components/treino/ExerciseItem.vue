<script setup lang="ts">
import { computed } from 'vue'
import { categoryTitle } from '@/domain/categories'
import type { DayEntry } from './planEntries'
import { setsLine } from './format'

const props = defineProps<{ entry: DayEntry }>()
defineEmits<{ edit: [] }>()

const summary = computed(() =>
  props.entry.kind === 'done' ? setsLine(props.entry.item.sets) : 'Sem séries ainda',
)
</script>

<template>
  <li class="item" :data-kind="entry.kind">
    <svg class="item__mark" :class="{ 'item__mark--done': entry.kind === 'done' }" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path v-if="entry.kind === 'done'" d="M7 12.5l3.2 3.2L17 9" />
    </svg>
    <div class="item__body">
      <span class="item__category">{{ categoryTitle(entry.category) }}</span>
      <span class="item__name">{{ entry.name }}</span>
      <span class="item__sets">{{ summary }}</span>
    </div>
    <button
      v-if="entry.kind === 'done'"
      type="button"
      class="item__edit"
      :aria-label="`Editar ${entry.name}`"
      @click="$emit('edit')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      </svg>
    </button>
  </li>
</template>

<style scoped>
.item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 8px 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.item__mark {
  flex: none;
  width: 22px;
  height: 22px;
}

.item__mark circle {
  fill: none;
  stroke: var(--border-input);
  stroke-width: 2;
}

.item__mark--done circle {
  fill: var(--accent);
  stroke: none;
}

.item__mark path {
  fill: none;
  stroke: var(--on-accent);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.item__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.item__category {
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.item__name {
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item__sets {
  color: var(--muted);
  font-size: 13px;
}

.item__edit {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.item__edit svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
}
</style>
