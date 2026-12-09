<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ pending: number; online: boolean; initialPull?: boolean }>()

const label = computed(() => {
  if (!props.online) return 'Offline'
  if (props.initialPull) return 'Sincronizando seus treinos…'
  if (props.pending === 0) return 'Salvo'
  return props.pending === 1 ? '1 pendente' : `${props.pending} pendentes`
})
</script>

<template>
  <span class="sync-chip" :class="{ 'sync-chip--warn': !online || pending > 0 }" role="status">
    {{ label }}
  </span>
</template>

<style scoped>
.sync-chip {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.sync-chip--warn {
  color: var(--text);
}
</style>
