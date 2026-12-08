import {
  createRouter,
  createWebHistory,
  type Router,
  type RouterHistory,
  type RouteRecordRaw,
} from 'vue-router'
import { useAuthStore } from '@/stores/auth'

declare module 'vue-router' {
  interface RouteMeta {
    /** Reachable without a session; also hides the tab bar. */
    public?: boolean
  }
}

export const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true },
  },
  { path: '/', name: 'treino', component: () => import('@/views/TreinoView.vue') },
  { path: '/historico', name: 'historico', component: () => import('@/views/HistoricoView.vue') },
  { path: '/rp', name: 'rp', component: () => import('@/views/RpView.vue') },
  { path: '/exportar', name: 'exportar', component: () => import('@/views/ExportarView.vue') },
  { path: '/perfil', name: 'perfil', component: () => import('@/views/PerfilView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

/** No session → `/login`; session on `/login` → `/` (UI_SPEC "Navegação"). Needs an active Pinia. */
export function installAuthGuard(router: Router): void {
  router.beforeEach(async (to) => {
    const auth = useAuthStore()
    if (!auth.checked) {
      // Remembered session: render from Dexie now, confirm with the server in the background.
      if (await auth.hydrate()) {
        void auth.loadMe().then(() => {
          if (!auth.isAuthenticated && !router.currentRoute.value.meta.public) {
            return router.replace('/login')
          }
        })
      } else {
        await auth.loadMe()
      }
    }
    if (to.meta.public) return auth.isAuthenticated ? { path: '/' } : true
    return auth.isAuthenticated ? true : { path: '/login' }
  })
}

export interface AppRouterOptions {
  /** Install the session guard (off only in tests that render screens without a backend). */
  auth?: boolean
}

export function createAppRouter(
  history: RouterHistory = createWebHistory(),
  { auth = false }: AppRouterOptions = {},
) {
  const router = createRouter({ history, routes })
  if (auth) installAuthGuard(router)
  return router
}
