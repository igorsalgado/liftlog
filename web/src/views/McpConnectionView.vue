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
      <section v-else-if="connection" class="card connection__card" aria-label="Estado do conector">
        <p role="status">{{ connection.connected ? 'Conector autorizado.' : 'Nenhum conector autorizado.' }}</p>
        <dl v-if="connection.connected" class="connection__scopes">
          <div><dt>Consultar histórico</dt><dd>{{ connection.scopes.includes('workouts:read') ? 'Permitido' : 'Acesso não concedido' }}</dd></div>
          <div><dt>Enviar rascunhos de treino</dt><dd>{{ connection.scopes.includes('workout_drafts:write') ? 'Permitido' : 'Acesso não concedido' }}</dd></div>
        </dl>
        <p v-if="connection.connected && !connection.scopes.includes('workout_drafts:write')">
          Para receber sugestões, reconecte o LiftLog pelo seu cliente e autorize o envio de rascunhos.
        </p>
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

.connection__option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
}

.connection__scopes {
  display: grid;
  gap: 10px;
  margin: 0;
}

.connection__scopes > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}

.connection__scopes dd {
  margin: 0;
  text-align: right;
  color: var(--muted);
}
</style>
