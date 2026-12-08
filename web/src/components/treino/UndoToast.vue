<script setup lang="ts">
defineProps<{ message: string }>()
defineEmits<{ undo: [] }>()
</script>

<template>
  <div class="undo-toast" role="status" aria-live="polite">
    <span>{{ message }}</span>
    <button type="button" class="undo-toast__action" @click="$emit('undo')">Desfazer</button>
  </div>
</template>

<style scoped>
.undo-toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--tabbar-height) + env(safe-area-inset-bottom) + 12px);
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: calc(100% - 32px);
  max-width: calc(var(--app-max-width) - 32px);
  padding: 4px 4px 4px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text);
  font-size: 14px;
  transform: translateX(-50%);
}

.undo-toast__action {
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
</style>
