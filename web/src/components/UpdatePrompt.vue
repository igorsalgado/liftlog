<script setup lang="ts">
import { showConfirmDialog } from 'vant'
import 'vant/es/dialog/style'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import { watch } from 'vue'

const { needRefresh, updateServiceWorker } = useRegisterSW()

watch(needRefresh, async (show) => {
  if (!show) return
  try {
    await showConfirmDialog({
      title: 'Nova versão disponível',
      message: 'Atualize para usar a versão mais recente do app.',
      confirmButtonText: 'Atualizar',
      cancelButtonText: 'Agora não',
    })
    await updateServiceWorker(true)
  } catch {
    needRefresh.value = false
  }
})
</script>

<template>
  <span hidden />
</template>
