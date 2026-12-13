<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { PlanTarget } from '@/api/workoutPlans'
import { useFlash } from '@/composables/useFlash'
import { MAX_SETS_PER_EXERCISE } from '@/db/plan'
import { lastFirstSet } from '@/db/treinoQueries'
import { categoryTitle } from '@/domain/categories'
import { exerciseId } from '@/domain/ids'
import { parseReps, parseWeight, planTargetText, setsLine, weightText } from './format'
import type { DayEntry } from './planEntries'

const props = defineProps<{
  entry: DayEntry
  target?: PlanTarget | null
  expanded: boolean
  /** The edit card is open: items stay collapsed and inactive. */
  disabled?: boolean
  userId: string
  today: string
  /** Moves the focus to the reps field when the item opens (after "Pronto"). */
  autofocus?: boolean
  /** Organize mode (B-32): no expanding; planned-empty items get move/remove buttons. */
  organizing?: boolean
  canMoveUp?: boolean
  canMoveDown?: boolean
  /** Registers the set; resolves `true` on success (errors are flashed by the caller). */
  register: (reps: number, weightKg: number) => Promise<boolean>
}>()
const emit = defineEmits<{
  toggle: []
  edit: []
  move: [direction: 'up' | 'down']
  remove: []
}>()

const flash = useFlash()
const uid = Math.random().toString(36).slice(2, 8)
const bodyId = `item-body-${uid}`
const headId = `item-head-${uid}`

const reps = ref('')
const kg = ref('')
const hint = ref('')
const dirty = ref(false)
const busy = ref(false)
const repsInput = ref<HTMLInputElement | null>(null)
const kgInput = ref<HTMLInputElement | null>(null)
const nextRow = ref<HTMLElement | null>(null)

const sets = computed(() => (props.entry.kind === 'done' ? props.entry.item.sets : []))
const nextNumber = computed(() => sets.value.length + 1)
const full = computed(() => sets.value.length >= MAX_SETS_PER_EXERCISE)
const summary = computed(() => {
  if (props.organizing && sets.value.length > 0) return 'Já tem séries'
  return sets.value.length > 0 ? setsLine(sets.value) : 'Sem séries ainda'
})
const targetMet = computed(() => props.target
  ? sets.value.length >= props.target.sets : props.entry.kind === 'done')
const targetText = computed(() => props.target ? planTargetText(props.target, false) : '')
const open = computed(() => props.expanded && !props.disabled && !props.organizing)
const canReorder = computed(() => props.organizing && props.entry.kind === 'planned')

/** D6: set 1 from the last workout; the next ones from the previous set of today. */
async function prefill() {
  if (dirty.value) return
  const last = sets.value.at(-1)
  if (last) {
    reps.value = String(last.reps)
    kg.value = weightText(last.weightKg)
    hint.value = 'Da série anterior'
    return
  }
  const found = await lastFirstSet(exerciseId(props.userId, props.entry.name), props.today)
  if (dirty.value || sets.value.length > 0) return
  if (found) {
    reps.value = String(found.reps)
    kg.value = weightText(found.weightKg)
    hint.value = `Do treino de ${found.date.slice(8, 10)}/${found.date.slice(5, 7)}`
  } else {
    reps.value = ''
    kg.value = ''
    hint.value = ''
  }
}

watch(
  [open, () => sets.value.length],
  ([isOpen]) => {
    if (isOpen) void prefill()
  },
  { immediate: true },
)

watch(open, async (isOpen) => {
  if (!isOpen || !props.autofocus) return
  await nextTick()
  repsInput.value?.focus()
  scrollIntoView()
})

function scrollIntoView(block: 'center' | 'nearest' = 'center') {
  nextRow.value?.scrollIntoView?.({ block, behavior: 'smooth' })
}

function onFocus(event: FocusEvent) {
  ;(event.target as HTMLInputElement).select()
  // Give the numeric keyboard room: bring the row into the visible area.
  scrollIntoView()
}

function useSuggestedWeight() {
  const weight = props.target?.weight_kg
  if (weight == null) return
  kg.value = weightText(weight)
  dirty.value = true
  hint.value = 'Carga da meta'
}

async function submit() {
  if (busy.value) return
  const parsedReps = parseReps(reps.value)
  if (parsedReps === null) {
    flash.error('Informe as repetições (1 a 999).')
    repsInput.value?.focus()
    return
  }
  const parsedKg = parseWeight(kg.value)
  if (parsedKg === null) {
    flash.error('Informe a carga em kg (0 a 999,99).')
    kgInput.value?.focus()
    return
  }
  busy.value = true
  try {
    if (await props.register(parsedReps, parsedKg)) {
      // The next row starts from what was just registered (prefill runs on the new sets).
      dirty.value = false
      reps.value = String(parsedReps)
      kg.value = weightText(parsedKg)
      hint.value = 'Da série anterior'
      await nextTick()
      scrollIntoView('nearest')
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <li class="item" :class="{ 'item--open': open }" :data-kind="entry.kind">
    <div class="item__head">
      <button
        :id="headId"
        type="button"
        class="item__toggle"
        :aria-expanded="open"
        :aria-controls="bodyId"
        :disabled="disabled || organizing"
        @click="emit('toggle')"
      >
        <svg
          class="item__mark"
          :class="{ 'item__mark--done': targetMet }"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="11" />
          <path v-if="targetMet" d="M7 12.5l3.2 3.2L17 9" />
        </svg>
        <span class="item__body">
          <span class="item__category">{{ categoryTitle(entry.category) }}</span>
          <span class="item__name">{{ entry.name }}</span>
          <span v-if="target" class="item__target">
            {{ sets.length }} de {{ target.sets }} séries · Meta {{ targetText }}
          </span>
          <span class="item__sets">{{ summary }}</span>
        </span>
        <svg v-if="!organizing" class="item__chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <div v-if="canReorder" class="item__organize">
        <button
          :id="`move-up-${entry.key}`"
          type="button"
          class="item__edit"
          :aria-label="`Mover ${entry.name} para cima`"
          :disabled="!canMoveUp"
          @click="emit('move', 'up')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        </button>
        <button
          :id="`move-down-${entry.key}`"
          type="button"
          class="item__edit"
          :aria-label="`Mover ${entry.name} para baixo`"
          :disabled="!canMoveDown"
          @click="emit('move', 'down')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        <button
          type="button"
          class="item__edit item__edit--danger"
          :aria-label="`Remover ${entry.name} do plano`"
          @click="emit('remove')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <button
        v-else-if="entry.kind === 'done' && !organizing"
        type="button"
        class="item__edit"
        :aria-label="`Editar ${entry.name}`"
        :disabled="disabled"
        @click="emit('edit')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 20h4L19 9l-4-4L4 16v4z" />
        </svg>
      </button>
    </div>

    <div v-show="open" :id="bodyId" class="item__panel" role="region" :aria-labelledby="headId">
      <ol v-if="sets.length > 0" class="done-sets" aria-label="Séries registradas">
        <li v-for="set in sets" :key="set.id" class="done-set">
          <span class="done-set__n">{{ set.setNumber }}</span>
          <span>{{ set.reps }} reps</span>
          <span>{{ weightText(set.weightKg) }} kg</span>
        </li>
      </ol>

      <form v-if="!full" ref="nextRow" class="next" @submit.prevent="submit">
        <div class="next__fields">
          <span class="done-set__n" aria-hidden="true">{{ nextNumber }}</span>
          <label class="next__field">
            <span class="visually-hidden">Reps da série {{ nextNumber }}</span>
            <input
              ref="repsInput"
              v-model="reps"
              class="next__input"
              type="text"
              inputmode="numeric"
              maxlength="3"
              enterkeyhint="next"
              @input="dirty = true"
              @focus="onFocus"
            >
            <span class="next__suffix" aria-hidden="true">reps</span>
          </label>
          <label class="next__field">
            <span class="visually-hidden">Kg da série {{ nextNumber }}</span>
            <input
              ref="kgInput"
              v-model="kg"
              class="next__input"
              type="text"
              inputmode="decimal"
              maxlength="6"
              enterkeyhint="done"
              @input="dirty = true"
              @focus="onFocus"
            >
            <span class="next__suffix" aria-hidden="true">kg</span>
          </label>
        </div>
        <div v-if="hint || target?.weight_kg != null" class="next__assistance">
          <p v-if="hint" class="next__hint">{{ hint }}</p>
          <button v-if="target?.weight_kg != null" type="button" class="next__suggestion" @click="useSuggestedWeight">
            Usar carga sugerida
          </button>
        </div>
        <button type="submit" class="next__register" :disabled="busy">
          Registrar série {{ nextNumber }}
        </button>
      </form>
      <p v-else class="next__max">Máximo de {{ MAX_SETS_PER_EXERCISE }} séries neste exercício.</p>
    </div>
  </li>
</template>

<style scoped>
.item {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.item--open {
  border-color: var(--border-input);
}

.item__head {
  display: flex;
  align-items: center;
  padding-right: 8px;
}

.item__toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 12px;
  min-width: 0;
  min-height: 56px;
  padding: 12px 8px 12px 14px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.item__toggle:disabled {
  cursor: default;
}

.item__mark {
  flex: none;
  width: 22px;
  height: 22px;
}

.item__mark circle {
  fill: none;
  stroke: var(--border-input);
  stroke-width: 2;
}

.item__mark--done circle {
  fill: var(--accent);
  stroke: none;
}

.item__mark path {
  fill: none;
  stroke: var(--on-accent);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.item__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.item__category {
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.item__name {
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item__sets {
  color: var(--muted);
  font-size: 13px;
}

.item__chevron {
  flex: none;
  width: 20px;
  height: 20px;
  fill: none;
  stroke: var(--muted);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s ease;
}

.item--open .item__chevron {
  transform: rotate(180deg);
}

.item__edit {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.item__organize {
  display: flex;
  flex: none;
}

.item__edit:disabled {
  opacity: 0.35;
  cursor: default;
}

.item__edit--danger {
  color: var(--danger);
}

.item__edit svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
}

.item__panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 14px 14px;
}

.done-sets {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.done-set {
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--muted);
  font-size: 15px;
}

.done-set__n {
  width: 22px;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
}

.next {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.next__fields {
  display: flex;
  align-items: center;
  gap: 8px;
}

.next__field {
  position: relative;
  flex: 1;
}

.next__input {
  width: 100%;
  min-height: 48px;
  padding: 0 44px 0 12px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 16px;
}

.next__suffix {
  position: absolute;
  top: 50%;
  right: 12px;
  color: var(--muted);
  font-size: 13px;
  transform: translateY(-50%);
  pointer-events: none;
}

.next__hint {
  margin: 0;
  padding-left: 30px;
  color: var(--muted);
  font-size: 12px;
}

.next__register {
  width: 100%;
  min-height: 54px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
}

.next__register:disabled {
  opacity: 0.6;
  cursor: default;
}

.next__max {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.item__target {
  font-size: 13px;
  color: var(--accent);
}

.next__assistance {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
}
.next__suggestion {
  min-height: 44px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
</style>
