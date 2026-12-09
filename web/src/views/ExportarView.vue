<script setup lang="ts">
import { liveQuery } from 'dexie'
import { computed, ref, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import ExportActions from '@/components/exportar/ExportActions.vue'
import ExportPreview from '@/components/exportar/ExportPreview.vue'
import PeriodSelector from '@/components/exportar/PeriodSelector.vue'
import { useInitialPull } from '@/composables/useInitialPull'
import { dayMonth, dayMonthYear } from '@/domain/dates'
import { loadExportInput, localToday } from '@/export/fromDexie'
import { exportFilename, periodStart, renderExport, type ExportDays } from '@/export/markdown'

const today = localToday()
const days = ref<ExportDays>(1)
const markdown = ref('')
const workoutCount = ref(0)
const loading = ref(true)
const error = ref('')
const initialPull = useInitialPull()

const filename = computed(() => exportFilename(today, days.value))
const period = computed(() => {
  const range =
    days.value === 1
      ? dayMonthYear(today)
      : `${dayMonth(periodStart(today, days.value))} a ${dayMonthYear(today)}`
  const count = workoutCount.value
  return `${range} · ${count} ${count === 1 ? 'treino' : 'treinos'}`
})

watch(days, (selected, _, onCleanup) => {
  loading.value = true
  error.value = ''
  markdown.value = ''
  const sub = liveQuery(async () => {
    const { workouts, facts } = await loadExportInput(today, selected)
    return { markdown: renderExport(workouts, facts, today, selected), count: workouts.length }
  }).subscribe({
    next: (result) => {
      markdown.value = result.markdown
      workoutCount.value = result.count
      loading.value = false
    },
    error: () => {
      markdown.value = ''
      loading.value = false
      error.value = 'Não foi possível ler os treinos deste aparelho.'
    },
  })
  onCleanup(() => sub.unsubscribe())
}, { immediate: true })
</script>

<template>
  <main class="exportar">
    <PageHeader title="Exportar" subtitle="Markdown para analisar no Claude" />
    <div class="exportar__body">
      <PeriodSelector v-model="days" />
      <p v-if="error" class="exportar__error" role="alert">{{ error }}</p>
      <p v-else-if="initialPull && workoutCount === 0" role="status">Sincronizando seus treinos…</p>
      <p v-else-if="loading" role="status">Carregando seus treinos…</p>
      <ExportPreview v-else :period="period" :filename="filename" :markdown="markdown" />
      <ExportActions :markdown="markdown" :filename="filename" :disabled="loading || (initialPull && workoutCount === 0) || !markdown" />
    </div>
  </main>
</template>

<style scoped>
.exportar__body {
  display: grid;
  gap: 16px;
  padding: 8px 16px 16px;
}

.exportar__error {
  margin: 0;
  color: var(--muted);
}
</style>
