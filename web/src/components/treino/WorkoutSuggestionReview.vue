<script setup lang="ts">
import { liveQuery } from 'dexie'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { PlanContent, PlanExercise, WorkoutPlan } from '@/api/workoutPlans'
import { workoutPlanError } from '@/composables/useWorkoutPlans'
import { db } from '@/db/dexie'
import { previewWorkoutPlan } from '@/db/workoutPlans'
import { categoryTitle } from '@/domain/categories'
import { planTargetText, shortDate } from './format'
import WorkoutSuggestionEditor from './WorkoutSuggestionEditor.vue'
import { editedExercise, reviewExercise } from './workoutSuggestionFields'

const props = defineProps<{
  plan: WorkoutPlan
  userId: string
  today: string
  online: boolean
  unavailableDate?: string
  decide: (plan: WorkoutPlan, decision: 'accept' | 'discard', review?: {
    planned_date: string; payload: PlanContent
  }) => Promise<void>
}>()
const emit = defineEmits<{ close: []; applied: [date: string] }>()
const dialog = ref<HTMLDialogElement>()
const dateField = ref<HTMLInputElement>()
const name = ref(props.plan.payload.name)
const initialDate = props.plan.suggested_date
const date = ref(initialDate && initialDate >= props.today ? initialDate : props.today)
const rows = ref(props.plan.payload.exercises.map(reviewExercise))
const editing = ref(false)
const changingDate = ref(date.value === props.unavailableDate)
const discardDialog = ref<HTMLDialogElement>()
const error = ref('')
const saving = ref(false)
const preview = ref<Awaited<ReturnType<typeof previewWorkoutPlan>>>()
const previewInputs = computed(() => rows.value.map(({ item }) => item))
const dateLabel = computed(() => date.value === props.today ? 'Hoje' : date.value ? shortDate(date.value) : '')
const dateConflict = computed(() => Boolean(date.value && date.value === props.unavailableDate))
const validDate = computed(() => date.value >= props.today && date.value <= '2999-12-31')
const canApply = computed(() => props.online && !saving.value && Boolean(preview.value)
  && !preview.value?.slotsNeeded && !dateConflict.value && validDate.value)

onMounted(() => dialog.value?.showModal())
watch([date, previewInputs], ([day, items], _, onCleanup) => {
  preview.value = undefined
  if (!day || !items.length) return
  const sub = liveQuery(() => previewWorkoutPlan(db, props.userId, day, items)).subscribe({
    next: (result) => { preview.value = result },
    error: () => { error.value = 'Não foi possível conferir as vagas desse dia.' },
  })
  onCleanup(() => sub.unsubscribe())
}, { immediate: true })

async function openDate() {
  changingDate.value = true
  await nextTick()
  dateField.value?.focus()
}

function readExercises(): PlanExercise[] {
  if (!name.value.trim()) throw new Error('Informe o nome do treino.')
  return rows.value.map(editedExercise)
}

function toggleEditor() {
  error.value = ''
  if (!editing.value) {
    editing.value = true
    return
  }
  try {
    readExercises()
    editing.value = false
  } catch (err) {
    error.value = (err as Error).message
  }
}

function targetSummary(index: number) {
  const { target } = editedExercise(rows.value[index])
  return target ? planTargetText(target) : 'Sem meta'
}

async function apply() {
  if (!canApply.value) return
  error.value = ''
  const planned_date = date.value
  let exercises: PlanExercise[]
  try {
    exercises = readExercises()
  } catch (err) {
    error.value = (err as Error).message
    editing.value = true
    return
  }
  saving.value = true
  try {
    const payload = { name: name.value, note: props.plan.payload.note, exercises }
    await props.decide(props.plan, 'accept', { planned_date, payload })
    dialog.value?.close()
    emit('applied', planned_date)
  } catch (err) {
    error.value = workoutPlanError(err)
  } finally {
    saving.value = false
  }
}

async function discard() {
  if (!props.online || saving.value) return
  saving.value = true
  error.value = ''
  try {
    await props.decide(props.plan, 'discard')
    discardDialog.value?.close()
    dialog.value?.close()
  } catch (err) {
    // The message lives in the sheet footer, behind the pop-up.
    discardDialog.value?.close()
    error.value = workoutPlanError(err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialog" class="review" aria-labelledby="review-title"
    @close="emit('close')" @cancel="saving && $event.preventDefault()"
  >
    <form class="review__form" novalidate @submit.prevent="apply">
      <header class="review__header">
        <h2 id="review-title">Revisar treino</h2>
        <button type="button" class="review__link" :disabled="saving" @click="dialog?.close()">Fechar</button>
      </header>

      <div class="review__content">
        <p class="review__source">Sugerido pela IA</p>
        <h3>{{ name }}</h3>
        <div class="review__date">
          <label v-if="changingDate">
            Aplicar em
            <input ref="dateField" v-model="date" type="date" :min="today" max="2999-12-31" :disabled="saving">
          </label>
          <button v-else type="button" class="review__link" :disabled="saving" @click="openDate">
            {{ dateLabel }} <span class="review__secondary">· Alterar data</span>
          </button>
        </div>
        <p v-if="plan.payload.note" class="review__note">{{ plan.payload.note }}</p>

        <fieldset v-if="editing" class="review__editor" :disabled="saving">
          <legend class="review__sr">Ajustes do treino</legend>
          <WorkoutSuggestionEditor v-model:name="name" v-model:rows="rows" />
        </fieldset>
        <ul v-else class="review__list" aria-label="Exercícios da sugestão">
          <li v-for="(row, index) in rows" :key="row.item.name" class="review__row">
            <div>
              <strong>{{ preview?.preview[index]?.name ?? row.item.name }}</strong>
              <p class="review__secondary">
                {{ categoryTitle(preview?.preview[index]?.category ?? row.item.category) }}
                <span v-if="preview?.preview[index]?.used"> · Já está no treino</span>
              </p>
            </div>
            <span class="review__goal">{{ targetSummary(index) }}</span>
          </li>
        </ul>
        <div class="review__tools">
          <button type="button" class="review__link" :disabled="saving" @click="toggleEditor">
            {{ editing ? 'Ver resumo' : 'Ajustar treino' }}
          </button>
          <button type="button" class="review__danger" :disabled="!online || saving" @click="discardDialog?.showModal()">
            Descartar
          </button>
        </div>
      </div>

      <footer class="review__footer">
        <p v-if="error" class="review__danger" role="alert">{{ error }}</p>
        <p v-else-if="dateConflict" role="status">Esse dia já tem um treino planejado ou concluído. Escolha outra data.</p>
        <p v-else-if="!validDate" role="status">Escolha uma data a partir de hoje.</p>
        <p v-else-if="preview?.slotsNeeded" role="status">Faltam {{ preview.slotsNeeded }} vaga(s) neste dia. Ajuste a lista ou escolha outra data.</p>
        <p v-else-if="!online" role="status">Conecte-se para adicionar o treino.</p>
        <button type="submit" class="review__apply" :disabled="!canApply">
          {{ saving ? 'Salvando…' : date === today ? 'Adicionar ao treino de hoje' : 'Agendar treino' }}
        </button>
      </footer>
    </form>

    <!-- Native on purpose: a Vant dialog would open behind this sheet, which is in the top layer. -->
    <dialog
      ref="discardDialog" class="review__confirm" aria-labelledby="discard-title"
      @cancel="saving && $event.preventDefault()"
    >
      <h3 id="discard-title">Descartar este treino?</h3>
      <p class="review__secondary">A sugestão sai da sua lista.</p>
      <div class="review__confirm-actions">
        <button type="button" class="review__link" :disabled="saving" @click="discardDialog?.close()">Voltar</button>
        <button type="button" class="review__danger" :disabled="!online || saving" @click="discard">
          {{ saving ? 'Descartando…' : 'Descartar' }}
        </button>
      </div>
    </dialog>
  </dialog>
</template>

<style scoped>
.review {
  box-sizing: border-box;
  width: min(100%, var(--app-max-width));
  max-height: min(90dvh, 720px);
  margin: auto auto 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  color: var(--text);
}
.review::backdrop, .review__confirm::backdrop {
  background: rgb(0 0 0 / 65%);
}
.review__form {
  display: flex;
  flex-direction: column;
  max-height: min(90dvh, 720px);
}
.review__header, .review__content, .review__footer {
  padding-inline: 16px;
}
.review__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--border);
}
.review__header h2, .review p, .review h3 {
  margin: 0;
  overflow-wrap: anywhere;
}
.review h2 {
  font-size: 16px;
}
.review h3 {
  font-size: 22px;
}
.review__content {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 14px;
}
.review__source, .review__secondary, .review__goal, .review__note {
  font-size: 13px;
}
.review__source {
  color: var(--accent);
}
.review__secondary, .review__note {
  color: var(--muted);
}
.review__date label {
  display: grid;
  gap: 4px;
  margin: 8px 0;
}
.review__date input {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 4px 8px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  color-scheme: dark;
}
.review__list {
  list-style: none;
  margin: 14px 0 0;
  padding: 0;
  border-top: 1px solid var(--border);
}
.review__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 3px 12px;
  padding: 11px 0;
  border-bottom: 1px solid var(--border);
}
.review__row strong {
  overflow-wrap: anywhere;
}
.review__goal {
  color: var(--text);
}
.review__editor {
  border: 0;
  min-width: 0;
  padding: 0;
  margin: 14px 0 0;
}
.review__tools {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}
.review button {
  min-height: 44px;
  padding: 6px 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.review button:disabled {
  opacity: .45;
  cursor: default;
}
.review__link {
  color: var(--accent);
}
.review__danger {
  color: var(--danger);
}
.review__confirm {
  box-sizing: border-box;
  width: min(calc(100% - 48px), 320px);
  margin: auto;
  padding: 20px 20px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
}
.review .review__confirm h3 {
  margin-bottom: 6px;
  font-size: 18px;
}
.review__confirm-actions {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 14px;
}
.review__footer {
  display: grid;
  gap: 6px;
  padding-block: 10px max(12px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  font-size: 13px;
}
.review .review__apply {
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--bg);
  font-size: 16px;
  font-weight: 700;
}
.review__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
