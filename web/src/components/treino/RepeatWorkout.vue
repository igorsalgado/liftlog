<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { RepeatSource } from '@/db/repeatWorkout'
import { dayMonth } from '@/domain/dates'

const props = defineProps<{
  /** The suggested workout is first, when one is available. */
  sources: RepeatSource[]
  /** `empty`: day without items (subtitle + secondary buttons); `planner`: compact, under the bar. */
  variant: 'empty' | 'planner'
  busy: boolean
  hasOthers?: boolean
  loadOptions?: () => Promise<RepeatSource[]>
}>()
const emit = defineEmits<{ pick: [source: RepeatSource] }>()

const picking = ref(false)
const list = ref<HTMLUListElement | null>(null)
const othersButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const options = ref<RepeatSource[]>([])
const loading = ref(false)
const failed = ref(false)
let request = 0

const suggested = computed(() => props.sources[0])
const countLabel = (n: number) => `${n} ${n === 1 ? 'exercício' : 'exercícios'}`
const subtitle = computed(() =>
  suggested.value ? `${suggested.value.title} · ${countLabel(suggested.value.exercises.length)}` : '',
)
const noOtherOptions = computed(() =>
  options.value.length === 0 ||
    (options.value.length === 1 && options.value[0].workoutId === suggested.value?.workoutId),
)

async function openPicker() {
  const current = ++request
  picking.value = true
  failed.value = false
  options.value = props.sources
  if (props.loadOptions) {
    loading.value = true
    await nextTick()
    closeButton.value?.focus()
    try {
      const result = await props.loadOptions()
      if (current !== request) return
      options.value = result
    } catch {
      if (current !== request) return
      failed.value = true
    } finally {
      if (current === request) loading.value = false
    }
  }
  await nextTick()
  if (current === request) list.value?.querySelector<HTMLButtonElement>('button')?.focus()
}

async function closePicker() {
  request += 1
  loading.value = false
  picking.value = false
  await nextTick()
  othersButton.value?.focus()
}

function choose(source: RepeatSource) {
  picking.value = false
  emit('pick', source)
}
</script>

<template>
  <section v-if="suggested || hasOthers" class="repeat" :class="`repeat--${variant}`" aria-label="Repetir treino anterior">
    <button
      v-if="suggested && variant === 'empty'"
      type="button"
      class="repeat__main"
      :disabled="busy"
      @click="choose(suggested)"
    >
      <span class="repeat__title">Repetir treino de {{ dayMonth(suggested.date) }}</span>
      <span class="repeat__subtitle">{{ subtitle }}</span>
    </button>
    <button
      v-else-if="suggested"
      type="button"
      class="repeat__main repeat__main--compact"
      :disabled="busy"
      :aria-label="`Trazer do treino de ${dayMonth(suggested.date)}: ${subtitle}`"
      @click="choose(suggested)"
    >
      Trazer do treino de {{ dayMonth(suggested.date) }}
    </button>

    <button
      v-if="(hasOthers || sources.length > 1) && !picking"
      ref="othersButton"
      type="button"
      class="repeat__others"
      :disabled="busy"
      @click="openPicker"
    >
      Outros treinos
    </button>

    <div v-if="picking" class="repeat__picker" role="group" aria-label="Outros treinos" @keydown.esc="closePicker">
      <p v-if="loading" role="status">Carregando outros treinos…</p>
      <p v-if="failed" role="alert">Não foi possível carregar outros treinos.</p>
      <p v-if="!loading && !failed && noOtherOptions" role="status">Nenhum outro treino distinto.</p>
      <ul v-if="!loading" ref="list" class="repeat__list">
        <li v-for="source in options" :key="source.workoutId">
          <button type="button" class="repeat__option" @click="choose(source)">
            <span class="repeat__option-title">{{ source.title }}</span>
            <span class="repeat__option-meta">
              {{ dayMonth(source.date) }} · {{ source.exercises.length }} ex.
            </span>
          </button>
        </li>
      </ul>
      <button ref="closeButton" type="button" class="repeat__close" @click="closePicker">Fechar</button>
    </div>
  </section>
</template>

<style scoped>
.repeat {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.repeat__main,
.repeat__others,
.repeat__close {
  min-height: 54px;
  border: 1.5px dashed var(--border-input);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.repeat__main {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 8px 12px;
}

.repeat__main--compact {
  flex-direction: row;
}

.repeat__main:disabled,
.repeat__others:disabled {
  opacity: 0.6;
  cursor: default;
}

.repeat__subtitle {
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
  text-align: center;
}

.repeat__picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--surface);
}

.repeat__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.repeat__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 48px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;
}

.repeat__option-meta {
  flex: none;
  color: var(--muted);
  font-size: 12px;
}
</style>
