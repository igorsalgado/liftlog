<script setup lang="ts">
import { liveQuery, type Subscription } from 'dexie'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import PerformanceSection from '@/components/rp/PerformanceSection.vue'
import RpCategoryCard from '@/components/rp/RpCategoryCard.vue'
import { loadCategoryRecords, toCategoryRecords } from '@/components/rp/loadRecords'
import { useInitialPull } from '@/composables/useInitialPull'
import type { CategoryRecords } from '@/domain/records'

// Start with the 5 empty categories so the layout never jumps while Dexie loads.
const groups = ref<CategoryRecords[]>(toCategoryRecords([]))
const failed = ref(false)
const initialPull = useInitialPull()
let sub: Subscription | undefined

onMounted(() => {
  sub = liveQuery(loadCategoryRecords).subscribe({
    next: (result) => {
      groups.value = result
      failed.value = false
    },
    error: () => (failed.value = true),
  })
})
onBeforeUnmount(() => sub?.unsubscribe())
</script>

<template>
  <main>
    <PageHeader title="Recordes pessoais" subtitle="Maior carga de cada exercício" />
    <p v-if="failed" class="rp-message" role="alert">Não foi possível ler os recordes salvos.</p>
    <p v-if="initialPull && groups.every((group) => group.items.length === 0)" class="rp-message" role="status">
      Sincronizando seus treinos…
    </p>
    <template v-else>
      <PerformanceSection />
      <RpCategoryCard v-for="group in groups" :key="group.category" :group="group" />
    </template>
  </main>
</template>

<style scoped>
.rp-message {
  margin: 0 16px 12px;
  font-size: 14px;
  color: var(--muted);
}
</style>
