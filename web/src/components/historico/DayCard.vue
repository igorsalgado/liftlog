<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DayView } from '@/db/types'
import { dayTitle, daySubtitle, setsLine } from './format'

const props = defineProps<{ day: DayView }>()

const open = ref(false)
const title = computed(() => dayTitle(props.day))
const subtitle = computed(() => daySubtitle(props.day))
const panelId = computed(() => `day-${props.day.workout.id}`)
</script>

<template>
  <article class="day">
    <button
      type="button"
      class="day__head"
      :aria-expanded="open"
      :aria-controls="panelId"
      @click="open = !open"
    >
      <span class="day__text">
        <span class="day__title">{{ title }}</span>
        <span class="day__subtitle">{{ subtitle }}</span>
      </span>
      <svg
        class="day__chevron"
        :class="{ 'day__chevron--open': open }"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
      >
        <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    </button>
    <ul v-if="open" :id="panelId" class="day__exercises">
      <li v-for="item in day.exercises" :key="item.exerciseOrder" class="day__exercise">
        <span class="day__name">{{ item.exercise.name }}</span>
        <span class="day__sets">{{ setsLine(item.sets) }}</span>
      </li>
    </ul>
  </article>
</template>

<style scoped>
.day {
  margin: 0 16px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.day__head {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 14px 16px;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.day__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}

.day__title {
  font-size: 16px;
  font-weight: 600;
}

.day__subtitle {
  font-size: 13px;
  color: var(--muted);
}

.day__chevron {
  flex: none;
  color: var(--muted);
  transition: transform 0.15s;
}

.day__chevron--open {
  transform: rotate(90deg);
}

.day__exercises {
  margin: 0;
  padding: 0 16px 8px;
  list-style: none;
}

.day__exercise {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
}

.day__name {
  font-size: 15px;
  font-weight: 600;
}

.day__sets {
  font-size: 14px;
  color: var(--muted);
}
</style>
