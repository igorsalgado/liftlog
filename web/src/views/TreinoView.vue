<script setup lang="ts">
import { Dialog as VanDialog } from 'vant'
import 'vant/es/dialog/style'
import { liveQuery, type Subscription } from 'dexie'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ExerciseCard, { type CardDraft, type CardResult } from '@/components/treino/ExerciseCard.vue'
import ExerciseItem from '@/components/treino/ExerciseItem.vue'
import PlannerBar from '@/components/treino/PlannerBar.vue'
import RepeatWorkout from '@/components/treino/RepeatWorkout.vue'
import SyncChip from '@/components/treino/SyncChip.vue'
import WorkoutPlanPanel from '@/components/treino/WorkoutPlanPanel.vue'
import { buildEntries, planErrorMessage, type DayEntry } from '@/components/treino/planEntries'
import { useFlash } from '@/composables/useFlash'
import { useInitialPull } from '@/composables/useInitialPull'
import { useWorkoutPlans } from '@/composables/useWorkoutPlans'
import { localToday, todayLabel, weightText } from '@/components/treino/format'
import { db } from '@/db/dexie'
import { SetsChangedError } from '@/db/editSets'
import {
  listDay,
  removeExerciseFromDay,
  saveExercise,
  type SaveExerciseInput,
} from '@/db/repositories'
import {
  listPlan,
  MAX_DAY_EXERCISES,
  movePlanned,
  nextOrder,
  PlanError,
  planExercise,
  purgeStalePlan,
  registerSet,
  removePlanned,
  restorePlanned,
  undoRegisterSet,
} from '@/db/plan'
import { categoryProgressFor } from '@/db/performanceQueries'
import { listRepeatSources, repeatPreview, repeatWorkout, undoRepeat, type RepeatSource } from '@/db/repeatWorkout'
import { saveExerciseWithRecords, type NewRecordInfo } from '@/db/saveWithRecords'
import { currentUserId, listExercises, pendingCount } from '@/db/treinoQueries'
import type { DayExercise, DayView, ExerciseRecord, PlanRecord } from '@/db/types'
import { categoryTitle, type Category } from '@/domain/categories'
import { exerciseId, newSetId, workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { formatProgress } from '@/domain/performance'
import { formatWeight } from '@/domain/weight'
import { workoutTitle } from '@/domain/workoutTitle'

const DEFAULT_CATEGORY: Category = 'peito'
const DEFAULT_SETS = 3

interface OpenCard {
  key: number
  draft: CardDraft
  /** Slot being written: an existing one when editing, the next free one otherwise. */
  exerciseOrder: number
  /** The slot as it was before editing, for "Desfazer". */
  previous: DayExercise | null
}

const today = ref(localToday())
const userId = ref<string | null>(null)
const day = ref<DayView | null>(null)
const planned = ref<PlanRecord[]>([])
const plannerOpen = ref(false)
const repeatSource = ref<RepeatSource | null>(null)
const hasOtherWorkouts = ref(false)
const repeating = ref(false)
const organizing = ref(false)
const announcement = ref('')
const doneButton = ref<HTMLButtonElement | null>(null)
const expandedKey = ref<string | null>(null)
const autofocusKey = ref<string | null>(null)
const exercises = ref<ExerciseRecord[]>([])
const card = ref<OpenCard | null>(null)
const preview = ref<{ name: string; category: Category } | null>(null)
const lastCategory = ref<Category>(DEFAULT_CATEGORY)
const pending = ref(0)
const loading = ref(true)
const inboxBelow = ref<HTMLElement | null>(null)
const online = ref(globalThis.navigator?.onLine ?? true)
const flash = useFlash()
const initialPull = useInitialPull()
const {
  drafts, todayPlan, upcoming, matching, targetByName, completion, pending: completing,
  finished, busy: decidingPlan, decide, conclude,
} = useWorkoutPlans(userId, today, online, day)
let cardKey = 0
let mounted = false
let savingCard = false

const entries = computed(() => {
  const current = day.value?.exercises ?? []
  const editing = card.value?.previous
  // Keep the open form keyed to its original slot while background sync updates the day.
  const done = editing ? [...current.filter((item) => item.exerciseOrder !== editing.exerciseOrder), editing] : current
  const visiblePlan = completing.value && todayPlan.value
    ? planned.value.filter(({ aiPlanId }) => aiPlanId !== todayPlan.value?.id)
    : planned.value
  return buildEntries(done, visiblePlan)
})
const taken = computed(() => new Set(entries.value.map((e) => e.key)))
const currentWorkoutId = computed(() => (userId.value ? workoutId(userId.value, today.value) : null))

// Live title: planned items count as a preview (D3); the open card counts as soon as it has a
// name (or is an edit).
const title = computed(() => {
  const slots = entries.value.map((e) => ({ order: e.exerciseOrder, category: e.category }))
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

const readToday = (id: string) => Promise.all([listDay(id), listPlan(today.value)])

function applyToday([loadedDay, loadedPlan]: Awaited<ReturnType<typeof readToday>>) {
  day.value = loadedDay
  planned.value = loadedPlan
  const last = entries.value.at(-1)
  if (last) lastCategory.value = last.category
}

async function load() {
  if (currentWorkoutId.value) applyToday(await readToday(currentWorkoutId.value))
}

watch(currentWorkoutId, (id, _, onCleanup) => {
  if (!id) return
  const sub = liveQuery(() => readToday(id)).subscribe({
    next: (result) => {
      applyToday(result)
      finishLoading()
    },
    error: finishLoading,
  })
  onCleanup(() => sub.unsubscribe())
})

watch(() => Boolean(card.value || plannerOpen.value), (usingCatalog, _, onCleanup) => {
  if (!usingCatalog) return
  const sub = liveQuery(listExercises).subscribe({
    next: (result) => (exercises.value = result),
    error: () => undefined,
  })
  onCleanup(() => sub.unsubscribe())
})

const needRepeat = computed(() => !loading.value && (entries.value.length === 0 || plannerOpen.value))
watch([needRepeat, today], ([needed], _, onCleanup) => {
  if (!needed) return
  const preview = liveQuery(() => repeatPreview(today.value)).subscribe({
    next: ({ source, mayHaveOthers }) => {
      repeatSource.value = source
      hasOtherWorkouts.value = mayHaveOthers
    },
    error: () => {
      repeatSource.value = null
      hasOtherWorkouts.value = false
    },
  })
  onCleanup(() => preview.unsubscribe())
})

const loadRepeatOptions = () => listRepeatSources(today.value)

const pluralEx = (n: number) => `${n} ${n === 1 ? 'exercício' : 'exercícios'}`

async function onRepeat(source: RepeatSource) {
  if (!userId.value || repeating.value) return
  repeating.value = true
  try {
    const wasEmpty = entries.value.length === 0
    const result = await repeatWorkout({
      userId: userId.value,
      date: today.value,
      sourceWorkoutId: source.workoutId,
    })
    const count = result.added.length
    if (count === 0) {
      flash.info('Todos os exercícios desse treino já estão no treino de hoje.')
      return
    }
    await load()
    if (wasEmpty) {
      closeCard()
      plannerOpen.value = false
      const first = entries.value.find((e) => e.kind === 'planned') ?? entries.value[0]
      if (first) {
        expandedKey.value = first.key
        autofocusKey.value = first.key
      }
    }
    let message = `${pluralEx(count)} ${count === 1 ? 'adicionado' : 'adicionados'} ao plano.`
    if (result.skippedLimit > 0) {
      message = `Entraram ${pluralEx(count)}. Limite de ${MAX_DAY_EXERCISES} no treino de hoje; ${result.skippedLimit} ficaram de fora.`
    } else if (result.skippedDuplicate > 0) {
      message = `${pluralEx(count)} ${count === 1 ? 'adicionado' : 'adicionados'}. ${result.skippedDuplicate} já ${result.skippedDuplicate === 1 ? 'estava' : 'estavam'} no treino.`
    }
    flash.success(message, {
      action: {
        label: 'Desfazer',
        run: async () => {
          const kept = userId.value ? await undoRepeat(result.added, userId.value) : 0
          await load()
          if (kept > 0) flash.info(`${pluralEx(kept)} já tinham séries e ficaram.`)
          if (entries.value.length === 0) openNew()
        },
      },
    })
  } catch {
    flash.error('Não foi possível trazer o treino. Tente de novo.')
  } finally {
    repeating.value = false
  }
}

function openNew() {
  organizing.value = false
  plannerOpen.value = false
  expandedKey.value = null
  preview.value = null
  const order = (entries.value.at(-1)?.exerciseOrder ?? -1) + 1
  card.value = {
    key: ++cardKey,
    exerciseOrder: order,
    previous: null,
    draft: {
      name: '',
      category: lastCategory.value,
      sets: Array.from({ length: DEFAULT_SETS }, () => ({ reps: '', kg: '' })),
      editing: false,
    },
  }
}

function openPlanner() {
  organizing.value = false
  closeCard()
  plannerOpen.value = true
}

function closePlanner() {
  plannerOpen.value = false
  if (entries.value.length === 0) {
    openNew()
    return
  }
  // US-1: the first planned item opens, ready for its first set.
  const first = entries.value.find((e) => e.kind === 'planned') ?? entries.value[0]
  expandedKey.value = first.key
  autofocusKey.value = first.key
}

// Organize mode (B-32): only planned-empty items move or go away.
const plannedEntries = computed(() => entries.value.filter((e) => e.kind === 'planned'))

function plannedIndex(entry: DayEntry): number {
  return plannedEntries.value.findIndex((e) => e.key === entry.key)
}

function startOrganizing() {
  closeCard()
  plannerOpen.value = false
  expandedKey.value = null
  announcement.value = ''
  organizing.value = true
}

watch(
  () => plannedEntries.value.length,
  (count) => {
    if (count === 0) organizing.value = false
  },
)

async function onMove(entry: DayEntry, direction: 'up' | 'down') {
  await movePlanned({ date: today.value, nameNorm: entry.key, direction })
  await load()
  const position = entries.value.findIndex((e) => e.key === entry.key) + 1
  announcement.value = `${entry.name} movido para a posição ${position} de ${entries.value.length}.`
  // The node moved in the list: give the focus back to the button that was used.
  await nextTick()
  const same = document.getElementById(`move-${direction}-${entry.key}`)
  const other = document.getElementById(`move-${direction === 'up' ? 'down' : 'up'}-${entry.key}`)
  ;((same as HTMLButtonElement | null)?.disabled ? other : same)?.focus()
}

async function onRemovePlanned(entry: DayEntry) {
  const record = await removePlanned({ date: today.value, nameNorm: entry.key })
  await load()
  if (!record) return
  announcement.value = `${entry.name} removido do plano.`
  flash.success(`${entry.name} removido do plano.`, {
    action: {
      label: 'Desfazer',
      run: async () => {
        const restored = userId.value ? await restorePlanned(record, userId.value) : false
        await load()
        if (!restored) flash.error(`${entry.name} já tem séries e não voltou ao plano.`)
      },
    },
  })
  if (entries.value.length === 0) {
    organizing.value = false
    openNew()
    return
  }
  await nextTick()
  doneButton.value?.focus()
}

function toggle(key: string) {
  autofocusKey.value = null
  expandedKey.value = expandedKey.value === key ? null : key
}

/** "Novo RP!" flash; the category progress is read after the commit (null: no percentage). */
function flashRecord(record: NewRecordInfo, options: Parameters<typeof flash.record>[1]) {
  const title = categoryTitle(record.category)
  const id = flash.record(`Novo RP! · ${title}`, {
    ...options,
    detail: `${record.exerciseName} ${formatWeight(record.newKg)} kg (antes ${formatWeight(record.previousKg)} kg)`,
  })
  void categoryProgressFor(record.category, { days: 90 }).then((progress) => {
    if (progress !== null) flash.updateMessage(id, `Novo RP! · ${title} ${formatProgress(progress)} no período (90 dias)`)
  }).catch(() => undefined)
}

async function onRegister(entry: DayEntry, reps: number, weightKg: number): Promise<boolean> {
  if (!userId.value) return false
  try {
    const result = await registerSet({
      userId: userId.value,
      date: today.value,
      item: { exerciseOrder: entry.exerciseOrder, name: entry.name, category: entry.category },
      reps,
      weightKg,
    })
    await load()
    const undo = {
      action: {
        label: 'Desfazer',
        run: async () => {
          await undoRegisterSet({ setId: result.setId, restorePlan: result.restorePlan })
          await load()
        },
      },
    }
    if (result.record) flashRecord(result.record, undo)
    else flash.success(`Série ${result.setNumber} registrada.`, undo)
    return true
  } catch (error) {
    if (error instanceof PlanError) {
      flash.error(planErrorMessage(error, entry.name))
      return false
    }
    throw error
  }
}

async function addPlanned(input: { name: string; category: Category }): Promise<boolean> {
  if (!userId.value) return false
  try {
    await planExercise({ userId: userId.value, date: today.value, ...input })
  } catch (error) {
    if (error instanceof PlanError) {
      const existing = entries.value.find((e) => e.key === normalize(input.name))
      flash.error(planErrorMessage(error, existing?.name ?? input.name.trim()))
      return false
    }
    throw error
  }
  lastCategory.value = input.category
  await load()
  return true
}

function openEdit(item: DayExercise) {
  organizing.value = false
  preview.value = null
  expandedKey.value = null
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
    workout: { id: item.sets[0].workoutId, date: today.value },
    exerciseOrder: item.exerciseOrder,
    sets: item.sets.map(({ id: setId, setNumber, reps, weightKg }) => ({
      id: setId,
      setNumber,
      reps,
      weightKg,
    })),
  }
}

function showUndo(message: string, undo: () => Promise<void>) {
  flash.success(message, {
    action: {
      label: 'Desfazer',
      run: async () => {
        await undo()
        await load()
      },
    },
  })
}

async function onSave(result: CardResult) {
  const open = card.value
  if (!open || !userId.value || !currentWorkoutId.value || savingCard) return
  const wid = currentWorkoutId.value
  const exercise = {
    id: exerciseId(userId.value, result.name),
    name: result.name,
    nameNorm: normalize(result.name),
    category: result.category,
  }
  const previousIds = open.previous?.sets.map((s) => s.id) ?? []
  let exerciseOrder = open.exerciseOrder
  let record: NewRecordInfo | null
  savingCard = true
  try {
    record = await db.transaction('rw', [db.exercises, db.workouts, db.sets, db.outbox, db.plan], async () => {
      // A pull may have created a slot after the new form opened.
      if (!open.previous) exerciseOrder = await nextOrder(wid, today.value)
      const savedRecord = await saveExerciseWithRecords({
        exercise,
        workout: { id: wid, date: today.value },
        exerciseOrder,
        expected: open.previous?.sets,
        sets: result.sets.map((s, index) => ({
          id: previousIds[index] ?? newSetId(),
          setNumber: index + 1,
          reps: s.reps,
          weightKg: s.weightKg,
        })),
      })
      await removePlanned({ date: today.value, nameNorm: exercise.nameNorm })
      return savedRecord
    })
  } catch (error) {
    flash.error(error instanceof SetsChangedError
      ? 'As séries mudaram durante a edição. Feche o editor e abra novamente para revisar os dados.'
      : 'Não foi possível salvar o exercício. Tente de novo.')
    return
  } finally {
    savingCard = false
  }
  lastCategory.value = result.category
  const { previous } = open
  closeCard()
  await load()
  if (record) {
    const undo = previous
      ? (() => {
          const restore = snapshot(previous)
          return () => saveExercise(restore)
        })()
      : () => removeExerciseFromDay(wid, exerciseOrder)
    flashRecord(record, {
      action: {
        label: 'Desfazer',
        run: async () => {
          await undo()
          await load()
        },
      },
    })
  } else if (previous) {
    const restore = snapshot(previous)
    showUndo('Exercício atualizado', () => saveExercise(restore))
  } else {
    showUndo('Exercício salvo', () => removeExerciseFromDay(wid, exerciseOrder))
  }
}

async function onRemove() {
  const open = card.value
  if (!open?.previous || !currentWorkoutId.value) return
  const restore = snapshot(open.previous)
  try {
    await removeExerciseFromDay(currentWorkoutId.value, open.exerciseOrder, undefined, open.previous.sets)
  } catch (error) {
    flash.error(error instanceof SetsChangedError
      ? 'As séries mudaram durante a edição. Feche o editor e abra novamente para revisar os dados.'
      : 'Não foi possível apagar o exercício. Tente de novo.')
    return
  }
  closeCard()
  await load()
  showUndo('Exercício removido', () => saveExercise(restore))
}

// Keep the screen on while a card is open or an item is expanded (when the browser supports it).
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
const keepAwake = computed(() => card.value !== null || expandedKey.value !== null)
watch(keepAwake, (wanted) => void syncWakeLock(wanted))
const onVisibility = () => void syncWakeLock(keepAwake.value)

function resetDayIfNeeded() {
  const now = localToday()
  if (now === today.value) return
  closeCard()
  plannerOpen.value = false
  organizing.value = false
  expandedKey.value = null
  day.value = null
  planned.value = []
  loading.value = true
  today.value = now
}
const checkDay = () => {
  if (document.visibilityState === 'visible') resetDayIfNeeded()
}
const setOnline = () => {
  resetDayIfNeeded()
  online.value = true
}
const setOffline = () => (online.value = false)

function finishLoading() {
  if (!mounted || !loading.value) return
  loading.value = false
  if (entries.value.length === 0) openNew()
  // D5: nothing starts expanded, except a day with exactly one item.
  else if (entries.value.length === 1) expandedKey.value = entries.value[0].key
  void purgeStalePlan(today.value).catch(() => undefined)
}

onMounted(async () => {
  mounted = true
  window.addEventListener('online', setOnline)
  window.addEventListener('offline', setOffline)
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('visibilitychange', checkDay)
  try {
    userId.value = await currentUserId()
  } catch {
    finishLoading()
  }
})

let outboxSub: Subscription | undefined
onMounted(() => {
  outboxSub = liveQuery(pendingCount).subscribe({
    next: (count) => (pending.value = count),
    error: () => undefined,
  })
})

onBeforeUnmount(() => {
  mounted = false
  window.removeEventListener('online', setOnline)
  window.removeEventListener('offline', setOffline)
  document.removeEventListener('visibilitychange', onVisibility)
  document.removeEventListener('visibilitychange', checkDay)
  outboxSub?.unsubscribe()
  void syncWakeLock(false)
})

function planApplied(date: string) {
  if (date === today.value) {
    if (!card.value?.previous && !preview.value?.name.trim()) closeCard()
    plannerOpen.value = false
    organizing.value = false
    flash.success('Sugestão adicionada ao treino de hoje.')
  } else {
    flash.success('Sugestão salva em Próximos treinos.')
  }
}

const confirmingCompletion = ref(false)
const savingCompletion = ref(false)
watch(today, () => { confirmingCompletion.value = false })

function requestCompletion() {
  if (!matching.value.length || savingCompletion.value) return
  if (todayPlan.value) confirmingCompletion.value = true
  else void finishWorkout()
}

async function finishWorkout() {
  if (savingCompletion.value) return
  savingCompletion.value = true
  try {
    await conclude()
  } catch {
    flash.error('Não foi possível concluir o treino. Tente novamente.')
  } finally {
    savingCompletion.value = false
  }
}
</script>

<template>
  <main class="treino">
    <header class="treino__header">
      <div class="treino__heading">
        <p class="treino__date">{{ todayLabel(today) }}</p>
        <h1 class="treino__title">{{ todayPlan?.payload.name ?? title }}</h1>
        <p v-if="todayPlan" class="treino__source">
          Sugerido pela IA<span v-if="!finished && !completing"> · {{ matching.length ? 'Em andamento' : 'Planejado' }}</span>
        </p>
      </div>
      <SyncChip :pending="pending" :online="online" :initial-pull="initialPull" />
    </header>

    <ul v-if="loading" class="treino__skeleton" aria-busy="true" aria-label="Carregando treino">
      <li v-for="n in 2" :key="n" class="treino__skeleton-row" />
    </ul>

    <template v-else>
      <WorkoutPlanPanel
        v-if="userId"
        :user-id="userId"
        :today="today"
        :online="online"
        :active="entries.length > 0"
        :inbox-below="inboxBelow"
        :finished="finished"
        :drafts="drafts"
        :upcoming="upcoming"
        :today-plan="todayPlan"
        :started="matching.length > 0"
        :pending="completing"
        :busy="decidingPlan"
        :decide="decide"
        @applied="planApplied"
      />
      <PlannerBar
        v-if="plannerOpen"
        v-model:category="lastCategory"
        :exercises="exercises"
        :taken="taken"
        :submit="addPlanned"
        @done="closePlanner"
      />
      <RepeatWorkout
        v-if="plannerOpen"
        variant="planner"
        :sources="repeatSource ? [repeatSource] : []"
        :busy="repeating"
        :load-options="loadRepeatOptions"
        :has-others="hasOtherWorkouts"
        @pick="onRepeat"
      />

      <div v-if="plannedEntries.length > 0 && !card && !plannerOpen" class="treino__listbar">
        <button
          ref="doneButton"
          type="button"
          class="treino__organize"
          @click="organizing ? (organizing = false) : startOrganizing()"
        >
          {{ organizing ? 'Concluir' : 'Organizar' }}
        </button>
      </div>
      <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>

      <ul v-if="entries.length > 0" class="treino__list" aria-label="Exercícios de hoje">
        <template v-for="entry in entries" :key="entry.key">
          <li
            v-if="entry.kind === 'done' && card?.previous?.exerciseOrder === entry.exerciseOrder"
            class="treino__editing"
          >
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
          <ExerciseItem
            v-else
            :entry="entry"
            :target="targetByName.get(entry.key)"
            :expanded="expandedKey === entry.key"
            :disabled="card?.previous != null"
            :autofocus="autofocusKey === entry.key"
            :organizing="organizing"
            :can-move-up="plannedIndex(entry) > 0"
            :can-move-down="plannedIndex(entry) < plannedEntries.length - 1"
            :user-id="userId ?? ''"
            :today="today"
            :register="(reps, weightKg) => onRegister(entry, reps, weightKg)"
            @toggle="toggle(entry.key)"
            @move="onMove(entry, $event)"
            @remove="onRemovePlanned(entry)"
            @edit="entry.kind === 'done' && openEdit(entry.item)"
          />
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

      <div v-if="entries.length === 0 && !plannerOpen" class="treino__empty">
        <RepeatWorkout
          variant="empty"
          :sources="repeatSource ? [repeatSource] : []"
          :busy="repeating"
          :load-options="loadRepeatOptions"
          :has-others="hasOtherWorkouts"
          @pick="onRepeat"
        />
        <p class="treino__hint">Prefere montar a lista antes de começar?</p>
        <button type="button" class="treino__secondary" @click="openPlanner">Planejar treino</button>
      </div>
      <div v-else-if="!card && !plannerOpen && !organizing" class="treino__footer">
        <button type="button" class="treino__secondary" @click="openNew">+ Exercício</button>
        <button type="button" class="treino__secondary" @click="openPlanner">Planejar mais</button>
      </div>

      <div v-if="!plannerOpen && !organizing && !card?.previous" class="treino__completion">
        <p v-if="finished" class="treino__completed" role="status">Treino concluído</p>
        <p v-else-if="completing" class="treino__completed" role="status">
          Concluído neste aparelho · Sincronização pendente
        </p>
        <template v-else>
          <button
            type="button" class="treino__finish"
            :disabled="!matching.length || savingCompletion"
            @click="requestCompletion"
          >
            Concluir treino
          </button>
          <p v-if="completion?.state === 'error'" class="treino__hint" role="alert">{{ completion.error }}</p>
          <p v-else-if="!matching.length" class="treino__hint">
            {{ todayPlan ? 'Registre uma série de um exercício da sugestão.' : 'Registre uma série para concluir o treino.' }}
          </p>
        </template>
      </div>
      <div ref="inboxBelow" class="treino__inbox" />
      <VanDialog
        v-if="todayPlan"
        v-model:show="confirmingCompletion"
        aria-label="Concluir treino?"
        aria-modal="true"
        :message="`Você registrou séries em ${matching.length} de ${todayPlan.payload.exercises.length} exercício(s) da sugestão.`"
        show-cancel-button
        confirm-button-text="Concluir treino"
        cancel-button-text="Continuar treino"
        @confirm="finishWorkout"
      >
        <template #title>Concluir treino?</template>
      </VanDialog>
    </template>
  </main>
</template>

<style scoped>
.treino {
  display: flex;
  flex-direction: column;
  gap: 12px;
  /* #app already reserves tab bar + lift + safe area; this is breathing room below the list. */
  padding: 0 16px 24px;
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

.treino__source {
  margin: 5px 0 0;
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
}

.treino__title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.treino__listbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: -4px;
}

.treino__organize {
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.treino__list {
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

.treino__skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.treino__skeleton-row {
  height: 68px;
  border-radius: var(--radius-md);
  background: var(--surface);
  animation: treino-pulse 1.2s ease-in-out infinite;
}

@keyframes treino-pulse {
  50% {
    opacity: 0.5;
  }
}

.treino__empty {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.treino__hint {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
  text-align: center;
}

.treino__footer {
  display: flex;
  gap: 10px;
}

.treino__secondary {
  flex: 1;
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

.treino__inbox:empty { display: none; }

.treino__completion {
  display: grid;
  gap: 8px;
}

.treino__finish {
  width: 100%;
  min-height: 54px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--bg);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.treino__finish:disabled {
  opacity: .45;
  cursor: default;
}

.treino__completed {
  margin: 0;
  padding: 12px;
  text-align: center;
  color: var(--accent);
  font-weight: 600;
}
</style>
