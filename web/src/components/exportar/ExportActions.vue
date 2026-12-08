<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { flash } from '@/composables/useFlash'
import { copyMarkdown, downloadMarkdown, shareMarkdown } from './share'

const props = defineProps<{ markdown: string; filename: string; disabled?: boolean }>()

const copied = ref(false)
const status = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined

async function onShare(): Promise<void> {
  status.value = ''
  try {
    const result = await shareMarkdown(props.markdown, props.filename)
    if (result === 'unsupported') {
      status.value = 'Este navegador não compartilha. Use Copiar ou Baixar .md.'
    }
  } catch {
    status.value = 'Não foi possível compartilhar.'
    flash.error(status.value)
  }
}

async function onCopy(): Promise<void> {
  status.value = ''
  try {
    await copyMarkdown(props.markdown)
  } catch {
    status.value = 'Não foi possível copiar.'
    flash.error(status.value)
    return
  }
  flash.success('Treino copiado.')
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 2000)
}

function onDownload(): void {
  status.value = ''
  downloadMarkdown(props.markdown, props.filename)
  flash.success('Arquivo .md baixado.')
}

onBeforeUnmount(() => clearTimeout(copiedTimer))
</script>

<template>
  <div class="actions">
    <button
      type="button"
      class="actions__button actions__button--primary"
      data-testid="export-share"
      :disabled="disabled"
      @click="onShare"
    >
      Compartilhar
    </button>
    <div class="actions__row">
      <button
        type="button"
        class="actions__button"
        data-testid="export-copy"
        :disabled="disabled"
        @click="onCopy"
      >
        {{ copied ? 'Copiado' : 'Copiar' }}
      </button>
      <button
        type="button"
        class="actions__button"
        data-testid="export-download"
        :disabled="disabled"
        @click="onDownload"
      >
        Baixar .md
      </button>
    </div>
    <p class="actions__status" role="status" aria-live="polite">{{ status }}</p>
  </div>
</template>

<style scoped>
.actions {
  display: grid;
  gap: 8px;
}

.actions__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.actions__button {
  min-height: 48px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-input);
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

.actions__button--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}

.actions__button:disabled {
  opacity: 0.5;
  cursor: default;
}

.actions__status {
  min-height: 1em;
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
</style>
