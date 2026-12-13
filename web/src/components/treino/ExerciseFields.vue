<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { ExerciseRecord } from '@/db/types'
import { CATEGORIES, categoryTitle, type Category } from '@/domain/categories'
import { normalize } from '@/domain/normalize'

const props = defineProps<{ exercises: ExerciseRecord[]; taken?: ReadonlySet<string> }>()
const emit = defineEmits<{ pick: [ExerciseRecord] }>()
const name = defineModel<string>('name', { required: true })
const category = defineModel<Category>('category', { required: true })
const fields = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const open = ref(false)
const active = ref(-1)
const uid = useId()
const listId = `${uid}-history`

const query = computed(() => normalize(name.value))
const suggestions = computed(() => props.exercises.filter((exercise) =>
  exercise.category === category.value && !props.taken?.has(exercise.nameNorm)
  && exercise.nameNorm.includes(query.value),
).slice(0, 6))
const expanded = computed(() => open.value && Boolean(suggestions.value.length))
const optionId = (index: number) => `${listId}-${index}`

watch([category, query, suggestions], () => { active.value = -1 })

function close() {
  open.value = false
  active.value = -1
}

function onOutsideClick(event: MouseEvent) {
  // Removing the in-flow list on blur can move the tapped button before its click fires.
  if (event.target instanceof Node && !fields.value?.contains(event.target)) close()
}

onMounted(() => document.addEventListener('click', onOutsideClick))
onBeforeUnmount(() => document.removeEventListener('click', onOutsideClick))

function pick(exercise: ExerciseRecord) {
  close()
  emit('pick', exercise)
}

async function navigate(event: KeyboardEvent) {
  if (!suggestions.value.length) return
  event.preventDefault()
  open.value = true
  const direction = event.key === 'ArrowDown' ? 1 : -1
  const { length } = suggestions.value
  active.value = active.value < 0 && direction < 0 ? length - 1 : (active.value + direction + length) % length
  await nextTick()
  document.getElementById(optionId(active.value))?.scrollIntoView?.({ block: 'nearest' })
}

function acceptActive(event: KeyboardEvent) {
  const item = suggestions.value[active.value]
  if (!expanded.value || !item) return
  event.preventDefault()
  pick(item)
}

defineExpose({ focusName: () => input.value?.focus() })
</script>

<template>
  <div ref="fields" class="fields" @keydown.tab="close">
    <label :for="`${uid}-category`">Categoria</label>
    <select :id="`${uid}-category`" v-model="category" class="fields__select" @change="open = true">
      <option v-for="option in CATEGORIES" :key="option" :value="option">{{ categoryTitle(option) }}</option>
    </select>

    <label :for="`${uid}-name`">Exercício</label>
    <input
      :id="`${uid}-name`" ref="input" v-model="name"
      type="text" autocomplete="off" enterkeyhint="done" maxlength="80"
      placeholder="Digite o nome" role="combobox" aria-autocomplete="list"
      :aria-expanded="expanded" :aria-controls="listId"
      :aria-activedescendant="expanded && active >= 0 ? optionId(active) : undefined"
      @focus="open = true" @input="open = true" @keydown.down="navigate" @keydown.up="navigate"
      @keydown.enter="acceptActive" @keydown.esc="close"
    >
    <ul v-show="expanded" :id="listId" class="fields__list" role="listbox" :aria-label="`Histórico de ${categoryTitle(category)}`">
      <li v-for="(exercise, index) in suggestions" :key="exercise.id" role="presentation">
        <button
          :id="optionId(index)" type="button" role="option" :aria-selected="index === active"
          tabindex="-1" @mousedown.prevent @click="pick(exercise)"
        >
          {{ exercise.name }}
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.fields {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.fields label {
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.fields label:not(:first-child) {
  margin-top: 7px;
}
.fields input, .fields select {
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  padding: 0 12px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 16px;
}
.fields .fields__select {
  padding-inline-end: 24px;
  color-scheme: dark;
}
.fields__list {
  box-sizing: border-box;
  max-height: min(176px, 25dvh);
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.fields__list li + li {
  border-top: 1px solid var(--border);
}
.fields__list button {
  width: 100%;
  min-height: 48px;
  padding: 8px 12px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.fields__list [aria-selected="true"] {
  background: var(--bg);
}
</style>
