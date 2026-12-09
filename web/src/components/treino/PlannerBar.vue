<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import type { ExerciseRecord } from '@/db/types'
import { CATEGORIES, categoryTitle, type Category } from '@/domain/categories'
import { normalize } from '@/domain/normalize'

const MAX_SUGGESTIONS = 6

const props = defineProps<{
  exercises: ExerciseRecord[]
  /** `nameNorm` of everything already in today's workout (planned or with sets). */
  taken: ReadonlySet<string>
  category: Category
  /** Resolves `true` when the exercise entered the plan (the field is then cleared). */
  submit: (input: { name: string; category: Category }) => Promise<boolean>
}>()
const emit = defineEmits<{ 'update:category': [value: Category]; 'focus-exercise': [focused: boolean]; done: [] }>()

const name = ref('')
const focused = ref(false)
const busy = ref(false)
const input = ref<HTMLInputElement | null>(null)
const uid = Math.random().toString(36).slice(2, 8)

const nameNorm = computed(() => normalize(name.value))
// Empty field: recents not yet in the day; typing: autocomplete over the same pool.
const suggestions = computed(() =>
  props.exercises
    .filter((e) => !props.taken.has(e.nameNorm) && e.nameNorm.includes(nameNorm.value))
    .slice(0, MAX_SUGGESTIONS),
)
const showSuggestions = computed(() => focused.value && suggestions.value.length > 0)

const category = computed({
  get: () => props.category,
  set: (value: Category) => emit('update:category', value),
})

async function add(entry: { name: string; category: Category }) {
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
  await nextTick()
  input.value?.focus()
}

function pick(exercise: ExerciseRecord) {
  emit('update:category', exercise.category)
  void add({ name: exercise.name, category: exercise.category })
}

onMounted(() => input.value?.focus())
</script>

<template>
  <form class="planner card" aria-label="Adicionar exercícios" @submit.prevent="add({ name, category })">
    <p class="card__label">Adicionar exercícios</p>
    <div class="planner__row">
      <div class="field field--grow">
        <label class="field__label" :for="`planner-name-${uid}`">Exercício</label>
        <input
          :id="`planner-name-${uid}`"
          ref="input"
          v-model="name"
          class="field__input"
          type="text"
          autocomplete="off"
          enterkeyhint="done"
          maxlength="80"
          placeholder="Ex.: Supino reto"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="showSuggestions"
          :aria-controls="`planner-suggestions-${uid}`"
          @focus="focused = true; emit('focus-exercise', true)"
          @blur="focused = false; emit('focus-exercise', false)"
        >
        <ul
          v-show="showSuggestions"
          :id="`planner-suggestions-${uid}`"
          class="suggestions"
          role="listbox"
          aria-label="Seus exercícios"
        >
          <li v-for="exercise in suggestions" :key="exercise.id" role="presentation">
            <button
              type="button"
              role="option"
              :aria-selected="false"
              class="suggestions__item"
              @mousedown.prevent
              @click="pick(exercise)"
            >
              <span>{{ exercise.name }}</span>
              <span class="suggestions__category">{{ categoryTitle(exercise.category) }}</span>
            </button>
          </li>
        </ul>
      </div>
      <div class="field">
        <label class="field__label" :for="`planner-category-${uid}`">Categoria</label>
        <select :id="`planner-category-${uid}`" v-model="category" class="field__input field__select">
          <option v-for="c in CATEGORIES" :key="c" :value="c">{{ categoryTitle(c) }}</option>
        </select>
      </div>
    </div>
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

.planner__row {
  display: flex;
  gap: 10px;
}

.field {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field--grow {
  flex: 1;
  min-width: 0;
}

.field__label {
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
}

.field__input {
  width: 100%;
  min-height: 48px;
  padding: 0 12px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 16px;
}

.field__select {
  min-width: 112px;
  appearance: none;
  padding-right: 32px;
  background-image:
    linear-gradient(45deg, transparent 50%, var(--muted) 50%),
    linear-gradient(135deg, var(--muted) 50%, transparent 50%);
  background-position:
    calc(100% - 18px) 50%,
    calc(100% - 13px) 50%;
  background-size: 5px 5px;
  background-repeat: no-repeat;
}

.suggestions {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 5;
  margin: 4px 0 0;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}

.suggestions__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;
}

.suggestions__category {
  color: var(--muted);
  font-size: 12px;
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
