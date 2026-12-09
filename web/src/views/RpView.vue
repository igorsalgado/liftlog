<script setup lang="ts">
import { onMounted, ref } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import PerformanceSection from '@/components/rp/PerformanceSection.vue'
import RpCategoryCard from '@/components/rp/RpCategoryCard.vue'
import { loadCategoryRecords, toCategoryRecords } from '@/components/rp/loadRecords'
import type { CategoryRecords } from '@/domain/records'

// Start with the 5 empty categories so the layout never jumps while Dexie loads.
const groups = ref<CategoryRecords[]>(toCategoryRecords([]))
const failed = ref(false)

onMounted(async () => {
  try {
    groups.value = await loadCategoryRecords()
  } catch {
    failed.value = true
  }
})
</script>

<template>
  <main>
    <PageHeader title="Recordes pessoais" subtitle="Maior carga de cada exercício" />
    <p v-if="failed" class="rp-error" role="alert">Não foi possível ler os recordes salvos.</p>
    <PerformanceSection />
    <RpCategoryCard v-for="group in groups" :key="group.category" :group="group" />
  </main>
</template>

<style scoped>
.rp-error {
  margin: 0 16px 12px;
  font-size: 14px;
  color: var(--muted);
}
</style>
