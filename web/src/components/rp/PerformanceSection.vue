<script setup lang="ts">
import { liveQuery, type Subscription } from 'dexie'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import PeriodChips from '@/components/historico/PeriodChips.vue'
import { localToday } from '@/components/historico/format'
import PerformanceBar from '@/components/rp/PerformanceBar.vue'
import { db } from '@/db/dexie'
import { loadPerformanceInput } from '@/db/performanceQueries'
import { CATEGORIES, categoryTitle } from '@/domain/categories'
import {
  type CategoryPerformance,
  type PerformancePeriod,
  categoryProgress,
  formatProgress,
  groupSets,
  periodFrom,
} from '@/domain/performance'

const OPTIONS: ReadonlyArray<{ value: PerformancePeriod; label: string }> = [
  { value: '30', label: '30 dias' },
  { value: '90', label: '90 dias' },
  { value: 'all', label: 'Tudo' },
]

const period = ref<PerformancePeriod>('90')
const rows = ref<CategoryPerformance[] | null>(null)
const hasAnySet = ref(true)
const failed = ref(false)
const helpOpen = ref(false)
const tableOpen = ref(false)

let sub: Subscription | undefined
let subAny: Subscription | undefined

watch(
  period,
  (value) => {
    sub?.unsubscribe()
    rows.value = null
    sub = liveQuery(async () => {
      const range = periodFrom(value, localToday())
      const { exercises, sets } = await loadPerformanceInput(range.from)
      return categoryProgress(exercises, groupSets(sets), range)
    }).subscribe({
      next: (result) => {
        failed.value = false
        rows.value = result
      },
      error: () => {
        failed.value = true
        rows.value = []
      },
    })
  },
  { immediate: true },
)

subAny = liveQuery(() => db.sets.filter((s) => s.deletedAt === null).first()).subscribe({
  next: (set) => {
    hasAnySet.value = set !== undefined
  },
  error: () => {},
})

onBeforeUnmount(() => {
  sub?.unsubscribe()
  subAny?.unsubscribe()
})

const hasData = computed(() => (rows.value ?? []).some((r) => r.included > 0))
const maxProgress = computed(() =>
  Math.max(0, ...(rows.value ?? []).filter((r) => r.included > 0).map((r) => r.progress)),
)
const periodText = computed(() => OPTIONS.find((o) => o.value === period.value)?.label ?? '')

function ratio(row: CategoryPerformance): number {
  if (row.included === 0 || row.progress <= 0 || maxProgress.value <= 0) return 0
  return Math.max(0.04, row.progress / maxProgress.value)
}

function exercisesText(row: CategoryPerformance): string {
  return `${row.included} ${row.included === 1 ? 'exercício' : 'exercícios'}`
}

function summary(row: CategoryPerformance, index: number): string {
  const head = `${index + 1}º ${categoryTitle(row.category)}`
  if (row.included === 0) return `${head}: sem dados no período`
  return `${head}: ${formatProgress(row.progress)}, ${exercisesText(row)}`
}

function contribution(row: CategoryPerformance): string {
  if (!row.top) return '—'
  const points = formatProgress(row.top.contribution).replace('%', '')
  return `${row.top.name} (${points} pontos)`
}
</script>

<template>
  <section class="perf" aria-labelledby="perf-title">
    <div class="perf__head">
      <div>
        <h2 id="perf-title" class="perf__title">Desempenho</h2>
        <p class="perf__subtitle">Progressão de força por categoria</p>
      </div>
      <button
        type="button"
        class="perf__link"
        :aria-expanded="helpOpen"
        aria-controls="perf-help"
        @click="helpOpen = !helpOpen"
      >
        Como é calculado
      </button>
    </div>

    <p v-if="helpOpen" id="perf-help" class="perf__help">
      Para cada exercício, comparamos sua melhor força estimada (1RM) na primeira e na última sessão
      do período. A progressão da categoria é a média desses ganhos, com mais peso para os exercícios
      com mais volume (repetições × carga). Exercícios feitos em um só dia ficam de fora. Séries com
      mais de 12 repetições contam no volume, mas não na força estimada.
    </p>

    <PeriodChips v-model="period" :options="OPTIONS" />

    <p v-if="failed" class="perf__note" role="alert">Não foi possível calcular o desempenho.</p>

    <div v-else-if="rows === null" class="perf__skeleton" aria-busy="true" aria-label="Carregando desempenho">
      <div v-for="category in CATEGORIES" :key="category" class="perf__skeleton-row" />
    </div>

    <p v-else-if="!hasAnySet" class="perf__note">Registre treinos para ver seu desempenho.</p>

    <div v-else-if="!hasData" class="perf__note">
      <p>
        Sem dados em {{ periodText.toLowerCase() }}. Treine um exercício em dois dias diferentes para
        ver a progressão.
      </p>
      <button v-if="period !== 'all'" type="button" class="perf__button" @click="period = 'all'">
        Ver tudo
      </button>
    </div>

    <template v-else>
      <ol class="perf__list" aria-label="Progressão por categoria">
        <li v-for="(row, index) in rows" :key="row.category" class="perf__item">
          <span class="visually-hidden">{{ summary(row, index) }}</span>
          <div class="perf__row" aria-hidden="true">
            <span class="perf__pos">{{ index + 1 }}º</span>
            <span class="perf__name">{{ categoryTitle(row.category) }}</span>
            <span class="perf__value" :class="{ 'perf__value--muted': row.included === 0 }">
              <template v-if="row.included === 0">Sem dados no período</template>
              <template v-else>
                <span v-if="row.progress < 0">↓ </span>{{ formatProgress(row.progress) }}
              </template>
            </span>
          </div>
          <PerformanceBar :ratio="ratio(row)" />
          <p v-if="row.included > 0" class="perf__count" aria-hidden="true">{{ exercisesText(row) }}</p>
        </li>
      </ol>

      <button
        type="button"
        class="perf__link perf__link--table"
        :aria-expanded="tableOpen"
        aria-controls="perf-table"
        @click="tableOpen = !tableOpen"
      >
        {{ tableOpen ? 'Ocultar tabela' : 'Ver em tabela' }}
      </button>

      <div v-if="tableOpen" id="perf-table" class="perf__table-wrap">
        <table class="perf__table">
          <caption>
            Progressão por categoria em {{ periodText.toLowerCase() }}
          </caption>
          <thead>
            <tr>
              <th scope="col">Categoria</th>
              <th scope="col">Progressão</th>
              <th scope="col">Exercícios</th>
              <th scope="col">Maior contribuição</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.category">
              <th scope="row">{{ categoryTitle(row.category) }}</th>
              <td>{{ row.included === 0 ? 'Sem dados' : formatProgress(row.progress) }}</td>
              <td>{{ row.included }} ({{ row.withoutComparison }} sem comparação)</td>
              <td>{{ contribution(row) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.perf {
  margin: 0 16px 20px;
  padding: 16px 0 4px;
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.perf__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
}

.perf__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.perf__subtitle {
  margin: 2px 0 0;
  font-size: 13px;
  color: var(--muted);
}

.perf__link {
  min-height: 44px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 14px;
  text-decoration: underline;
  cursor: pointer;
}

.perf__link--table {
  display: block;
  margin: 0 auto 8px;
}

.perf__help {
  margin: 8px 16px 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
}

.perf__list {
  display: grid;
  gap: 14px;
  margin: 0;
  padding: 4px 16px 8px;
  list-style: none;
}

.perf__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 15px;
}

.perf__pos {
  min-width: 24px;
  color: var(--muted);
}

.perf__name {
  flex: 1;
  font-weight: 500;
}

.perf__value {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.perf__value--muted {
  font-size: 13px;
  font-weight: 400;
  color: var(--muted);
}

.perf__count {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.perf__note {
  margin: 0;
  padding: 4px 16px 16px;
  font-size: 14px;
  color: var(--muted);
}

.perf__note p {
  margin: 0 0 12px;
}

.perf__button {
  min-height: 44px;
  padding: 0 20px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.perf__skeleton {
  display: grid;
  gap: 14px;
  padding: 4px 16px 16px;
}

.perf__skeleton-row {
  height: 36px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.perf__table-wrap {
  overflow-x: auto;
  padding: 0 16px 12px;
}

.perf__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.perf__table caption {
  padding-bottom: 6px;
  text-align: left;
  color: var(--muted);
}

.perf__table th,
.perf__table td {
  padding: 8px 6px;
  border-top: 1px solid var(--border);
  text-align: left;
  font-weight: 400;
}

.perf__table thead th {
  font-weight: 600;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (prefers-reduced-motion: no-preference) {
  .perf__skeleton-row {
    animation: perf-pulse 1.2s ease-in-out infinite;
  }
}

@keyframes perf-pulse {
  50% {
    opacity: 0.5;
  }
}
</style>
