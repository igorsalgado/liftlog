<script setup lang="ts">
import { ConfigProvider as VanConfigProvider, Tabbar as VanTabbar, TabbarItem as VanTabbarItem } from 'vant'
import 'vant/es/config-provider/style'
import 'vant/es/tabbar/style'
import 'vant/es/tabbar-item/style'
import { computed, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import FlashMessage from '@/components/FlashMessage.vue'
import PageRefresh from '@/components/PageRefresh.vue'
import TabIcon, { type TabIconName } from '@/components/TabIcon.vue'
import UpdatePrompt from '@/components/UpdatePrompt.vue'
import { useFlash } from '@/composables/useFlash'
import { useSessionSync } from '@/composables/useSessionSync'
import { useAuthStore } from '@/stores/auth'
import { useSyncStore } from '@/stores/sync'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const sync = useSyncStore()
const flash = useFlash()
const activePage = shallowRef<{ refresh?: () => Promise<boolean | undefined> }>()
useSessionSync()

// Nothing protected renders until the first navigation (and its auth guard) has settled.
const ready = ref(false)
void router.isReady().then(() => {
  ready.value = true
})
const canRenderRoute = computed(() =>
  ready.value && (route.meta.public || !auth.checked || auth.isAuthenticated),
)
const showTabbar = computed(() => canRenderRoute.value && route.matched.length > 0 && !route.meta.public)

const tabs: { to: string; label: string; icon: TabIconName; center?: boolean }[] = [
  { to: '/historico', label: 'Histórico', icon: 'history' },
  { to: '/rp', label: 'RP', icon: 'trophy' },
  { to: '/', label: 'Treino', icon: 'dumbbell', center: true },
  { to: '/exportar', label: 'Exportar', icon: 'download' },
  { to: '/perfil', label: 'Perfil', icon: 'user' },
]

const canPullToRefresh = computed(() => auth.isAuthenticated && tabs.some((tab) => tab.to === route.path))

async function refreshPage() {
  const page = activePage.value
  try {
    const outcome = await sync.syncNow()
    if (page !== activePage.value || outcome === 'unauthorized') return
    if (outcome === 'offline') {
      flash.info('Sem conexão para atualizar.')
      return
    }
    const failed = outcome !== 'ok' || await page?.refresh?.() === false
    if (failed && page === activePage.value) flash.error('Não foi possível atualizar. Tente novamente.')
  } catch {
    if (page === activePage.value) flash.error('Não foi possível atualizar. Tente novamente.')
  }
}

const themeVars = {
  primaryColor: 'var(--accent)',
  background: 'var(--bg)',
  textColor: 'var(--text)',
  tabbarHeight: 'var(--tabbar-height)',
  tabbarBackground: 'var(--tabbar)',
  tabbarItemTextColor: 'var(--muted)',
  tabbarItemActiveColor: 'var(--accent)',
  tabbarItemActiveBackground: 'transparent',
  tabbarItemFontSize: '12px',
  tabbarItemIconSize: '22px',
}
</script>

<template>
  <van-config-provider theme="dark" :theme-vars="themeVars">
    <div v-if="!canRenderRoute" class="splash" role="status" aria-label="Carregando">
      <img src="/icon.svg" alt="" width="96" height="96">
    </div>
    <template v-else>
      <router-view v-slot="{ Component }">
        <PageRefresh v-if="canPullToRefresh" :refresh="refreshPage">
          <component :is="Component" ref="activePage" />
        </PageRefresh>
        <component :is="Component" v-else />
      </router-view>
      <van-tabbar v-if="showTabbar" route :border="false" safe-area-inset-bottom aria-label="Navegação principal">
        <van-tabbar-item
          v-for="tab in tabs"
          :key="tab.to"
          :to="tab.to"
          replace
          :class="{ 'tab-center': tab.center }"
        >
          {{ tab.label }}
          <template #icon="{ active }">
            <TabIcon :name="tab.icon" :active="active" :raised="tab.center" />
          </template>
        </van-tabbar-item>
      </van-tabbar>
    </template>
    <FlashMessage />
    <UpdatePrompt />
  </van-config-provider>
</template>

<style>
/* Keep the fixed tab bar inside the 480px column on wide screens. */
.van-tabbar {
  left: 0;
  right: 0;
  width: 100%;
  max-width: var(--app-max-width);
  margin: 0 auto;
  /* Our own top border (Vant hairline off): it paints under the raised Treino button. */
  border-top: 1px solid var(--border);
  overflow: visible;
}

.van-tabbar-item {
  min-height: 44px;
}

/* The raised Treino button pokes above the bar; its label stays on the bar. */
.van-tabbar-item.tab-center {
  overflow: visible;
  color: var(--text);
}

.splash {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  min-height: 100dvh;
  margin-bottom: calc(-1 * (var(--tabbar-height) + var(--tabbar-lift, 0px) + env(safe-area-inset-bottom)));
  background: var(--bg);
}

.splash img {
  border-radius: var(--radius-xl);
}
</style>
