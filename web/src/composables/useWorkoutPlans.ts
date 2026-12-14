import { liveQuery } from 'dexie'
import {
  computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, watch, type Ref,
} from 'vue'
import { ApiError } from '@/api/client'
import { decideWorkoutPlan, listWorkoutPlans, readWorkoutCompletion, type PlanContent, type WorkoutPlan } from '@/api/workoutPlans'
import { db } from '@/db/dexie'
import type { DayView } from '@/db/types'
import {
  cacheWorkoutPlan, matchingExercises, previewWorkoutPlan, saveCompletion,
  type CachedWorkoutPlan, type LocalCompletion,
} from '@/db/workoutPlans'
import { workoutId } from '@/domain/ids'
import { normalize } from '@/domain/normalize'
import { useSyncStore } from '@/stores/sync'

export function useWorkoutPlans(
  userId: Ref<string | null>, today: Ref<string>, online: Ref<boolean>, day: Ref<DayView | null>,
) {
  const pinia = getCurrentInstance()?.appContext.config.globalProperties.$pinia
  const sync = pinia && useSyncStore(pinia)
  const plans = ref<CachedWorkoutPlan[]>([])
  const completion = ref<LocalCompletion>()
  const remoteCompleted = ref(false)
  const busy = ref(false)
  let refreshController: AbortController | undefined

  const drafts = computed(() => plans.value.filter((plan) => plan.status === 'draft')
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)))
  const todayPlan = computed(() => plans.value.find((plan) =>
    (plan.status === 'planned' || plan.status === 'completed') && plan.planned_date === today.value))
  const upcoming = computed(() => plans.value.filter((plan) =>
    plan.status === 'planned' && plan.planned_date && plan.planned_date !== today.value)
    .sort((a, b) => (a.planned_date ?? '').localeCompare(b.planned_date ?? '')))
  const matching = computed(() => matchingExercises(day.value, todayPlan.value))
  const targetByName = computed(() => new Map(todayPlan.value?.payload.exercises.map((item) =>
    [normalize(item.name), item.target])))
  const currentId = computed(() => userId.value ? workoutId(userId.value, today.value) : null)

  const pending = computed(() => completion.value?.state === 'pending'
    && (!completion.value.plan || completion.value.plan.id === todayPlan.value?.id))
  const finished = computed(() => remoteCompleted.value || completion.value?.state === 'completed'
    || todayPlan.value?.status === 'completed')

  watch([userId, currentId], ([owner, id], _, onCleanup) => {
    completion.value = undefined
    remoteCompleted.value = false
    if (!owner || !id) return
    const sub = liveQuery(async () => Promise.all([
      db.workoutPlans.toArray(), db.workoutCompletions.get(id),
    ])).subscribe({
      next: ([rows, record]) => { plans.value = rows; completion.value = record },
      error: () => undefined,
    })
    onCleanup(() => sub.unsubscribe())
  })

  async function refresh() {
    refreshController?.abort()
    const owner = userId.value
    if (!owner || !online.value || !sync) return
    const controller = new AbortController()
    refreshController = controller
    const database = db
    const date = today.value
    try {
      const rows = await listWorkoutPlans(owner, controller.signal)
      for (const row of rows) {
        if (controller.signal.aborted) return
        await cacheWorkoutPlan(database, owner, date, row)
      }
      return controller.signal.aborted ? undefined : true
    } catch {
      // Cached plans remain available if the server is unreachable.
      if (!controller.signal.aborted) return false
    }
  }

  const activeWorkout = computed(() => day.value?.workout.id === currentId.value ? currentId.value : null)
  watch([activeWorkout, online, () => sync?.lastSyncAt], async ([id, connected], _, onCleanup) => {
    const owner = userId.value
    if (!id || !owner || !connected || !sync || finished.value) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    try {
      const result = await readWorkoutCompletion(owner, id, controller.signal)
      if (!controller.signal.aborted) remoteCompleted.value = Boolean(result.completed_at)
    } catch {
      // A local workout may still be waiting for its first sync.
    }
  }, { immediate: true })

  // Once an accepted plan fits, import it on this device even if it is now offline.
  watch([todayPlan, userId], ([plan, owner], _, onCleanup) => {
    if (!owner || !plan?.slotsNeeded || !plan.planned_date) return
    const database = db
    const sub = liveQuery(() => previewWorkoutPlan(database, owner, plan.planned_date!, plan.payload.exercises))
      .subscribe({
        next: ({ slotsNeeded }) => {
          if (slotsNeeded !== plan.slotsNeeded) void cacheWorkoutPlan(database, owner, today.value, plan).catch(() => undefined)
        },
        error: () => undefined,
      })
    onCleanup(() => sub.unsubscribe())
  })

  watch(() => completion.value?.state, (state) => { if (state === 'error') void refresh() })
  watch([userId, today, online], () => { void refresh() }, { immediate: true })
  const visible = () => { if (document.visibilityState === 'visible') void refresh() }
  onMounted(() => document.addEventListener('visibilitychange', visible))
  onBeforeUnmount(() => {
    refreshController?.abort()
    document.removeEventListener('visibilitychange', visible)
  })

  async function decide(plan: WorkoutPlan, decision: 'accept' | 'discard', review?: { planned_date: string; payload: PlanContent }) {
    const owner = userId.value
    if (!owner || busy.value) return
    busy.value = true
    const database = db
    try {
      const result = await decideWorkoutPlan(owner, plan.id, decision, { revision: plan.revision, ...review })
      await cacheWorkoutPlan(database, owner, today.value, result)
    } catch (error) {
      void refresh()
      throw error
    } finally {
      busy.value = false
    }
  }

  async function conclude() {
    const id = currentId.value
    if (!id || pending.value || finished.value) return
    const set_ids = matching.value.flatMap(({ sets }) => sets.map((set) => set.id))
    if (set_ids.length === 0) return
    await saveCompletion(db, { workout_id: id, set_ids }, todayPlan.value)
    void sync?.syncNow()
  }

  return {
    drafts, todayPlan, upcoming, matching, targetByName, completion, pending, finished,
    busy, decide, conclude, refresh,
  }
}

export function workoutPlanError(error: unknown) {
  return error instanceof ApiError ? error.detail : 'Não foi possível salvar a alteração. Tente novamente.'
}
