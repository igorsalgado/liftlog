<script setup lang="ts">
import { Popover as VanPopover, showConfirmDialog, showToast } from 'vant'
import 'vant/es/dialog/style'
import 'vant/es/popover/style'
import 'vant/es/toast/style'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

defineProps<{ title: string; subtitle?: string }>()

type MenuAction = { text: string; key: 'logout' | 'delete'; color?: string }

const router = useRouter()
const menuOpen = ref(false)
const actions: MenuAction[] = [
  { text: 'Sair', key: 'logout' },
  { text: 'Apagar conta', key: 'delete', color: '#ff6b6b' },
]

async function onSelect(action: MenuAction) {
  // Resolved lazily: screens render in tests without Pinia.
  const auth = useAuthStore()
  try {
    if (action.key === 'logout') {
      await auth.logout()
    } else {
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
      await auth.deleteAccount()
      showToast('Conta apagada.')
    }
    await router.replace('/login')
  } catch {
    showToast('Não foi possível concluir. Verifique a conexão e tente de novo.')
  }
}
</script>

<template>
  <header class="page-header">
    <div class="page-header__text">
      <h1 class="page-header__title">{{ title }}</h1>
      <p v-if="subtitle" class="page-header__subtitle">{{ subtitle }}</p>
    </div>
    <van-popover
      v-model:show="menuOpen"
      :actions="actions"
      placement="bottom-end"
      theme="dark"
      @select="onSelect"
    >
      <template #reference>
        <button type="button" class="page-header__menu" aria-label="Menu da conta">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <circle cx="12" cy="5" r="2" fill="currentColor" />
            <circle cx="12" cy="12" r="2" fill="currentColor" />
            <circle cx="12" cy="19" r="2" fill="currentColor" />
          </svg>
        </button>
      </template>
    </van-popover>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 20px 16px 8px;
}

.page-header__title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.page-header__subtitle {
  margin: 4px 0 0;
  font-size: 14px;
  color: var(--muted);
}

.page-header__menu {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin: -8px -12px 0 0;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
</style>
