<script setup lang="ts">
import TabIcon from '@/components/TabIcon.vue'
import { useFlash } from '@/composables/useFlash'

const { current, dismiss, runAction } = useFlash()
</script>

<template>
  <div class="flash-host">
    <div
      v-if="current"
      :key="current.id"
      class="flash"
      :class="`flash--${current.kind}`"
      :role="current.kind === 'error' ? 'alert' : 'status'"
    >
      <TabIcon v-if="current.kind === 'record'" name="trophy" :active="false" class="flash__icon" />
      <span class="flash__text">
        {{ current.message }}
        <span v-if="current.detail" class="flash__detail">{{ current.detail }}</span>
      </span>
      <button
        v-if="current.action"
        type="button"
        class="flash__button flash__button--action"
        @click="runAction"
      >
        {{ current.action.label }}
      </button>
      <button
        v-if="current.kind === 'error'"
        type="button"
        class="flash__button"
        aria-label="Fechar mensagem"
        @click="dismiss"
      >
        Fechar
      </button>
    </div>
  </div>
</template>

<style scoped>
.flash-host {
  position: fixed;
  left: 50%;
  bottom: calc(var(--tabbar-height) + var(--tabbar-lift, 0px) + env(safe-area-inset-bottom) + 12px);
  z-index: 3000;
  width: calc(100% - 32px);
  max-width: calc(var(--app-max-width) - 32px);
  transform: translateX(-50%);
  pointer-events: none;
}

.flash {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  padding: 4px 4px 4px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  box-shadow: 0 6px 16px rgb(0 0 0 / 0.45);
  pointer-events: auto;
  animation: flash-in 0.18s ease-out;
}

.flash--success,
.flash--record {
  border-color: var(--accent);
}

.flash .flash__icon {
  flex: none;
  width: 28px;
  height: 28px;
  color: var(--accent);
}

.flash__detail {
  display: block;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}

.flash--error {
  border-color: var(--danger);
}

.flash__text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.flash__button {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}

.flash__button--action {
  color: var(--accent);
}

@keyframes flash-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}
</style>
