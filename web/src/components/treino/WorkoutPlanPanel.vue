<script setup lang="ts">
import { showConfirmDialog } from 'vant'
import 'vant/es/dialog/style'
import { liveQuery } from 'dexie'
import { computed, ref, watch } from 'vue'
import type { PlanContent, PlanExercise, WorkoutPlan } from '@/api/workoutPlans'
import { workoutPlanError } from '@/composables/useWorkoutPlans'
import { db } from '@/db/dexie'
import { previewWorkoutPlan, type CachedWorkoutPlan } from '@/db/workoutPlans'
import { categoryTitle } from '@/domain/categories'
import { parseWeight, weightText } from './format'

const props = defineProps<{
  userId: string
  today: string
  online: boolean
  drafts: WorkoutPlan[]
  upcoming: WorkoutPlan[]
  todayPlan?: CachedWorkoutPlan
  started: boolean
  pending: boolean
  busy: boolean
  decide: (plan: WorkoutPlan, decision: 'accept' | 'discard', review?: {
    planned_date: string; payload: PlanContent
  }) => Promise<void>
}>()
const emit = defineEmits<{ applied: [date: string] }>()

type ExerciseReview = {
  item: PlanExercise
  enabled: boolean
  sets: number
  repsMin: number
  repsMax: number
  weight: string
}

const expanded = ref(false)
const editing = ref<WorkoutPlan>()
const dialog = ref<HTMLDialogElement | null>(null)
const name = ref('')
const date = ref('')
const rows = ref<ExerciseReview[]>([])
const error = ref('')
const preview = ref<Awaited<ReturnType<typeof previewWorkoutPlan>>>()
const saving = ref(false)
const askingDiscard = ref(false)

const newest = computed(() => props.drafts[0])
const state = computed(() => {
  if (props.todayPlan?.status === 'completed') return 'Concluído'
  return props.started ? 'Em andamento' : 'Planejado'
})

function edit(plan: WorkoutPlan) {
  error.value = ''
  askingDiscard.value = false
  name.value = plan.payload.name
  date.value = plan.suggested_date && plan.suggested_date >= props.today ? plan.suggested_date : props.today
  rows.value = plan.payload.exercises.map((item) => ({
    item, enabled: Boolean(item.target), sets: item.target?.sets ?? 3,
    repsMin: item.target?.reps_min ?? 8, repsMax: item.target?.reps_max ?? 8,
    weight: item.target?.weight_kg == null ? '' : weightText(item.target.weight_kg),
  }))
  editing.value = plan
}

watch(dialog, (element) => {
  if (element && !element.open) element.showModal()
}, { flush: 'post' })

const previewInputs = computed(() => rows.value.map(({ item }) => item))
watch([date, previewInputs, editing], ([day, items, plan], _, onCleanup) => {
  preview.value = undefined
  if (!plan || !day || items.length === 0) return
  const sub = liveQuery(() => previewWorkoutPlan(db, props.userId, day, items)).subscribe({
    next: (result) => { preview.value = result },
    error: () => { error.value = 'Não foi possível conferir as vagas desse dia.' },
  })
  onCleanup(() => sub.unsubscribe())
})

function move(index: number, direction: number) {
  const neighbor = index + direction
  const copy = [...rows.value]
  if (!copy[neighbor]) return
  ;[copy[index], copy[neighbor]] = [copy[neighbor], copy[index]]
  rows.value = copy
}

function editedExercise(row: ExerciseReview): PlanExercise {
  if (!row.enabled) return { ...row.item, target: null }
  const { sets, repsMin, repsMax, weight } = row
  if (![sets, repsMin, repsMax].every(Number.isInteger)
    || sets < 1 || sets > 10 || repsMin < 1 || repsMax > 999 || repsMin > repsMax) {
    throw new Error(`Confira as séries e a faixa de repetições de ${row.item.name}.`)
  }
  const kg = weight.trim() === '' ? null : parseWeight(weight)
  if (kg === null && weight.trim() !== '') throw new Error(`Informe uma carga válida em ${row.item.name}.`)
  return { ...row.item, target: { sets, reps_min: repsMin, reps_max: repsMax, weight_kg: kg } }
}

async function apply() {
  const plan = editing.value
  if (!plan || !props.online || !preview.value || saving.value) return
  error.value = ''
  if (!name.value.trim() || !date.value || date.value < props.today || rows.value.length === 0) {
    error.value = 'Informe um nome, uma data a partir de hoje e pelo menos um exercício.'
    return
  }
  if (preview.value.slotsNeeded) return
  saving.value = true
  try {
    const payload = { name: name.value, note: plan.payload.note, exercises: rows.value.map(editedExercise) }
    await props.decide(plan, 'accept', { planned_date: date.value, payload })
    dialog.value?.close()
    emit('applied', date.value)
  } catch (err) {
    error.value = err instanceof Error && err.constructor === Error ? err.message : workoutPlanError(err)
  } finally {
    saving.value = false
  }
}

async function discard(plan: WorkoutPlan) {
  if (plan.status !== 'draft') {
    try {
      await showConfirmDialog({
        title: 'Cancelar treino planejado?',
        message: 'Os exercícios adicionados pelo plano serão retirados do dia.',
        confirmButtonText: 'Cancelar treino',
        cancelButtonText: 'Voltar',
      })
    } catch {
      return
    }
  }
  error.value = ''
  try {
    await props.decide(plan, 'discard')
    if (editing.value?.id === plan.id) dialog.value?.close()
  } catch (err) {
    error.value = workoutPlanError(err)
  }
}

function shortDate(day: string) {
  return day.split('-').reverse().join('/')
}
</script>

<template>
  <section v-if="todayPlan" class="card plans" aria-label="Plano de treino de hoje">
    <p class="card__label">Sugerido pela IA</p>
    <h2>{{ todayPlan.payload.name }}</h2>
    <p v-if="!pending && todayPlan.status !== 'completed'" role="status">{{ state }}</p>
    <p v-if="todayPlan.payload.note">{{ todayPlan.payload.note }}</p>
    <p v-if="todayPlan.slotsNeeded" role="status">
      Libere {{ todayPlan.slotsNeeded }} vaga(s) no treino para carregar o plano neste aparelho.
    </p>
    <button
      v-if="todayPlan.status === 'planned' && !started && !pending"
      type="button" class="plans__link" :disabled="!online || busy" @click="discard(todayPlan)"
    >
      Cancelar plano
    </button>
  </section>

  <section v-if="newest" class="card plans" aria-label="Sugestões de treino">
    <p class="card__label">Sugerido pela IA</p>
    <h2>{{ newest.payload.name }}</h2>
    <p>{{ newest.payload.exercises.length }} {{ newest.payload.exercises.length === 1 ? 'exercício' : 'exercícios' }} · Recebido em {{ new Date(newest.created_at).toLocaleDateString('pt-BR') }}</p>
    <button type="button" class="plans__action" @click="edit(newest)">Revisar treino</button>
    <button
      v-if="drafts.length > 1" type="button" class="plans__link"
      :aria-expanded="expanded" @click="expanded = !expanded"
    >
      {{ expanded ? 'Ocultar outras sugestões' : 'Ver outras sugestões' }}
    </button>
    <ul v-if="expanded" class="plans__list">
      <li v-for="plan in drafts.slice(1)" :key="plan.id">
        <button type="button" class="plans__link" @click="edit(plan)">{{ plan.payload.name }}</button>
      </li>
    </ul>
  </section>

  <section v-if="upcoming.length" class="card plans" aria-label="Próximos treinos">
    <h2>Próximos treinos</h2>
    <ul class="plans__list">
      <li v-for="plan in upcoming" :key="plan.id" class="plans__scheduled">
        <details>
          <summary>{{ plan.payload.name }} · {{ shortDate(plan.planned_date!) }}</summary>
          <ul class="plans__list plans__scheduled-exercises">
            <li v-for="item in plan.payload.exercises" :key="item.name">{{ item.name }}</li>
          </ul>
        </details>
        <button type="button" class="plans__link" :disabled="!online || busy" @click="discard(plan)">
          Cancelar<span class="plans__sr"> {{ plan.payload.name }}</span>
        </button>
      </li>
    </ul>
  </section>
  <p v-if="error && !editing" class="plans__error" role="alert">{{ error }}</p>

  <dialog
    v-if="editing" ref="dialog" class="review" aria-labelledby="review-title"
    @close="editing = undefined; error = ''" @cancel="saving && $event.preventDefault()"
  >
    <form class="review__form" @submit.prevent="apply">
      <header class="review__bar">
        <h2 id="review-title">Revisar treino</h2>
        <button type="button" class="plans__link" :disabled="saving" @click="dialog?.close()">Fechar</button>
      </header>
      <p class="card__label">Sugerido pela IA</p>
      <p v-if="editing.payload.note">{{ editing.payload.note }}</p>
      <label>Nome do treino <input v-model="name" required maxlength="80"></label>
      <label>Aplicar em <input v-model="date" type="date" :min="today" :max="'2999-12-31'" required></label>

      <ol class="plans__list">
        <li v-for="(row, index) in rows" :key="row.item.name" class="review__exercise">
          <div>
            <strong>{{ preview?.preview[index]?.name ?? row.item.name }}</strong>
            <p>{{ categoryTitle(preview?.preview[index]?.category ?? row.item.category) }} · {{ preview?.preview[index]?.used ? 'Já está no treino' : 'Será adicionado' }}</p>
          </div>
          <div class="review__tools">
            <button
              type="button" :disabled="index === 0" :aria-label="`Subir ${row.item.name}`" @click="move(index, -1)"
            >
              ↑
            </button>
            <button
              type="button" :disabled="index === rows.length - 1"
              :aria-label="`Descer ${row.item.name}`" @click="move(index, 1)"
            >
              ↓
            </button>
            <button type="button" :aria-label="`Remover ${row.item.name}`" @click="rows.splice(index, 1)">Remover</button>
          </div>
          <label class="review__check"><input v-model="row.enabled" type="checkbox"> Meta da IA</label>
          <div v-if="row.enabled" class="review__target">
            <label>Séries <input v-model.number="row.sets" type="number" min="1" max="10" required></label>
            <label>Reps mín. <input v-model.number="row.repsMin" type="number" min="1" max="999" required></label>
            <label>Reps máx. <input v-model.number="row.repsMax" type="number" min="1" max="999" required></label>
            <label>Carga (kg) <input v-model="row.weight" inputmode="decimal"></label>
          </div>
        </li>
      </ol>
      <p v-if="preview?.slotsNeeded" class="plans__error" role="alert">
        Faltam {{ preview.slotsNeeded }} vaga(s) neste dia. Remova exercícios ou escolha outra data.
      </p>
      <p v-if="!online" role="status">Conecte-se para aplicar ou descartar a sugestão.</p>
      <p v-if="error" class="plans__error" role="alert">{{ error }}</p>
      <button
        type="submit" class="plans__action"
        :disabled="!online || !preview || !!preview.slotsNeeded || busy || saving"
      >
        Adicionar ao treino
      </button>
      <div v-if="askingDiscard" class="review__exercise" role="group" aria-label="Confirmar descarte">
        <p>Descartar esta sugestão?</p>
        <div class="review__tools">
          <button type="button" :disabled="busy" @click="askingDiscard = false">Voltar</button>
          <button type="button" :disabled="!online || busy" @click="discard(editing)">Descartar</button>
        </div>
      </div>
      <button v-else type="button" class="plans__link" :disabled="!online || busy || saving" @click="askingDiscard = true">
        Descartar rascunho
      </button>
    </form>
  </dialog>
</template>

<style scoped>
.plans,
.review__form {
  display: grid;
  gap: 10px;
}

.plans h2,
.plans p,
.review h2,
.review p {
  margin: 0;
  overflow-wrap: anywhere;
}

.plans h2,
.review h2 {
  font-size: 18px;
}

.plans__action,
.plans__link,
.review__tools button {
  min-height: 44px;
  border: 0;
  border-radius: var(--radius-md);
  padding: 8px 12px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.plans__action {
  background: var(--accent);
  color: var(--bg);
}

.plans__link {
  background: transparent;
  color: var(--accent);
}

.plans__list {
  display: grid;
  gap: 8px;
  list-style: none;
  padding: 0;
  margin: 0;
}

.plans__scheduled,
.review__bar,
.review__tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.plans__scheduled-exercises {
  padding-top: 8px;
  color: var(--muted);
}

.plans__error {
  color: var(--danger);
}

.review {
  box-sizing: border-box;
  width: min(100%, var(--app-max-width));
  max-height: 90dvh;
  margin: auto auto 0;
  padding: 16px 16px max(16px, env(safe-area-inset-bottom));
  border: 1px solid var(--border);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  color: var(--text);
}

.review::backdrop {
  background: rgb(0 0 0 / 65%);
}

.review__exercise {
  display: grid;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 12px;
}

.review__tools {
  justify-content: flex-start;
}

.review__tools button {
  background: var(--bg);
  color: var(--text);
}

.review label {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.review .review__check {
  display: flex;
  align-items: center;
  min-height: 44px;
}

.review input:not([type='checkbox']) {
  min-width: 0;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  padding: 6px 8px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
}

.review__target {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

button:disabled {
  opacity: .45;
  cursor: default;
}

.plans__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
