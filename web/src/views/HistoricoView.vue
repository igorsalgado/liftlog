<script setup lang="ts">
import PageHeader from '@/components/PageHeader.vue'
</script>

<template>
  <main>
    <PageHeader title="Histórico" />
    <p class="placeholder">Seus treinos anteriores vão aparecer aqui.</p>
  </main>
</template>

<style scoped>
.placeholder {
  margin: 8px 16px;
  color: var(--muted);
}
</style>
