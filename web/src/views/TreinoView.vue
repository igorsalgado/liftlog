<script setup lang="ts">
import { liveQuery, type Subscription } from 'dexie'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ExerciseCard, { type CardDraft, type CardResult } from '@/components/treino/ExerciseCard.vue'
import SavedExerciseRow from '@/components/treino/SavedExerciseRow.vue'
import SyncChip from '@/components/treino/SyncChip.vue'
import UndoToast from '@/components/treino/UndoToast.vue'
import { localToday, todayLabel, weightText } from '@/components/treino/format'
import {
  listDay,
  removeExerciseFromDay,
  saveExercise,
  type SaveExerciseInput,
} from '@/db/repositories'
import { currentUserId, listExercises, pendingCount } from '@/db/treinoQueries'
import type { DayExercise, DayView, ExerciseRecord } from '@/db/types'
import type { Category } from '@/domain/categories'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { workoutTitle } from '@/domain/workoutTitle'

const DEFAULT_CATEGORY: Category = 'peito'
const DEFAULT_SETS = 3
const UNDO_MS = 5000

interface OpenCard {
  key: number
  draft: CardDraft
  /** Slot being written: an existing one when editing, the next free one otherwise. */
  exerciseOrder: number
  /** The slot as it was before editing, for "Desfazer". */
  previous: DayExercise | null
}

const today = localToday()
const userId = ref<string | null>(null)
const day = ref<DayView | null>(null)
const exercises = ref<ExerciseRecord[]>([])
const card = ref<OpenCard | null>(null)
const preview = ref<{ name: string; category: Category } | null>(null)
const lastCategory = ref<Category>(DEFAULT_CATEGORY)
const pending = ref(0)
const loading = ref(true)
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
const toast = ref<{ message: string; undo: () => Promise<void> } | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined
let cardKey = 0
let outboxSub: Subscription | undefined

const saved = computed(() => day.value?.exercises ?? [])
const currentWorkoutId = computed(() => (userId.value ? workoutId(userId.value, today) : null))

// Live title: the open card counts as soon as it has a name (or is an edit).
const title = computed(() => {
  const slots = saved.value.map((e) => ({ order: e.exerciseOrder, category: e.exercise.category }))
  const open = card.value
  const draft = preview.value
  if (open && draft && (open.draft.editing || draft.name.trim() !== '')) {
    const index = slots.findIndex((s) => s.order === open.exerciseOrder)
    if (index >= 0) slots[index] = { order: open.exerciseOrder, category: draft.category }
    else slots.push({ order: open.exerciseOrder, category: draft.category })
  }
  slots.sort((a, b) => a.order - b.order)
  return workoutTitle(slots.map((s) => s.category))
})

async function load() {
  if (!currentWorkoutId.value) return
  const [loadedDay, loadedExercises] = await Promise.all([
    listDay(currentWorkoutId.value),
    listExercises(),
  ])
  day.value = loadedDay
  exercises.value = loadedExercises
  const last = loadedDay?.exercises.at(-1)
  if (last) lastCategory.value = last.exercise.category
}

function nextOrder(): number {
  return saved.value.reduce((max, e) => Math.max(max, e.exerciseOrder + 1), 0)
}

function openNew() {
  preview.value = null
  card.value = {
    key: ++cardKey,
    exerciseOrder: nextOrder(),
    previous: null,
    draft: {
      name: '',
      category: lastCategory.value,
      sets: Array.from({ length: DEFAULT_SETS }, () => ({ reps: '', kg: '' })),
      editing: false,
    },
  }
}

function openEdit(item: DayExercise) {
  preview.value = null
  card.value = {
    key: ++cardKey,
    exerciseOrder: item.exerciseOrder,
    previous: item,
    draft: {
      name: item.exercise.name,
      category: item.exercise.category,
      sets: item.sets.map((s) => ({ reps: String(s.reps), kg: weightText(s.weightKg) })),
      editing: true,
    },
  }
}

function closeCard() {
  card.value = null
  preview.value = null
}

function snapshot(item: DayExercise): SaveExerciseInput {
  const { id, name, nameNorm, category } = item.exercise
  return {
    exercise: { id, name, nameNorm, category },
    workout: { id: item.sets[0].workoutId, date: today },
    exerciseOrder: item.exerciseOrder,
    sets: item.sets.map(({ id: setId, setNumber, reps, weightKg }) => ({
      id: setId,
      setNumber,
      reps,
      weightKg,
    })),
  }
}

function showToast(message: string, undo: () => Promise<void>) {
  clearTimeout(toastTimer)
  toast.value = { message, undo }
  toastTimer = setTimeout(() => (toast.value = null), UNDO_MS)
}

async function undo() {
  const current = toast.value
  clearTimeout(toastTimer)
  toast.value = null
  if (!current) return
  await current.undo()
  await load()
}

async function onSave(result: CardResult) {
  const open = card.value
  if (!open || !userId.value || !currentWorkoutId.value) return
  const wid = currentWorkoutId.value
  const previousIds = open.previous?.sets.map((s) => s.id) ?? []
  await saveExercise({
    exercise: {
      id: exerciseId(userId.value, result.name),
      name: result.name,
      nameNorm: normalize(result.name),
      category: result.category,
    },
    workout: { id: wid, date: today },
    exerciseOrder: open.exerciseOrder,
    sets: result.sets.map((s, index) => ({
      id: previousIds[index] ?? newSetId(),
      setNumber: index + 1,
      reps: s.reps,
      weightKg: s.weightKg,
    })),
  })
  lastCategory.value = result.category
  const { previous, exerciseOrder } = open
  closeCard()
  await load()
  if (previous) {
    const restore = snapshot(previous)
    showToast('Exercício atualizado', () => saveExercise(restore))
  } else {
    showToast('Exercício salvo', () => removeExerciseFromDay(wid, exerciseOrder))
  }
}

async function onRemove() {
  const open = card.value
  if (!open?.previous || !currentWorkoutId.value) return
  const restore = snapshot(open.previous)
  await removeExerciseFromDay(currentWorkoutId.value, open.exerciseOrder)
  closeCard()
  await load()
  showToast('Exercício removido', () => saveExercise(restore))
}

// Keep the screen on while a card is open (when the browser supports it).
let wakeLock: WakeLockSentinel | null = null
async function syncWakeLock(wanted: boolean) {
  try {
    if (wanted && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen')
      wakeLock.addEventListener('release', () => (wakeLock = null))
    } else if (!wanted && wakeLock) {
      await wakeLock.release()
      wakeLock = null
    }
  } catch {
    wakeLock = null
  }
}
watch(
  () => card.value !== null,
  (open) => void syncWakeLock(open),
)
const onVisibility = () => void syncWakeLock(card.value !== null)

const setOnline = () => (online.value = true)
const setOffline = () => (online.value = false)

onMounted(async () => {
  window.addEventListener('online', setOnline)
  window.addEventListener('offline', setOffline)
  document.addEventListener('visibilitychange', onVisibility)
  try {
    userId.value = await currentUserId()
    await load()
    outboxSub = liveQuery(pendingCount).subscribe({
      next: (count) => (pending.value = count),
      error: () => undefined,
    })
  } catch {
    // IndexedDB unavailable (private mode, tests without it): the empty card still works.
  }
  loading.value = false
  if (saved.value.length === 0) openNew()
})

onBeforeUnmount(() => {
  window.removeEventListener('online', setOnline)
  window.removeEventListener('offline', setOffline)
  document.removeEventListener('visibilitychange', onVisibility)
  outboxSub?.unsubscribe()
  clearTimeout(toastTimer)
  void syncWakeLock(false)
})
</script>

<template>
  <main class="treino">
    <header class="treino__header">
      <div class="treino__heading">
        <p class="treino__date">{{ todayLabel(today) }}</p>
        <h1 class="treino__title">{{ title }}</h1>
      </div>
      <SyncChip :pending="pending" :online="online" />
    </header>

    <ul v-if="saved.length > 0" class="treino__saved" aria-label="Exercícios salvos">
      <template v-for="item in saved" :key="item.exerciseOrder">
        <li v-if="card?.previous?.exerciseOrder === item.exerciseOrder" class="treino__editing">
          <ExerciseCard
            :key="card.key"
            :draft="card.draft"
            :exercises="exercises"
            :today="today"
            @change="preview = $event"
            @save="onSave"
            @remove="onRemove"
            @cancel="closeCard"
          />
        </li>
        <SavedExerciseRow v-else :item="item" @edit="openEdit(item)" />
      </template>
    </ul>

    <ExerciseCard
      v-if="card && !card.previous"
      :key="card.key"
      :draft="card.draft"
      :exercises="exercises"
      :today="today"
      @change="preview = $event"
      @save="onSave"
    />
    <button v-else-if="!card && !loading" type="button" class="treino__add" @click="openNew">+ Exercício</button>

    <UndoToast v-if="toast" :message="toast.message" @undo="undo" />
  </main>
</template>

<style scoped>
.treino {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 16px 96px;
}

.treino__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-top: 20px;
}

.treino__heading {
  min-width: 0;
}

.treino__date {
  margin: 0 0 4px;
  color: var(--muted);
  font-size: 13px;
}

.treino__title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.treino__saved {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.treino__editing {
  list-style: none;
}

.treino__add {
  width: 100%;
  min-height: 54px;
  border: 1.5px dashed var(--border-input);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}
</style>
