# Deploy e configuração

## 1. [HUMANO] Google Cloud — login

1. Criar projeto no Google Cloud Console.
2. Tela de consentimento OAuth: tipo **Externo**, nome do app, e-mail de suporte, escopos `openid`, `email`, `profile`, links da política de privacidade e dos termos.
3. Credenciais → **ID do cliente OAuth** → tipo **Aplicativo da Web**. Origens JavaScript autorizadas:
   - `http://localhost:5173`
   - `https://<domínio de produção>`
   - `https://<alias fixo de preview>` (opcional)
4. Copiar o Client ID → `GOOGLE_CLIENT_ID` (back) e `VITE_GOOGLE_CLIENT_ID` (front).
5. Para liberar a outras pessoas: **Publicar app** (sair do modo de teste). Em modo de teste, só entram usuários de teste cadastrados.

## 2. [HUMANO] Turso — banco

```bash
turso auth login
turso db create treino-prod          # escolher a região mais próxima da região da função na Vercel
turso db show treino-prod --url      # → DATABASE_URL (libsql://…)
turso db tokens create treino-prod   # → TURSO_AUTH_TOKEN
```

`config.py` converte a `DATABASE_URL` para o formato do SQLAlchemy: `libsql://host` → `sqlite+libsql://host?secure=true` (com `auth_token` em `connect_args`); `http://localhost:8080` (local) → `sqlite+libsql://localhost:8080?secure=false`.

## 3. [HUMANO] Vercel — projeto

1. Importar o repositório (pode ser pela CLI: `vercel link`).
2. Region da função: a mesma (ou a mais próxima) do Turso.
3. Variáveis de ambiente (Production e Preview):

| Variável | Valor |
| --- | --- |
| `ENV` | `production` / `preview` |
| `DATABASE_URL` | do Turso |
| `TURSO_AUTH_TOKEN` | do Turso |
| `GOOGLE_CLIENT_ID` | do Google |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `ALLOWED_EMAILS` | vazio (aberto) ou lista separada por vírgula |
| `DEV_LOGIN_ENABLED` | `false` em produção |
| `VITE_GOOGLE_CLIENT_ID` | do Google |

4. Criar token pessoal (Account Settings → Tokens) → `VERCEL_TOKEN`. Pegar `orgId` e `projectId` em `.vercel/project.json`.

## 4. [HUMANO] GitHub — segredos

`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`. Proteção da `main`: exigir `ci` verde e 1 review (pode ser você).

## 5. `vercel.json` (referência)

```json
{
  "buildCommand": "cd web && npm ci && npm run build",
  "outputDirectory": "web/dist",
  "functions": {
    "api/index.py": { "includeFiles": "backend/**", "maxDuration": 30 }
  },
  "rewrites": [
    { "source": "/api/(.*)", "destination": "/api/index.py" },
    { "source": "/((?!api/).*)", "destination": "/index.html" }
  ],
  "git": { "deploymentEnabled": false },
  "headers": [
    { "source": "/sw.js", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
    {
      "source": "/((?!api/).*)",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: https://*.googleusercontent.com; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Strict-Transport-Security", "value": "max-age=31536000" }
      ]
    }
  ]
}
```

**Headers de segurança.** A API (`/api/*`) já responde com os seus próprios, pelo middleware do FastAPI (`default-src 'none'`, nosniff, `X-Frame-Options: DENY`, HSTS fora de `development`); por isso a regra acima exclui `/api/`. O front estático é servido pela Vercel e recebe a CSP do SPA pelo `vercel.json`, que libera `accounts.google.com` para o Google Identity Services (script, estilo, iframe e conexões do botão de login). Ao criar o `vercel.json` real (tarefa de deploy), mantenha esse bloco e confira no navegador que o botão do Google carrega, sem violações de CSP no console, também com o service worker.

## 6. Checklist de smoke em produção

- [ ] `GET /api/v1/health` → `200`, `db: ok`
- [ ] Login com conta Google real
- [ ] Registrar um exercício, recarregar, continua lá
- [ ] Modo avião: registrar; voltar online; aparece em outro aparelho
- [ ] Instalar na tela inicial (Android e iOS); abrir offline
- [ ] Exportar Hoje → Compartilhar → abre no app do Claude
- [ ] Segunda conta Google não vê dados da primeira
- [ ] `DELETE /me` com conta de teste apaga tudo
