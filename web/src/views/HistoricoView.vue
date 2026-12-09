<script setup lang="ts">
import { ref, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import DayCard from '@/components/historico/DayCard.vue'
import PeriodChips from '@/components/historico/PeriodChips.vue'
import { localToday, periodFrom, type HistoryPeriod } from '@/components/historico/format'
import { history } from '@/db/repositories'
import type { DayView } from '@/db/types'

const period = ref<HistoryPeriod>('7')
const days = ref<DayView[]>([])
const loading = ref(true)

let request = 0
async function load(silent = false): Promise<void> {
  const current = ++request
  if (!silent) loading.value = true
  const result = await history({ from: periodFrom(period.value, localToday()) })
  if (current !== request) return
  days.value = result
  loading.value = false
}

watch(period, () => load(), { immediate: true })
</script>

<template>
  <main>
    <PageHeader title="Histórico" subtitle="Seus treinos anteriores" />
    <PeriodChips v-model="period" />
    <template v-if="!loading">
      <p v-if="days.length === 0" class="empty">Nenhum treino nesse período.</p>
      <DayCard v-for="day in days" :key="day.workout.id" :day="day" @changed="load(true)" />
    </template>
  </main>
</template>

<style scoped>
.empty {
  margin: 24px 16px;
  color: var(--muted);
  text-align: center;
}
</style>
