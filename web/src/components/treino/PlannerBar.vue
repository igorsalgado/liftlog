<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { ExerciseRecord } from '@/db/types'
import type { Category } from '@/domain/categories'
import ExerciseFields from './ExerciseFields.vue'

const props = defineProps<{
  exercises: ExerciseRecord[]
  /** `nameNorm` of everything already in today's workout (planned or with sets). */
  taken: ReadonlySet<string>
  category: Category
  /** Resolves `true` when the exercise entered the plan (the field is then cleared). */
  submit: (input: { name: string; category: Category }) => Promise<boolean>
}>()
const emit = defineEmits<{ 'update:category': [value: Category]; done: [] }>()

const name = ref('')
const busy = ref(false)
const fields = ref<InstanceType<typeof ExerciseFields>>()

const category = computed({
  get: () => props.category,
  set: (value: Category) => emit('update:category', value),
})

async function add(entry: { name: string; category: Category }, keepTyping = true) {
  if (busy.value) return
  busy.value = true
  // Keep whatever the user typed while the save was in flight: drop only the submitted text.
  const typed = name.value
  try {
    if (await props.submit(entry)) {
      name.value = name.value.startsWith(typed) ? name.value.slice(typed.length).trimStart() : name.value
    }
  } finally {
    busy.value = false
  }
  if (keepTyping) {
    await nextTick()
    fields.value?.focusName()
  }
}

function pick(exercise: ExerciseRecord) {
  emit('update:category', exercise.category)
  void add({ name: exercise.name, category: exercise.category }, false)
}

</script>

<template>
  <form class="planner card" aria-label="Adicionar exercícios" @submit.prevent="add({ name, category })">
    <p class="card__label">Adicionar exercícios</p>
    <ExerciseFields
      ref="fields" v-model:name="name" v-model:category="category"
      :exercises="exercises" :taken="taken" @pick="pick"
    />
    <div class="planner__actions">
      <button type="submit" class="planner__add" :disabled="busy">+ Adicionar</button>
      <button type="button" class="planner__done" @click="emit('done')">Pronto</button>
    </div>
  </form>
</template>

<style scoped>
.planner {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.planner .card__label {
  margin: 0;
}

.planner__actions {
  display: flex;
  gap: 10px;
}

.planner__add,
.planner__done {
  flex: 1;
  min-height: 54px;
  border-radius: var(--radius-md);
  font: inherit;
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
}

.planner__add {
  border: 0;
  background: var(--accent);
  color: var(--on-accent);
}

.planner__add:disabled {
  opacity: 0.6;
  cursor: default;
}

.planner__done {
  border: 1px solid var(--border-input);
  background: transparent;
  color: var(--text);
}
</style>
