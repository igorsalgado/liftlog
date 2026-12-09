<script setup lang="ts">
// Decorative bar (aria-hidden): the list item carries the full text.
defineProps<{ ratio: number }>()
</script>

<template>
  <div class="bar" aria-hidden="true">
    <div class="bar__fill" :style="{ width: `${Math.round(ratio * 100)}%` }" />
  </div>
</template>

<style scoped>
.bar {
  height: 10px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
}

.bar__fill {
  height: 100%;
  border-radius: var(--radius-pill);
  background: var(--accent);
  transition: width 0.3s ease;
}

@media (prefers-reduced-motion: reduce) {
  .bar__fill {
    transition: none;
  }
}
</style>
