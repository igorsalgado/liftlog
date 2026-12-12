<script setup lang="ts">
import { Button as VanButton, showConfirmDialog } from 'vant'
import 'vant/es/button/style'
import 'vant/es/dialog/style'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import { flash } from '@/composables/useFlash'
import { usePwaInstall } from '@/composables/usePwaInstall'
import { useAuthStore } from '@/stores/auth'
import { useSyncStore } from '@/stores/sync'

const auth = useAuthStore()
const sync = useSyncStore()
const router = useRouter()
const { canPrompt, showIosHint, install } = usePwaInstall()

const busy = ref<'logout' | 'delete' | null>(null)
const pictureFailed = ref(false)

const displayName = computed(() => auth.user?.name || auth.user?.email.split('@')[0] || 'Conta')
const initials = computed(() => {
  const parts = displayName.value.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0]![0]! + parts[parts.length - 1]![0]! : displayName.value.slice(0, 2)
  return letters.toUpperCase()
})
const showPicture = computed(() => Boolean(auth.user?.picture_url) && !pictureFailed.value)

const syncLabel = computed(() => {
  if (sync.status === 'syncing') return 'Sincronizando…'
  if (sync.pendingCount > 0) {
    return `${sync.pendingCount} ${sync.pendingCount === 1 ? 'alteração pendente' : 'alterações pendentes'}`
  }
  if (sync.lastSyncAt) {
    const date = new Date(sync.lastSyncAt)
    return `Tudo sincronizado · ${date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`
  }
  return 'Tudo sincronizado'
})

async function logout() {
  busy.value = 'logout'
  try {
    await auth.logout()
    await router.replace('/login')
  } catch {
    flash.error('Não foi possível sair. Verifique a conexão e tente de novo.')
  } finally {
    busy.value = null
  }
}

async function deleteAccount() {
  try {
    await showConfirmDialog({
      title: 'Apagar conta?',
      message: 'Todos os seus treinos serão apagados para sempre. Não dá para desfazer.',
      confirmButtonText: 'Apagar',
      confirmButtonColor: '#ff6b6b',
      cancelButtonText: 'Cancelar',
    })
  } catch {
    return // cancelled
  }
  busy.value = 'delete'
  try {
    await auth.deleteAccount()
    flash.success('Conta apagada.')
    await router.replace('/login')
  } catch {
    flash.error('Não foi possível apagar a conta. Verifique a conexão e tente de novo.')
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <main class="perfil">
    <PageHeader title="Perfil" subtitle="Sua conta e o app" />

    <div class="perfil__body">
      <section class="card perfil__user" aria-label="Conta">
        <img
          v-if="showPicture"
          class="perfil__avatar"
          :src="auth.user?.picture_url ?? ''"
          alt=""
          referrerpolicy="no-referrer"
          @error="pictureFailed = true"
        >
        <span v-else class="perfil__avatar perfil__avatar--initials" aria-hidden="true">{{ initials }}</span>
        <div class="perfil__identity">
          <p class="perfil__name">{{ displayName }}</p>
          <p class="perfil__email">{{ auth.user?.email }}</p>
        </div>
      </section>

      <section class="card" aria-label="Sincronização">
        <p class="card__label">Sincronização</p>
        <p class="perfil__sync" role="status">{{ syncLabel }}</p>
      </section>

      <section v-if="canPrompt || showIosHint" class="card" aria-label="Instalar app">
        <p class="card__label">Instalar app</p>
        <van-button v-if="canPrompt" type="primary" block @click="install">Instalar app</van-button>
        <p v-else class="perfil__hint">Toque em Compartilhar e depois em Adicionar à Tela de Início.</p>
      </section>

      <div class="perfil__actions">
        <van-button block plain to="/integracoes">
          Conector LiftLog
        </van-button>
        <van-button block plain :loading="busy === 'logout'" :disabled="busy !== null" @click="logout">
          Sair
        </van-button>
        <van-button
          block
          plain
          class="perfil__danger"
          :loading="busy === 'delete'"
          :disabled="busy !== null"
          @click="deleteAccount"
        >
          Apagar conta
        </van-button>
      </div>

      <p class="perfil__legal">
        <a href="/privacidade">Política de privacidade</a> · <a href="/termos">Termos de serviço</a>
      </p>
    </div>
  </main>
</template>

<style scoped>
.perfil__body {
  display: grid;
  gap: 12px;
  padding: 8px 16px 16px;
}

.perfil__user {
  display: flex;
  align-items: center;
  gap: 14px;
}

.perfil__avatar {
  flex: none;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  object-fit: cover;
}

.perfil__avatar--initials {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-2);
  color: var(--accent);
  font-size: 20px;
  font-weight: 700;
}

.perfil__identity {
  min-width: 0;
}

.perfil__name,
.perfil__email,
.perfil__sync,
.perfil__hint {
  margin: 0;
}

.perfil__name {
  font-size: 18px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.perfil__email {
  color: var(--muted);
  font-size: 14px;
  overflow-wrap: anywhere;
}

.perfil__sync,
.perfil__hint {
  font-size: 14px;
}

.perfil__hint {
  color: var(--muted);
}

.perfil__actions {
  display: grid;
  gap: 12px;
  margin-top: 8px;
}

.perfil__danger {
  --van-button-default-color: var(--danger);
  --van-button-plain-background: transparent;
  border-color: var(--danger);
  color: var(--danger);
}

.perfil__legal {
  margin: 8px 0 0;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
}

.perfil__legal a {
  color: var(--muted);
}
</style>
