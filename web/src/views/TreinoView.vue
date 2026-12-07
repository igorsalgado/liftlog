<script setup lang="ts">
import PageHeader from '@/components/PageHeader.vue'
</script>

<template>
  <main>
    <PageHeader title="Treino de hoje" />
    <p class="placeholder">Em breve você poderá registrar seus exercícios aqui.</p>
  </main>
</template>

<style scoped>
.placeholder {
  margin: 8px 16px;
  color: var(--muted);
}
</style>
