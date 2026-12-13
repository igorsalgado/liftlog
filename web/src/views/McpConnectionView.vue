<script setup lang="ts">
import { Button as VanButton } from 'vant'
import 'vant/es/button/style'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, requestJson } from '@/api/client'
import { listWorkoutPlans } from '@/api/workoutPlans'
import PageHeader from '@/components/PageHeader.vue'
import ConnectionStatus from '@/components/integrations/ConnectionStatus.vue'
import { useAuthStore } from '@/stores/auth'

interface Connection {
  connected: boolean
  scopes: string[]
  drafts_requested?: boolean
  client_name?: string | null
  callback_host?: string
}

const route = useRoute()
const auth = useAuthStore()
const pedido = computed(() => typeof route.query.pedido === 'string' ? route.query.pedido : undefined)
const connection = ref<Connection>()
const loading = ref(true)
const busy = ref(false)
const allowDrafts = ref(false)
const message = ref('')
const lastReceived = ref<string | null>()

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
  lastReceived.value = undefined
  allowDrafts.value = false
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

watch([pedido, () => auth.user?.id], async ([request, userId], _, onCleanup) => {
  if (request || !userId) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const plans = await listWorkoutPlans(userId, controller.signal)
    if (!controller.signal.aborted) {
      lastReceived.value = plans.reduce<string | null>((latest, plan) =>
        latest === null || plan.created_at > latest ? plan.created_at : latest, null)
    }
  } catch {
    // The connection status remains available while loading suggestions fails.
  }
}, { immediate: true })

async function decide(approve: boolean) {
  if (!pedido.value || !connection.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const result = await requestJson<{ redirect_url: string }>('/mcp/connection/consent', {
      method: 'POST',
      body: { request: pedido.value, approve, allow_drafts: allowDrafts.value },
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
    connection.value = { connected: false, scopes: [] }
  } catch (error) {
    message.value = describeError(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main>
    <PageHeader title="Integrações" />
    <div class="connection">
      <p v-if="loading" role="status">Carregando…</p>
      <p v-if="message" role="alert">{{ message }}</p>
      <section v-if="connection && pedido" class="card connection__card" aria-label="Pedido de acesso">
        <p class="card__label">{{ connection.client_name || 'Conector' }}</p>
        <p>{{ connection.callback_host }} quer consultar os treinos sincronizados de {{ auth.user?.email }}.</p>
        <p v-if="connection.connected">A nova conexão substitui o acesso anterior.</p>
        <label v-if="connection.drafts_requested" class="connection__option">
          <input v-model="allowDrafts" type="checkbox" :disabled="busy">
          Permitir que o conector envie rascunhos de treino
        </label>
        <van-button type="primary" block :loading="busy" @click="decide(true)">Autorizar acesso</van-button>
        <van-button plain block :disabled="busy" @click="decide(false)">Recusar</van-button>
      </section>
      <ConnectionStatus
        v-else-if="connection" :connected="connection.connected" :scopes="connection.scopes"
        :busy="busy" :last-received="lastReceived" @revoke="revoke"
      />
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

.connection__option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
}
</style>
