<script setup lang="ts">
import { Button as VanButton } from 'vant'
import 'vant/es/button/style'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, requestJson } from '@/api/client'
import PageHeader from '@/components/PageHeader.vue'
import { useAuthStore } from '@/stores/auth'

interface Connection {
  connected: boolean
  client_name?: string | null
  callback_host?: string
}

const route = useRoute()
const auth = useAuthStore()
const pedido = computed(() => typeof route.query.pedido === 'string' ? route.query.pedido : undefined)
const connection = ref<Connection>()
const loading = ref(true)
const busy = ref(false)
const message = ref('')

function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'O conector está desativado neste ambiente.'
    if (error.status === 401) return 'Sua sessão expirou. Entre novamente para continuar.'
    return error.detail
  }
  return 'Não foi possível acessar o conector. Tente novamente.'
}

watch([pedido, () => auth.user?.id], async ([request, expectedUser], _, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  connection.value = undefined
  message.value = ''
  loading.value = true
  try {
    const result = await requestJson<Connection>('/mcp/connection', {
      query: { request }, expectedUser, signal: controller.signal,
    })
    if (!controller.signal.aborted) connection.value = result
  } catch (error) {
    if (!controller.signal.aborted) message.value = describeError(error)
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })

async function decide(approve: boolean) {
  if (!pedido.value || !connection.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const result = await requestJson<{ redirect_url: string }>('/mcp/connection/consent', {
      method: 'POST',
      body: { request: pedido.value, approve },
      expectedUser: auth.user?.id,
    })
    window.location.assign(result.redirect_url)
  } catch (error) {
    message.value = describeError(error)
    busy.value = false
  }
}

async function revoke() {
  busy.value = true
  message.value = ''
  try {
    await requestJson('/mcp/connection', { method: 'DELETE', expectedUser: auth.user?.id })
    connection.value = { connected: false }
  } catch (error) {
    message.value = describeError(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main>
    <PageHeader title="Conector LiftLog" subtitle="Acesso de leitura aos treinos" />
    <div class="connection">
      <p v-if="loading" role="status">Carregando…</p>
      <p v-if="message" role="alert">{{ message }}</p>
      <section v-if="connection && pedido" class="card connection__card" aria-label="Pedido de acesso">
        <p class="card__label">{{ connection.client_name || 'Conector' }}</p>
        <p>{{ connection.callback_host }} quer consultar os treinos sincronizados de {{ auth.user?.email }}.</p>
        <p v-if="connection.connected">A nova conexão substitui o acesso anterior.</p>
        <van-button type="primary" block :loading="busy" @click="decide(true)">Autorizar leitura</van-button>
        <van-button plain block :disabled="busy" @click="decide(false)">Recusar</van-button>
      </section>
      <section v-else-if="connection" class="card connection__card" aria-label="Estado do conector">
        <p role="status">{{ connection.connected ? 'Conector autorizado.' : 'Nenhum conector autorizado.' }}</p>
        <van-button v-if="connection.connected" plain block :loading="busy" @click="revoke">
          Revogar acesso
        </van-button>
      </section>
    </div>
  </main>
</template>

<style scoped>
.connection {
  padding: 8px 16px 16px;
}

.connection__card {
  display: grid;
  gap: 12px;
  overflow-wrap: anywhere;
}

.connection__card p {
  margin: 0;
}
</style>
