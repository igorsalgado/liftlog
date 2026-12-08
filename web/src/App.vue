<script setup lang="ts">
import { ConfigProvider as VanConfigProvider, Tabbar as VanTabbar, TabbarItem as VanTabbarItem } from 'vant'
import 'vant/es/config-provider/style'
import 'vant/es/tabbar/style'
import 'vant/es/tabbar-item/style'
import { useRoute } from 'vue-router'
import TabIcon, { type TabIconName } from '@/components/TabIcon.vue'
import UpdatePrompt from '@/components/UpdatePrompt.vue'
import { useSessionSync } from '@/composables/useSessionSync'

const route = useRoute()
useSessionSync()

const tabs: { to: string; label: string; icon: TabIconName }[] = [
  { to: '/', label: 'Treino', icon: 'dumbbell' },
  { to: '/historico', label: 'Histórico', icon: 'history' },
  { to: '/rp', label: 'RP', icon: 'trophy' },
  { to: '/exportar', label: 'Exportar', icon: 'download' },
]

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
    <router-view />
    <van-tabbar v-if="!route.meta.public" route :border="true" safe-area-inset-bottom aria-label="Navegação principal">
      <van-tabbar-item v-for="tab in tabs" :key="tab.to" :to="tab.to" replace>
        {{ tab.label }}
        <template #icon="{ active }">
          <TabIcon :name="tab.icon" :active="active" />
        </template>
      </van-tabbar-item>
    </van-tabbar>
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
  border-top: 1px solid var(--border);
}

.van-tabbar-item {
  min-height: 44px;
}
</style>
