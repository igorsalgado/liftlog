<script setup lang="ts">
import { Button as VanButton } from 'vant'
import 'vant/es/button/style'
import { computed } from 'vue'

const props = defineProps<{ connected: boolean; scopes: string[]; busy: boolean; lastReceived?: string | null }>()
const emit = defineEmits<{ revoke: [] }>()
const canRead = computed(() => props.scopes.includes('workouts:read'))
const canSend = computed(() => props.scopes.includes('workout_drafts:write'))
const lastSuggestion = computed(() => props.lastReceived
  ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(props.lastReceived))
  : 'Nenhuma recebida')
</script>

<template>
  <section class="card connection-status" aria-label="Estado do conector">
    <header>
      <h2>Conector LiftLog</h2>
      <p role="status">{{ connected ? 'Conectado' : 'Desconectado' }}</p>
    </header>
    <dl v-if="connected || lastReceived" class="connection-status__details">
      <div v-if="connected">
        <dt>Consultar histórico</dt><dd>{{ canRead ? 'Permitido' : 'Acesso não concedido' }}</dd>
      </div>
      <div v-if="connected">
        <dt>Enviar sugestões</dt><dd>{{ canSend ? 'Permitido' : 'Acesso não concedido' }}</dd>
      </div>
      <div v-if="lastReceived !== undefined">
        <dt>Última sugestão</dt><dd>{{ lastSuggestion }}</dd>
      </div>
    </dl>
    <p v-if="connected && !canSend" class="connection-status__hint">
      Para receber sugestões, reconecte o LiftLog pelo seu cliente e autorize o envio de rascunhos.
    </p>
    <van-button v-if="connected" plain block :loading="busy" @click="emit('revoke')">Revogar acesso</van-button>
  </section>
</template>

<style scoped>
.connection-status, .connection-status__details {
  display: grid;
  gap: 10px;
}
.connection-status header, .connection-status__details > div {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.connection-status h2 {
  font-size: 16px;
}
.connection-status h2, .connection-status p, .connection-status dd, .connection-status dl {
  margin: 0;
}
.connection-status header p, .connection-status dd, .connection-status__hint {
  color: var(--muted);
}
.connection-status__details > div {
  padding-top: 8px;
  border-top: 1px solid var(--border);
}
.connection-status__hint {
  font-size: 14px;
}
</style>
