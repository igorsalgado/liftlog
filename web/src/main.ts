import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { APP_NAME } from './config'
import { createAppRouter } from './router'
import './styles/tokens.css'

document.title = APP_NAME

createApp(App)
  .use(createPinia())
  .use(createAppRouter(undefined, { auth: true }))
  .mount('#app')
