<script setup lang="ts">
import { Button as VanButton, Field as VanField, Skeleton as VanSkeleton } from 'vant'
import 'vant/es/button/style'
import 'vant/es/field/style'
import 'vant/es/skeleton/style'
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { APP_NAME } from '@/config'
import { afterLogin } from '@/router'
import { loginErrorMessage, type LoginCredentials, useAuthStore } from '@/stores/auth'

interface GoogleIdApi {
  initialize(config: { client_id: string; callback: (response: { credential: string }) => void }): void
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } }
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client'
const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
/** Hidden dev escape hatch: no Google client, dev build and `/login?dev` (backend flag DEV_LOGIN_ENABLED). */
const route = useRoute()
const devLogin = computed(() => !clientId && import.meta.env.DEV && route.query.dev !== undefined)

const auth = useAuthStore()
const router = useRouter()

const error = ref('')
const busy = ref(false)
const gisState = ref<'loading' | 'ready' | 'failed'>('loading')
const googleButton = ref<HTMLElement | null>(null)
const devEmail = ref('dev@example.com')

async function submit(credentials: LoginCredentials) {
  error.value = ''
  busy.value = true
  try {
    await auth.login(credentials)
    await router.replace(afterLogin(route.query.pedido))
  } catch (err) {
    error.value = loginErrorMessage(err)
  } finally {
    busy.value = false
  }
}

function loadGis(): Promise<GoogleIdApi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GIS_SRC
    script.async = true
    script.defer = true
    script.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('gis'))
    script.onerror = () => reject(new Error('gis'))
    document.head.appendChild(script)
  })
}

async function setupGoogle() {
  gisState.value = 'loading'
  error.value = ''
  try {
    const gis = await loadGis()
    gis.initialize({
      client_id: clientId,
      callback: (response) => void submit({ credential: response.credential }),
    })
    gisState.value = 'ready'
    // Measure after v-show reveals the container: a hidden one reports width 0.
    await nextTick()
    if (googleButton.value) {
      gis.renderButton(googleButton.value, {
        theme: 'filled_black',
        size: 'large',
        text: 'signin_with',
        // GIS accepts 200 to 400 px; never wider than the card.
        width: Math.max(200, Math.min(Math.floor(googleButton.value.clientWidth), 400)),
        locale: 'pt-BR',
      })
    }
  } catch {
    gisState.value = 'failed'
    error.value = 'Não foi possível carregar o login do Google.'
  }
}

onMounted(() => {
  if (clientId) void setupGoogle()
})
</script>

<template>
  <main class="login">
    <section class="login__hero">
      <img class="login__icon" src="/icon.svg" alt="" width="88" height="88">
      <h1 class="login__title">{{ APP_NAME }}</h1>
      <p class="login__tagline">Registre seus treinos em poucos toques, mesmo sem internet.</p>
    </section>

    <section class="login__actions">
      <p v-if="error" class="login__error" role="alert">{{ error }}</p>

      <form v-if="devLogin" class="login__dev" @submit.prevent="submit({ devEmail: devEmail.trim() })">
        <van-field
          v-model="devEmail"
          type="email"
          name="email"
          label="E-mail"
          placeholder="voce@exemplo.com"
          autocomplete="email"
          required
        />
        <van-button type="primary" block native-type="submit" :loading="busy" :disabled="!devEmail.trim()">
          Entrar (desenvolvimento)
        </van-button>
      </form>

      <template v-else-if="clientId">
        <van-skeleton v-if="gisState === 'loading'" class="login__skeleton" :row="1" row-width="100%" />
        <div v-show="gisState === 'ready'" ref="googleButton" class="login__google" />
        <van-button v-if="gisState === 'failed'" block plain @click="setupGoogle">Tentar de novo</van-button>
      </template>

      <template v-else>
        <van-button block plain disabled>Entrar com Google</van-button>
        <p class="login__error" role="alert">Login indisponível: Google não configurado.</p>
      </template>

      <p class="login__legal">
        <a href="/privacidade">Política de privacidade</a> · <a href="/termos">Termos de serviço</a>
      </p>
    </section>
  </main>
</template>

<style scoped>
.login__legal {
  margin-top: 16px;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
}

.login__legal a {
  color: var(--muted);
}

.login {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 24px 16px calc(24px + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.login__hero {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 12px;
}

.login__icon {
  width: 88px;
  height: 88px;
  border-radius: var(--radius-xl);
  box-shadow: 0 8px 32px rgb(200 242 90 / 0.18);
}

.login__title {
  margin: 8px 0 0;
  font-size: 32px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.login__tagline {
  margin: 0;
  max-width: 280px;
  color: var(--muted);
  font-size: 16px;
  line-height: 1.5;
}

.login__actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  background: var(--surface);
}

.login__dev {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.login__google {
  display: flex;
  justify-content: center;
  min-height: 44px;
  overflow: hidden;
  border-radius: var(--radius-md);
  /* The GIS iframe is a light document: matching its color scheme keeps its backdrop transparent. */
  color-scheme: light;
}

.login__skeleton {
  padding: 0;
}

.login__error {
  margin: 0;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--surface);
  border: 1px solid var(--border);
  text-align: center;
}
</style>
