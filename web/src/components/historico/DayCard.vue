<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { showConfirmDialog } from 'vant'
import 'vant/es/dialog/style'
import { useFlash } from '@/composables/useFlash'
import {
  HistoryExerciseNameError,
  removeExerciseSets,
  restoreSets,
  SetsChangedError,
  updateExerciseSets,
  type EditResult,
} from '@/db/editSets'
import type { DayExercise, DayView } from '@/db/types'
import { currentUserId } from '@/db/treinoQueries'
import SetsEditor, { type HistoryExerciseChanges } from './SetsEditor.vue'
import { dayTitle, daySubtitle, setsLine } from './format'

const props = defineProps<{ day: DayView }>()
const emit = defineEmits<{ changed: []; editing: [active: boolean] }>()

const flash = useFlash()
const open = ref(false)
const editing = ref<number | null>(null)
const dirty = ref(false)
const saving = ref(false)
const saveError = ref('')
const pencils = new Map<number, HTMLElement>()
const title = computed(() => dayTitle(props.day))
const subtitle = computed(() => daySubtitle(props.day))
const panelId = computed(() => `day-${props.day.workout.id}`)

/** `2026-12-07` -> `07/12`. */
const shortDay = computed(() => `${props.day.workout.date.slice(8, 10)}/${props.day.workout.date.slice(5, 7)}`)

async function confirm(title: string, message: string, confirmText: string): Promise<boolean> {
  try {
    await showConfirmDialog({
      title,
      message,
      confirmButtonText: confirmText,
      cancelButtonText: 'Cancelar',
      confirmButtonColor: 'var(--danger)',
    })
    return true
  } catch {
    return false
  }
}

async function closeEditor(): Promise<void> {
  const order = editing.value
  editing.value = null
  dirty.value = false
  saveError.value = ''
  emit('editing', false)
  await nextTick()
  if (order !== null) pencils.get(order)?.focus()
}

async function openEditor(order: number): Promise<void> {
  if (editing.value === order) return
  if (editing.value !== null && dirty.value) {
    const discard = await confirm(
      'Descartar alterações?',
      'As alterações não salvas deste exercício serão perdidas.',
      'Descartar',
    )
    if (!discard) return
  }
  dirty.value = false
  saveError.value = ''
  editing.value = order
  emit('editing', true)
}

const emptiesDay = (): boolean => props.day.exercises.length === 1

async function persist(
  run: () => Promise<EditResult>,
  message: string,
): Promise<void> {
  saving.value = true
  saveError.value = ''
  try {
    const { snapshot, titleUndo } = await run()
    await closeEditor()
    emit('changed')
    flash.success(message, {
      action: {
        label: 'Desfazer',
        run: async () => {
          await restoreSets(snapshot, undefined, titleUndo)
          emit('changed')
        },
      },
    })
  } catch (error) {
    saveError.value = error instanceof SetsChangedError
      ? 'As séries mudaram durante a edição. Feche o editor e abra novamente para revisar os dados.'
      : error instanceof HistoryExerciseNameError ? error.message : 'Não foi possível salvar. Tente de novo.'
  } finally {
    saving.value = false
  }
}

async function confirmRemoveAll(item: DayExercise): Promise<boolean> {
  const count = item.sets.length
  const lines = [`${count === 1 ? 'A 1 série será removida' : `As ${count} séries serão removidas`}.`]
  if (emptiesDay()) lines.push(`O treino de ${shortDay.value} deixará de aparecer no Histórico.`)
  return confirm(`Apagar ${item.exercise.name} de ${shortDay.value}?`, lines.join(' '), 'Apagar')
}

function removedMessage(item: DayExercise): string {
  return emptiesDay()
    ? `Treino de ${shortDay.value} removido do histórico.`
    : `${item.exercise.name} removido de ${shortDay.value}.`
}

async function onSave(
  item: DayExercise,
  payload: HistoryExerciseChanges,
): Promise<void> {
  const removesAll = payload.removeIds.length >= item.sets.length
  if (removesAll && !(await confirmRemoveAll(item))) return
  const message = removesAll
    ? removedMessage(item)
    : payload.renameTo !== undefined
      ? 'Nome do exercício atualizado.'
      : payload.removeIds.length > 0
        ? 'Série removida.'
        : `Séries de ${item.exercise.name} atualizadas.`
  await persist(
    async () =>
      updateExerciseSets({
        workoutId: props.day.workout.id,
        exerciseOrder: item.exerciseOrder,
        edits: payload.edits,
        removeIds: payload.removeIds,
        expected: item.sets,
        rename: payload.renameTo === undefined
          ? undefined : { owner: await currentUserId(), name: payload.renameTo },
      }),
    message,
  )
}

async function onDeleteExercise(item: DayExercise): Promise<void> {
  if (!(await confirmRemoveAll(item))) return
  await persist(
    async () => ({
      snapshot: await removeExerciseSets(props.day.workout.id, item.exerciseOrder, undefined, item.sets),
      emptied: true,
    }),
    removedMessage(item),
  )
}

function setPencil(order: number, el: unknown): void {
  if (el instanceof HTMLElement) pencils.set(order, el)
  else pencils.delete(order)
}
</script>

<template>
  <article class="day">
    <button
      type="button"
      class="day__head"
      :aria-expanded="open"
      :aria-controls="panelId"
      @click="open = !open"
    >
      <span class="day__text">
        <span class="day__title">{{ title }}</span>
        <span class="day__subtitle">{{ subtitle }}</span>
      </span>
      <svg
        class="day__chevron"
        :class="{ 'day__chevron--open': open }"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
      >
        <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    </button>
    <ul v-if="open" :id="panelId" class="day__exercises">
      <li v-for="item in day.exercises" :key="item.exerciseOrder" class="day__exercise">
        <SetsEditor
          v-if="editing === item.exerciseOrder"
          :item="item"
          :saving="saving"
          :save-error="saveError"
          @dirty-change="dirty = $event"
          @cancel="closeEditor"
          @save="onSave(item, $event)"
          @delete-exercise="onDeleteExercise(item)"
        />
        <template v-else>
          <div class="day__row">
            <span class="day__name">{{ item.exercise.name }}</span>
            <button
              :ref="(el) => setPencil(item.exerciseOrder, el)"
              type="button"
              class="day__edit"
              :aria-label="`Editar exercício ${item.exercise.name}`"
              @click="openEditor(item.exerciseOrder)"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path
                  d="M4 20h4l10-10-4-4L4 16v4zM14 6l4 4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
          <span class="day__sets">{{ setsLine(item.sets) }}</span>
        </template>
      </li>
    </ul>
  </article>
</template>

<style scoped>
.day {
  margin: 0 16px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.day__head {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 14px 16px;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.day__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}

.day__title {
  font-size: 16px;
  font-weight: 600;
}

.day__subtitle {
  font-size: 13px;
  color: var(--muted);
}

.day__chevron {
  flex: none;
  color: var(--muted);
  transition: transform 0.15s;
}

.day__chevron--open {
  transform: rotate(90deg);
}

.day__exercises {
  margin: 0;
  padding: 0 16px 8px;
  list-style: none;
}

.day__exercise {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
}

.day__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.day__edit {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin: -8px 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.day__name {
  font-size: 15px;
  font-weight: 600;
}

.day__sets {
  font-size: 14px;
  color: var(--muted);
}
</style>
