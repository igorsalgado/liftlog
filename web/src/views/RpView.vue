<script setup lang="ts">
import PageHeader from '@/components/PageHeader.vue'
</script>

<template>
  <main>
    <PageHeader title="Recordes pessoais" subtitle="Maior carga de cada exercício" />
    <p class="placeholder">Seus recordes vão aparecer aqui depois dos primeiros treinos.</p>
  </main>
</template>

<style scoped>
.placeholder {
  margin: 8px 16px;
  color: var(--muted);
}
</style>
