<script setup lang="ts">
import { liveQuery, type Subscription } from 'dexie'
import { computed, ref, shallowRef, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import DayCard from '@/components/historico/DayCard.vue'
import PeriodChips from '@/components/historico/PeriodChips.vue'
import { localToday, periodFrom, type HistoryPeriod } from '@/components/historico/format'
import { useInitialPull } from '@/composables/useInitialPull'
import { history, historyPage } from '@/db/repositories'
import type { DayView, LocalDate } from '@/db/types'
import { addDays } from '@/domain/dates'

const period = ref<HistoryPeriod>('7')
const pages = shallowRef<Awaited<ReturnType<typeof historyPage>>[]>([])
const loadingPage = ref<number | null>(null)
const loading = computed(() => loadingPage.value !== null)
const failed = ref(false)
const initialPull = useInitialPull()
const hasMore = computed(() => Boolean(pages.value.at(-1)?.next))
const editingDays = ref(new Map<string, DayView>())
const subscriptions: Subscription[] = []
const displayedDays = computed(() => {
  const byId = new Map(pages.value.flatMap((page) => page.days.map((day) => [day.workout.id, day] as const)))
  for (const [id, draft] of editingDays.value) byId.set(id, draft)
  return [...byId.values()].sort((a, b) => b.workout.date.localeCompare(a.workout.date))
})

function onEditing(day: DayView, active: boolean) {
  if (active) editingDays.value.set(day.workout.id, day)
  else editingDays.value.delete(day.workout.id)
}

function loadPage(selected: HistoryPeriod, index: number, before?: LocalDate) {
  loadingPage.value = index
  failed.value = false
  const range = { from: periodFrom(selected, localToday()), to: before ? addDays(before, -1) : undefined }
  let boundary: LocalDate | undefined
  const sub = liveQuery(async () => {
    // Once a page establishes a lower bound, keep that date window stable across pulls.
    if (boundary) return { days: await history({ ...range, from: boundary }), next: boundary }
    return historyPage(range, before)
  }).subscribe({
    next: (result) => {
      boundary ??= result.next ?? undefined
      const updated = [...pages.value]
      updated[index] = result
      pages.value = updated
      if (loadingPage.value === index) loadingPage.value = null
      failed.value = false
    },
    error: () => {
      if (loadingPage.value === index) loadingPage.value = null
      failed.value = true
    },
  })
  subscriptions.push(sub)
}

function loadMore() {
  const before = pages.value.at(-1)?.next
  if (!loading.value && before) loadPage(period.value, pages.value.length, before)
}

watch(period, (selected, _, onCleanup) => {
  pages.value = []
  editingDays.value.clear()
  loadPage(selected, 0)
  onCleanup(() => {
    for (const sub of subscriptions.splice(0)) sub.unsubscribe()
  })
}, { immediate: true })
</script>

<template>
  <main>
    <PageHeader title="Histórico" subtitle="Seus treinos anteriores" />
    <PeriodChips v-model="period" />
    <p v-if="failed" class="empty" role="alert">Não foi possível ler os treinos deste aparelho.</p>
    <p v-else-if="displayedDays.length === 0 && initialPull" class="empty" role="status">Sincronizando seus treinos…</p>
    <p v-else-if="displayedDays.length === 0 && !loading" class="empty">Nenhum treino nesse período.</p>
    <DayCard v-for="day in displayedDays" :key="day.workout.id" :day="day" @editing="onEditing(day, $event)" />
    <button v-if="hasMore" type="button" class="more" :disabled="loading" @click="loadMore">
      Carregar mais treinos
    </button>
  </main>
</template>

<style scoped>
.empty {
  margin: 24px 16px;
  color: var(--muted);
  text-align: center;
}

.more {
  display: block;
  min-height: 44px;
  margin: 16px auto;
  padding: 0 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
</style>
