<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { records } from '@/db/repositories'
import type { DayExercise } from '@/db/types'
import type { SetEdit } from '@/db/editSets'
import { normalize } from '@/domain/normalize'
import { personalRecords } from '@/domain/records'
import { parseReps, parseWeight, weightText } from '@/components/treino/format'

export interface HistoryExerciseChanges {
  edits: SetEdit[]
  removeIds: string[]
  renameTo?: string
}

const props = defineProps<{ item: DayExercise; saving?: boolean; saveError?: string }>()
const emit = defineEmits<{
  save: [payload: HistoryExerciseChanges]
  cancel: []
  'delete-exercise': []
  'dirty-change': [dirty: boolean]
}>()

interface Row {
  id: string
  setNumber: number
  origReps: number
  origWeight: number
  reps: string
  weight: string
  removed: boolean
  repsError: string
  weightError: string
}

const rows = ref<Row[]>(
  props.item.sets.map((s) => ({
    id: s.id,
    setNumber: s.setNumber,
    origReps: s.reps,
    origWeight: s.weightKg,
    reps: String(s.reps),
    weight: weightText(s.weightKg),
    removed: false,
    repsError: '',
    weightError: '',
  })),
)

const name = ref(props.item.exercise.name)
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const nameError = ref('')
const cleanName = computed(() => name.value.trim().replace(/\s+/g, ' '))
const renamed = computed(() => name.value !== props.item.exercise.name
  && cleanName.value !== props.item.exercise.name)
const recordId = ref<string | null>(null)
let editorOpen = true

async function markRecord() {
  // The RP is the exercise's best set over the whole history, not only this day.
  const facts = (await records([props.item.exercise.id]))
    .map((r) => ({
      id: r.setId,
      exerciseId: r.exerciseId,
      date: r.date,
      createdAt: '',
      reps: r.reps,
      weightKg: r.weightKg,
    }))
  const best = personalRecords(facts).get(props.item.exercise.id)
  // Local sets have no `createdAt`: on a tie inside this slot, the earliest set holds the record.
  const inSlot = best !== undefined && props.item.sets.some((s) => s.id === best.id)
  const tied = inSlot && props.item.sets.find((s) => s.weightKg === best.weightKg && s.reps === best.reps)
  if (editorOpen) recordId.value = tied ? tied.id : (best?.id ?? null)
}

onMounted(() => {
  // The optional badge can be omitted if local storage is closed or unavailable.
  void markRecord().catch(() => undefined)
})
onBeforeUnmount(() => { editorOpen = false })

const isChanged = (r: Row): boolean =>
  r.removed || r.reps.trim() !== String(r.origReps) || r.weight.trim() !== weightText(r.origWeight)
const dirty = computed(() => renamed.value || rows.value.some(isChanged))
const fieldset = useTemplateRef<HTMLFieldSetElement>('fieldset')

function onInput(): void {
  nameError.value = ''
  emit('dirty-change', dirty.value)
}

function onFocus(event: FocusEvent): void {
  ;(event.target as HTMLElement | null)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
}

function remove(row: Row): void {
  row.removed = true
  row.repsError = row.weightError = ''
  onInput()
}

function undoRemove(row: Row): void {
  row.removed = false
  onInput()
}

async function save(): Promise<void> {
  const renameTo = renamed.value && rows.value.some((row) => !row.removed) ? cleanName.value : undefined
  if (renameTo !== undefined) {
    const normalized = normalize(renameTo)
    if (!normalized || renameTo.length > 80 || normalized.length > 80) {
      nameError.value = 'Informe um nome válido de até 80 caracteres.'
      nameField.value?.focus()
      return
    }
  }
  const edits: SetEdit[] = []
  let valid = true
  for (const row of rows.value) {
    row.repsError = row.weightError = ''
    if (row.removed) continue
    const reps = parseReps(row.reps)
    const weightKg = parseWeight(row.weight)
    if (reps === null) row.repsError = 'Informe as repetições (1 a 999).'
    if (weightKg === null) row.weightError = 'Informe a carga em kg (0 a 999,99).'
    if (reps === null || weightKg === null) {
      valid = false
      continue
    }
    if (reps !== row.origReps || weightKg !== row.origWeight) {
      edits.push({ id: row.id, reps, weightKg })
    }
  }
  if (!valid) {
    await nextTick()
    fieldset.value?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus()
    return
  }
  emit('save', {
    edits,
    removeIds: rows.value.filter((r) => r.removed).map((r) => r.id),
    ...(renameTo !== undefined ? { renameTo } : {}),
  })
}
</script>

<template>
  <fieldset ref="fieldset" class="editor" :disabled="saving">
    <legend class="editor__legend">{{ item.exercise.name }}</legend>
    <label class="editor__name">
      Nome do exercício
      <input
        ref="nameField" v-model="name" class="editor__input editor__input--name" maxlength="80"
        autocomplete="off" :aria-invalid="nameError !== ''" @focus="onFocus" @input="onInput"
      >
    </label>
    <p v-if="nameError" class="editor__error" role="alert">{{ nameError }}</p>
    <p v-else-if="renamed && normalize(cleanName) === item.exercise.nameNorm" class="editor__name-hint">
      A grafia do nome cadastrado muda em todos os treinos que usam este exercício.
    </p>
    <div v-for="row in rows" :key="row.id" class="editor__row">
      <template v-if="!row.removed">
        <div class="editor__line">
          <span class="editor__number">{{ row.setNumber }}</span>
          <label class="editor__field">
            <input
              v-model="row.reps"
              class="editor__input"
              inputmode="numeric"
              :aria-label="`Repetições da série ${row.setNumber}`"
              :aria-invalid="row.repsError !== ''"
              @focus="onFocus"
              @input="onInput"
            >
            <span class="editor__unit">reps</span>
          </label>
          <label class="editor__field">
            <input
              v-model="row.weight"
              class="editor__input"
              inputmode="decimal"
              :aria-label="`Carga da série ${row.setNumber} em kg`"
              :aria-invalid="row.weightError !== ''"
              @focus="onFocus"
              @input="onInput"
            >
            <span class="editor__unit">kg</span>
          </label>
          <span v-if="row.id === recordId" class="editor__pr">
            <span aria-hidden="true">🏆</span> RP atual
          </span>
          <button
            type="button"
            class="editor__icon"
            :aria-label="`Remover série ${row.setNumber}`"
            @click="remove(row)"
          >
            ✕
          </button>
        </div>
        <p v-if="row.repsError" class="editor__error" role="alert">{{ row.repsError }}</p>
        <p v-if="row.weightError" class="editor__error" role="alert">{{ row.weightError }}</p>
      </template>
      <div v-else class="editor__line">
        <span class="editor__number">{{ row.setNumber }}</span>
        <s class="editor__struck">{{ row.origReps }} reps {{ weightText(row.origWeight) }} kg</s>
        <button type="button" class="editor__link" @click="undoRemove(row)">Desfazer</button>
      </div>
    </div>

    <p v-if="saveError" class="editor__error" role="alert">{{ saveError }}</p>

    <button type="button" class="editor__danger" @click="emit('delete-exercise')">
      Apagar exercício deste dia
    </button>
    <div class="editor__actions">
      <button type="button" class="editor__btn" @click="emit('cancel')">Cancelar</button>
      <button
        type="button"
        class="editor__btn editor__btn--primary"
        :disabled="!dirty || saving"
        @click="save"
      >
        Salvar
      </button>
    </div>
  </fieldset>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.editor__legend {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.editor__line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
}

.editor__number {
  flex: none;
  width: 18px;
  color: var(--muted);
  font-size: 14px;
  text-align: center;
}

.editor__field {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.editor__input {
  width: 56px;
  min-height: 44px;
  padding: 0 8px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-sm);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  text-align: center;
}

.editor__name {
  display: grid;
  gap: 4px;
  color: var(--muted);
  font-size: 13px;
}

.editor__input--name {
  box-sizing: border-box;
  width: 100%;
  color: var(--text);
  font-size: 16px;
  text-align: left;
}

.editor__name-hint {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}

.editor__input[aria-invalid='true'] {
  border-color: var(--danger);
}

.editor__unit {
  color: var(--muted);
  font-size: 13px;
}

.editor__pr {
  flex: 1;
  min-width: 0;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}

.editor__icon {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  margin-left: auto;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}

.editor__struck {
  flex: 1;
  color: var(--muted);
  font-size: 14px;
}

.editor__link {
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.editor__error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
}

.editor__danger {
  min-height: 44px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--danger);
  font: inherit;
  cursor: pointer;
}

.editor__actions {
  display: flex;
  gap: 8px;
}

.editor__btn {
  flex: 1;
  min-height: 48px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.editor__btn--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}

.editor__btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
