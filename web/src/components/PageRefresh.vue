<script setup lang="ts">
import { Loading as VanLoading, PullRefresh as VanPullRefresh } from 'vant'
import 'vant/es/pull-refresh/style'
import { ref } from 'vue'

const props = defineProps<{ refresh: () => Promise<void> }>()
const loading = ref(false)
let ignoreGesture = false

function startGesture(event: TouchEvent) {
  const target = event.target
  ignoreGesture = window.scrollY > 0 || event.touches.length !== 1
    || (target instanceof Element && Boolean(
      target.closest('input, select, textarea, [contenteditable], [role="listbox"], pre'),
    ))
}

function checkGesture(event: TouchEvent) {
  if (ignoreGesture || event.touches.length !== 1) event.stopPropagation()
}

async function runRefresh() {
  try {
    await props.refresh()
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <van-pull-refresh
    v-model="loading"
    class="page-refresh"
    pulling-text="Puxe para atualizar"
    loosing-text="Solte para atualizar"
    @refresh="runRefresh"
  >
    <template #loading>
      <van-loading size="18px" role="status">Atualizando…</van-loading>
    </template>
    <div class="page-refresh__content" @touchstart.passive="startGesture" @touchmove.passive="checkGesture">
      <slot />
    </div>
  </van-pull-refresh>
</template>

<style scoped>
:global(html:has(.page-refresh)) {
  overscroll-behavior-y: none;
}

.page-refresh {
  --van-pull-refresh-head-text-color: var(--muted);
}

.page-refresh__content {
  min-height: calc(100dvh - var(--tabbar-height) - var(--tabbar-lift, 0px) - env(safe-area-inset-bottom));
}
</style>
