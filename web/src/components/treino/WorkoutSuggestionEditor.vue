<script setup lang="ts">
import type { ExerciseReview } from './workoutSuggestionFields'

const name = defineModel<string>('name', { required: true })
const rows = defineModel<ExerciseReview[]>('rows', { required: true })

function move(index: number, direction: number) {
  const neighbor = index + direction
  const copy = [...rows.value]
  if (!copy[neighbor]) return
  ;[copy[index], copy[neighbor]] = [copy[neighbor], copy[index]]
  rows.value = copy
}
</script>

<template>
  <div class="editor">
    <label>Nome do treino <input v-model="name" required maxlength="80"></label>
    <ol class="editor__list">
      <li v-for="(row, index) in rows" :key="row.item.name">
        <details class="editor__item">
          <summary>{{ row.item.name }}</summary>
          <div class="editor__body">
            <div class="editor__actions">
              <button
                type="button" :disabled="index === 0"
                :aria-label="`Subir ${row.item.name}`" @click="move(index, -1)"
              >
                Subir
              </button>
              <button
                type="button" :disabled="index === rows.length - 1"
                :aria-label="`Descer ${row.item.name}`" @click="move(index, 1)"
              >
                Descer
              </button>
              <button
                type="button" :disabled="rows.length === 1" :aria-label="`Remover ${row.item.name}`"
                @click="rows = rows.filter((_, itemIndex) => itemIndex !== index)"
              >
                Remover
              </button>
            </div>
            <label class="editor__check"><input v-model="row.enabled" type="checkbox"> Usar meta</label>
            <div v-if="row.enabled" class="editor__target">
              <label>Séries <input v-model.number="row.sets" type="number" min="1" max="10" required></label>
              <label>Reps mín. <input v-model.number="row.repsMin" type="number" min="1" max="999" required></label>
              <label>Reps máx. <input v-model.number="row.repsMax" type="number" min="1" max="999" required></label>
              <label>Carga (kg) <input v-model="row.weight" inputmode="decimal"></label>
            </div>
          </div>
        </details>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.editor, .editor__list, .editor__body, .editor__target {
  display: grid;
  gap: 8px;
}
.editor__list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.editor__item {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.editor__item summary {
  padding: 12px;
  min-height: 44px;
  box-sizing: border-box;
  cursor: pointer;
}
.editor__body {
  padding: 0 12px 12px;
}
.editor__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.editor__actions button {
  min-height: 44px;
  padding: 4px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-input);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.editor__actions button:disabled {
  opacity: .45;
  cursor: default;
}
.editor__target {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.editor label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.editor .editor__check {
  display: flex;
  min-height: 44px;
  align-items: center;
}
.editor input:not([type='checkbox']) {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 6px 8px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-md);
  background: var(--bg);
  color: var(--text);
  font: inherit;
}
</style>
