<script setup lang="ts">
import { computed } from 'vue'
import type { WorkoutPlan } from '@/api/workoutPlans'
import { shortDate } from './format'

const props = defineProps<{
  today: string
  active: boolean
  drafts: WorkoutPlan[]
  scheduled: WorkoutPlan[]
  canCancel: boolean
}>()
const emit = defineEmits<{ review: [WorkoutPlan]; cancel: [WorkoutPlan] }>()

const featured = computed(() => {
  if (props.active) return undefined
  return props.drafts.find((draft) => draft.suggested_date === props.today)
    ?? props.drafts.find((draft) => !draft.suggested_date)
})
const older = computed(() => props.drafts.filter((draft) => draft.id !== featured.value?.id))
const count = computed(() => older.value.length + props.scheduled.length)
</script>

<template>
  <section v-if="featured || count" class="suggestions" aria-label="Sugestões de treino">
    <article v-if="featured" class="suggestions__feature">
      <div class="suggestions__detail">
        <p class="suggestions__tag">Sugerido pela IA</p>
        <h2>{{ featured.payload.name }}</h2>
        <p class="suggestions__meta">
          Hoje · {{ featured.payload.exercises.length }} {{ featured.payload.exercises.length === 1 ? 'exercício' : 'exercícios' }}
        </p>
      </div>
      <button type="button" class="suggestions__review" @click="emit('review', featured)">Revisar treino</button>
    </article>

    <details v-if="count" class="suggestions__inbox">
      <summary>Sugestões e agendados <span class="suggestions__count">{{ count }}</span></summary>
      <ul class="suggestions__list">
        <li v-for="draft in older" :key="draft.id">
          <button type="button" class="suggestions__row" @click="emit('review', draft)">
            <span class="suggestions__detail">
              <strong>{{ draft.payload.name }}</strong>
              <span class="suggestions__meta">
                {{ draft.suggested_date ? `Sugerido para ${shortDate(draft.suggested_date)}` : 'Sem data sugerida' }}
              </span>
            </span>
            <span aria-hidden="true" class="suggestions__link">Revisar</span>
          </button>
        </li>
        <li v-for="plan in scheduled" :key="plan.id" class="suggestions__scheduled">
          <details>
            <summary>
              {{ plan.payload.name }}
              <span class="suggestions__meta">Agendado · {{ shortDate(plan.planned_date!) }}</span>
            </summary>
            <ul class="suggestions__exercises">
              <li v-for="item in plan.payload.exercises" :key="item.name">{{ item.name }}</li>
            </ul>
            <button
              type="button" class="suggestions__link" :disabled="!canCancel"
              @click="emit('cancel', plan)"
            >
              Cancelar plano
            </button>
          </details>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.suggestions {
  display: grid;
  gap: 8px;
}
.suggestions__feature,
.suggestions__inbox {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
}
.suggestions__feature {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 12px;
}
.suggestions__detail {
  display: grid;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.suggestions h2, .suggestions p {
  margin: 0;
}
.suggestions h2 {
  font-size: 17px;
}
.suggestions__tag, .suggestions__meta {
  font-size: 13px;
}
.suggestions__tag, .suggestions__link {
  color: var(--accent);
}
.suggestions__meta {
  color: var(--muted);
}
.suggestions button {
  min-height: 44px;
  border: 0;
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}
.suggestions button:disabled {
  opacity: .5;
  cursor: default;
}
.suggestions__review {
  padding: 6px 12px;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--bg);
  font-weight: 700;
}
.suggestions summary {
  min-height: 44px;
  box-sizing: border-box;
  padding: 12px;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.suggestions__count {
  margin-inline-start: 6px;
  color: var(--muted);
}
.suggestions__list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.suggestions__list > li {
  border-top: 1px solid var(--border);
}
.suggestions__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  text-align: left;
  color: var(--text);
  background: transparent;
}
.suggestions__scheduled summary .suggestions__meta {
  display: block;
  padding-top: 2px;
}
.suggestions__scheduled button {
  background: transparent;
  margin-inline-start: 8px;
}
.suggestions__exercises {
  color: var(--muted);
}
</style>
