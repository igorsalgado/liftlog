import {
  createRouter,
  createWebHistory,
  type Router,
  type RouterHistory,
  type RouteLocationNormalized,
  type RouteLocationRaw,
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
  { path: '/integracoes', name: 'integracoes', component: () => import('@/views/McpConnectionView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export function afterLogin(pedido: unknown): RouteLocationRaw {
  return typeof pedido === 'string' && pedido.length > 0
    ? { name: 'integracoes', query: { pedido } }
    : { path: '/' }
}

function loginRedirect(route: RouteLocationNormalized): RouteLocationRaw {
  const pedido = route.name === 'integracoes' && route.query.pedido
  return typeof pedido === 'string'
    ? { name: 'login', query: { pedido } }
    : { path: '/login' }
}

/** No session → `/login`; session on `/login` → `/` (UI_SPEC "Navegação"). Needs an active Pinia. */
export function installAuthGuard(router: Router): void {
  router.beforeEach(async (to) => {
    const auth = useAuthStore()
    if (!auth.checked) {
      // Remembered session: render from Dexie now, confirm with the server in the background.
      if (await auth.hydrate()) {
        void auth.loadMe().then(() => {
          if (!auth.isAuthenticated && !router.currentRoute.value.meta.public) {
            return router.replace(loginRedirect(router.currentRoute.value))
          }
        })
      } else {
        await auth.loadMe()
      }
    }
    if (to.meta.public) return auth.isAuthenticated ? afterLogin(to.query.pedido) : true
    return auth.isAuthenticated ? true : loginRedirect(to)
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
