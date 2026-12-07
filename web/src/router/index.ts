import { createRouter, createWebHistory, type RouterHistory, type RouteRecordRaw } from 'vue-router'

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'treino', component: () => import('@/views/TreinoView.vue') },
  { path: '/historico', name: 'historico', component: () => import('@/views/HistoricoView.vue') },
  { path: '/rp', name: 'rp', component: () => import('@/views/RpView.vue') },
  { path: '/exportar', name: 'exportar', component: () => import('@/views/ExportarView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}
