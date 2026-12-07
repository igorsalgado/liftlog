<script setup lang="ts">
export type TabIconName = 'dumbbell' | 'history' | 'trophy' | 'download'

defineProps<{ name: TabIconName; active: boolean }>()

// Stroke icons on a 24x24 grid.
const paths: Record<TabIconName, string> = {
  dumbbell: 'M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7.5V12l3 2',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H4.5a3 3 0 0 0 3.5 4M16 6h3.5a3 3 0 0 1-3.5 4M12 13v4M8.5 20h7M10 17h4',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14',
}
</script>

<template>
  <span class="tab-icon" :class="{ 'tab-icon--active': active }" aria-hidden="true">
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path :d="paths[name]" />
    </svg>
  </span>
</template>

<style scoped>
.tab-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 32px;
  border-radius: 16px;
  background: transparent;
}

.tab-icon--active {
  background: var(--surface-2);
}
</style>
