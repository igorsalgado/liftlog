<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { lastSets } from '@/db/treinoQueries'
import type { ExerciseRecord, SetRecord } from '@/db/types'
import { CATEGORIES, categoryTitle, type Category } from '@/domain/categories'
import { normalize } from '@/domain/normalize'
import { parseReps, parseWeight, weightText } from './format'

export interface CardDraft {
  name: string
  category: Category
  /** Values already typed (edit) or empty strings (new card). */
  sets: Array<{ reps: string; kg: string }>
  editing: boolean
}

export interface CardResult {
  name: string
  category: Category
  sets: Array<{ reps: number; weightKg: number }>
}

const MIN_SETS = 1
const MAX_SETS = 10
const MAX_SUGGESTIONS = 6

const props = defineProps<{ draft: CardDraft; exercises: ExerciseRecord[]; today: string }>()
const emit = defineEmits<{
  'focus-exercise': [focused: boolean]
  change: [value: { name: string; category: Category }]
  save: [value: CardResult]
  remove: []
  cancel: []
}>()

interface Row {
  reps: string
  kg: string
  repsTouched: boolean
  kgTouched: boolean
}

const name = ref(props.draft.name)
const category = ref<Category>(props.draft.category)
const rows = ref<Row[]>(
  props.draft.sets.map((s) => ({
    ...s,
    repsTouched: props.draft.editing,
    kgTouched: props.draft.editing,
  })),
)
const placeholders = ref<SetRecord[]>([])
const nameFocused = ref(false)
const error = ref('')
const nameInput = ref<HTMLInputElement | null>(null)
const uid = Math.random().toString(36).slice(2, 8)

watch([name, category], () => emit('change', { name: name.value, category: category.value }), {
  immediate: true,
})

const nameNorm = computed(() => normalize(name.value))
const matched = computed(() => props.exercises.find((e) => e.nameNorm === nameNorm.value))

const suggestions = computed(() =>
  props.exercises
    .filter((e) => e.nameNorm !== nameNorm.value && e.nameNorm.includes(nameNorm.value))
    .slice(0, MAX_SUGGESTIONS),
)
const showSuggestions = computed(() => nameFocused.value && suggestions.value.length > 0)

const untouched = () => rows.value.every((r) => !r.repsTouched && !r.kgTouched)

function setCount(count: number) {
  const n = Math.min(MAX_SETS, Math.max(MIN_SETS, count))
  const first = rows.value[0] ?? { reps: '', kg: '' }
  while (rows.value.length < n) {
    rows.value.push({ reps: first.reps, kg: first.kg, repsTouched: false, kgTouched: false })
  }
  rows.value.splice(n)
}

// "Da última vez": placeholders from the last workout with this exercise (Dexie, offline).
watch(
  () => matched.value?.id,
  async (id) => {
    const found = id ? await lastSets(id, props.today) : []
    if (id !== matched.value?.id) return
    placeholders.value = found
    if (found.length > 0 && !props.draft.editing && untouched()) setCount(found.length)
  },
  { immediate: true },
)

function pick(exercise: ExerciseRecord) {
  name.value = exercise.name
  category.value = exercise.category
  nameFocused.value = false
  error.value = ''
}

function onBlur() {
  nameFocused.value = false
  emit('focus-exercise', false)
}

function placeholder(index: number): { reps: string; kg: string } {
  const list = placeholders.value
  const set = list[index] ?? list[list.length - 1]
  return set ? { reps: String(set.reps), kg: weightText(set.weightKg) } : { reps: '', kg: '' }
}

function onInput(index: number, field: 'reps' | 'kg', value: string) {
  const touched = field === 'reps' ? 'repsTouched' : 'kgTouched'
  const row = rows.value[index]
  row[field] = value
  row[touched] = true
  if (index !== 0) return
  // Copy rule: set 1 fills every set the user has not edited yet.
  for (const other of rows.value.slice(1)) {
    if (!other[touched]) other[field] = value
  }
}

function submit() {
  const trimmed = name.value.trim().replace(/\s+/g, ' ')
  if (trimmed === '') {
    error.value = 'Informe o exercício.'
    nameInput.value?.focus()
    return
  }
  const sets: CardResult['sets'] = []
  rows.value.forEach((row, index) => {
    const ph = placeholder(index)
    const reps = parseReps(row.reps !== '' ? row.reps : ph.reps)
    const weightKg = parseWeight(row.kg !== '' ? row.kg : ph.kg)
    if (reps !== null && weightKg !== null) sets.push({ reps, weightKg })
  })
  if (sets.length === 0) {
    error.value = 'Preencha reps e kg de pelo menos uma série.'
    return
  }
  error.value = ''
  emit('save', { name: trimmed, category: category.value, sets })
}

onMounted(() => {
  if (!props.draft.editing) nameInput.value?.focus()
})
</script>

<template>
  <section class="card" aria-label="Exercício atual">
    <div class="card__row">
      <div class="field field--grow">
        <label class="field__label" :for="`name-${uid}`">Exercício</label>
        <input
          :id="`name-${uid}`"
          ref="nameInput"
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
          :aria-controls="`suggestions-${uid}`"
          @focus="nameFocused = true; emit('focus-exercise', true)"
          @blur="onBlur"
        >
        <ul
          v-show="showSuggestions"
          :id="`suggestions-${uid}`"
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
        <label class="field__label" :for="`category-${uid}`">Categoria</label>
        <select :id="`category-${uid}`" v-model="category" class="field__input field__select">
          <option v-for="c in CATEGORIES" :key="c" :value="c">{{ categoryTitle(c) }}</option>
        </select>
      </div>
    </div>

    <div class="card__row card__row--center">
      <span class="card__label">Séries</span>
      <div class="stepper">
        <button
          type="button"
          class="stepper__btn"
          aria-label="Menos uma série"
          :disabled="rows.length <= MIN_SETS"
          @click="setCount(rows.length - 1)"
        >
          −
        </button>
        <span class="stepper__value" aria-live="polite">{{ rows.length }}</span>
        <button
          type="button"
          class="stepper__btn"
          aria-label="Mais uma série"
          :disabled="rows.length >= MAX_SETS"
          @click="setCount(rows.length + 1)"
        >
          +
        </button>
      </div>
    </div>

    <ol class="sets">
      <li v-for="(row, index) in rows" :key="index" class="set">
        <span class="set__number" aria-hidden="true">{{ index + 1 }}</span>
        <label class="set__field">
          <span class="visually-hidden">Reps da série {{ index + 1 }}</span>
          <input
            class="set__input"
            type="text"
            inputmode="numeric"
            maxlength="3"
            :value="row.reps"
            :placeholder="placeholder(index).reps"
            @input="onInput(index, 'reps', ($event.target as HTMLInputElement).value)"
          >
          <span class="set__suffix" aria-hidden="true">reps</span>
        </label>
        <label class="set__field">
          <span class="visually-hidden">Kg da série {{ index + 1 }}</span>
          <input
            class="set__input"
            type="text"
            inputmode="decimal"
            maxlength="7"
            :value="row.kg"
            :placeholder="placeholder(index).kg"
            @input="onInput(index, 'kg', ($event.target as HTMLInputElement).value)"
          >
          <span class="set__suffix" aria-hidden="true">kg</span>
        </label>
      </li>
    </ol>

    <p v-if="error" class="card__error" role="alert">{{ error }}</p>

    <button type="button" class="card__ok" @click="submit">OK</button>
    <div v-if="draft.editing" class="card__secondary">
      <button type="button" class="card__link" @click="$emit('cancel')">Cancelar</button>
      <button type="button" class="card__link card__link--danger" @click="$emit('remove')">
        Remover exercício
      </button>
    </div>
  </section>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.card__row {
  display: flex;
  gap: 10px;
}

.card__row--center {
  align-items: center;
  justify-content: space-between;
}

.card__label {
  font-size: 15px;
  font-weight: 600;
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
  align-items: center;
  cursor: pointer;
}

.suggestions__category {
  color: var(--muted);
  font-size: 12px;
}

.stepper {
  display: flex;
  align-items: center;
  gap: 6px;
}

.stepper__btn {
  width: 44px;
  height: 44px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text);
  font-size: 22px;
  cursor: pointer;
}

.stepper__btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.stepper__value {
  min-width: 28px;
  font-size: 18px;
  font-weight: 700;
  text-align: center;
}

.sets {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.set {
  display: flex;
  align-items: center;
  gap: 8px;
}

.set__number {
  width: 22px;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
}

.set__field {
  position: relative;
  flex: 1;
}

.set__input {
  width: 100%;
  min-height: 48px;
  padding: 0 44px 0 12px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 16px;
}

.set__input::placeholder {
  color: var(--muted);
}

.set__suffix {
  position: absolute;
  top: 50%;
  right: 12px;
  color: var(--muted);
  font-size: 13px;
  transform: translateY(-50%);
  pointer-events: none;
}

.card__error {
  margin: 0;
  color: #ff8a80;
  font-size: 14px;
}

.card__ok {
  width: 100%;
  height: 54px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
}

.card__secondary {
  display: flex;
  justify-content: space-between;
}

.card__link {
  min-height: 44px;
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

.card__link--danger {
  color: #ff8a80;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
