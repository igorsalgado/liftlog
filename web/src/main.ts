import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { APP_NAME } from './config'
import { createAppRouter } from './router'
import './styles/tokens.css'
import { registerPwaInstallListeners } from './composables/usePwaInstall'

document.title = APP_NAME
registerPwaInstallListeners()

createApp(App)
  .use(createPinia())
  .use(createAppRouter(undefined, { auth: true }))
  .mount('#app')
