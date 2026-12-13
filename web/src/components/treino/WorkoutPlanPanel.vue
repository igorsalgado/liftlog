<script setup lang="ts">
import { Dialog as VanDialog } from 'vant'
import 'vant/es/dialog/style'
import { ref } from 'vue'
import type { PlanContent, WorkoutPlan } from '@/api/workoutPlans'
import { workoutPlanError } from '@/composables/useWorkoutPlans'
import type { CachedWorkoutPlan } from '@/db/workoutPlans'
import WorkoutSuggestionInbox from './WorkoutSuggestionInbox.vue'
import WorkoutSuggestionReview from './WorkoutSuggestionReview.vue'

const props = defineProps<{
  userId: string
  today: string
  online: boolean
  active: boolean
  inboxBelow?: HTMLElement | null
  drafts: WorkoutPlan[]
  upcoming: WorkoutPlan[]
  todayPlan?: CachedWorkoutPlan
  started: boolean
  finished: boolean
  pending: boolean
  busy: boolean
  decide: (plan: WorkoutPlan, decision: 'accept' | 'discard', review?: {
    planned_date: string; payload: PlanContent
  }) => Promise<void>
}>()
const emit = defineEmits<{ applied: [date: string] }>()
const editing = ref<WorkoutPlan>()
const toCancel = ref<WorkoutPlan>()
const showCancel = ref(false)
const error = ref('')

function askCancel(plan: WorkoutPlan) {
  toCancel.value = plan
  showCancel.value = true
}

async function cancel() {
  if (!toCancel.value) return
  error.value = ''
  try {
    await props.decide(toCancel.value, 'discard')
  } catch (err) {
    error.value = workoutPlanError(err)
  }
}
</script>

<template>
  <section v-if="todayPlan" class="today-plan" aria-label="Plano de hoje">
    <p v-if="todayPlan.slotsNeeded" role="status">
      Libere {{ todayPlan.slotsNeeded }} vaga(s) para carregar o plano neste aparelho.
    </p>
    <details v-if="todayPlan.payload.note || (todayPlan.status === 'planned' && !started && !pending)">
      <summary>Detalhes do plano</summary>
      <p v-if="todayPlan.payload.note">{{ todayPlan.payload.note }}</p>
      <button
        v-if="todayPlan.status === 'planned' && !started && !pending"
        type="button" :disabled="!online || busy" @click="askCancel(todayPlan)"
      >
        Cancelar plano
      </button>
    </details>
  </section>

  <Teleport :to="inboxBelow ?? 'body'" :disabled="!inboxBelow || !(active || todayPlan || finished)">
    <WorkoutSuggestionInbox
      :today="today" :active="active || !!todayPlan || finished" :drafts="drafts"
      :scheduled="upcoming" :can-cancel="online && !busy"
      @review="editing = $event" @cancel="askCancel"
    />
  </Teleport>

  <p v-if="error" role="alert" class="today-plan__error">{{ error }}</p>
  <WorkoutSuggestionReview
    v-if="editing" :key="editing.id" :plan="editing" :user-id="userId" :today="today"
    :online="online" :decide="decide" :unavailable-date="todayPlan || finished ? today : undefined"
    @close="editing = undefined" @applied="emit('applied', $event)"
  />
  <VanDialog
    v-if="toCancel" v-model:show="showCancel" aria-label="Cancelar treino planejado?"
    aria-modal="true" show-cancel-button
    message="Os exercícios adicionados pelo plano serão retirados do dia."
    confirm-button-text="Cancelar plano" cancel-button-text="Voltar" @confirm="cancel"
  >
    <template #title>Cancelar treino planejado?</template>
  </VanDialog>
</template>

<style scoped>
.today-plan:empty {
  display: none;
}
.today-plan p {
  color: var(--muted);
  margin: 0;
  overflow-wrap: anywhere;
}
.today-plan summary, .today-plan button {
  min-height: 44px;
  cursor: pointer;
}
.today-plan summary {
  box-sizing: border-box;
  padding-block: 12px;
  color: var(--muted);
}
.today-plan button {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
}
.today-plan button:disabled {
  opacity: .5;
  cursor: default;
}
.today-plan__error {
  color: var(--danger);
}
</style>
