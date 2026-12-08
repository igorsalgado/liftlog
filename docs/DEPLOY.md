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

1. Criar o projeto e ligar ao repositório: `vercel link` (gera `.vercel/project.json`, que está no `.gitignore`). O deploy por push da integração Git fica desligado (`git.deploymentEnabled: false`): quem publica é o GitHub Actions.
2. Settings → General: **Node.js Version** `24.x` (igual ao `.nvmrc`). Settings → Functions: região a mesma (ou a mais próxima) do Turso.
3. Settings → Environment Variables. Cadastrar exatamente estas, marcando os ambientes indicados:

| Variável | Production | Preview | Valor |
| --- | --- | --- | --- |
| `ENV` | `production` | `preview` | literal |
| `JWT_SECRET` | ✔ | ✔ (outro valor) | `openssl rand -hex 32`; nunca reaproveite o de produção |
| `GOOGLE_CLIENT_ID` | ✔ | ✔ | Client ID do Google (§1) |
| `VITE_GOOGLE_CLIENT_ID` | ✔ | ✔ | o mesmo Client ID (público, vai no bundle) |
| `DATABASE_URL` | ✔ | ✔ | `libsql://…` do Turso (§2) |
| `TURSO_AUTH_TOKEN` | ✔ | ✔ | token do Turso (§2) |
| `ALLOWED_EMAILS` | ✔ | ✔ | vazio (aberto) ou lista separada por vírgula |
| `DEV_LOGIN_ENABLED` | `false` | `false` | literal; nunca `true` fora do ambiente local |

   Opcionais (têm padrão no `config.py`): `SESSION_DAYS` (30), `RATE_LIMIT_PER_MINUTE` (60), `APP_NAME` e `VITE_APP_NAME` (`Treino`). `GIT_SHA` não precisa: a Vercel injeta `VERCEL_GIT_COMMIT_SHA`.

   **Preview e banco.** Só o `deploy.yml` (push na `main`) roda `alembic upgrade head`. Se o Preview apontar para o mesmo banco de produção, um PR com migration nova vai rodar contra o schema antigo. O mais seguro é um banco Turso separado para Preview (`turso db create treino-preview`); se usar o mesmo, trate o preview como somente leitura.
4. Criar token pessoal (Account Settings → Tokens) → `VERCEL_TOKEN`. Copiar `orgId` e `projectId` de `.vercel/project.json` → `VERCEL_ORG_ID` e `VERCEL_PROJECT_ID`.

## 4. [HUMANO] GitHub — segredos

Settings → Secrets and variables → Actions → **Repository secrets**:

| Secret | Usado por | Valor |
| --- | --- | --- |
| `VERCEL_TOKEN` | `ci.yml` (preview) e `deploy.yml` | token da §3.4 |
| `VERCEL_ORG_ID` | `ci.yml` (preview) e `deploy.yml` | `orgId` de `.vercel/project.json` |
| `VERCEL_PROJECT_ID` | `ci.yml` (preview) e `deploy.yml` | `projectId` de `.vercel/project.json` |
| `DATABASE_URL` | `deploy.yml` (migrations) | `libsql://…` do banco de **produção** |
| `TURSO_AUTH_TOKEN` | `deploy.yml` (migrations) | token do banco de produção |

As variáveis do app (`JWT_SECRET`, `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, `ENV`, `ALLOWED_EMAILS`, `DEV_LOGIN_ENABLED`) **não** vão para o GitHub: o `vercel pull` baixa as da Vercel antes do `vercel build`.

Proteção da `main`: exigir os checks `backend` e `frontend` do `ci` verdes e 1 review (pode ser você).

### Como os workflows usam isso

- **`ci.yml`** (PR): `backend` e `frontend` pelos alvos do `make`; depois `preview` faz `vercel pull --environment=preview`, `vercel build` e `vercel deploy --prebuilt`, e põe a URL no resumo do job. Sem os três secrets da Vercel (antes do B-23, ou em PR de fork), o job só registra um aviso e passa.
- **`deploy.yml`** (push na `main`): reaproveita o `ci.yml` como `checks`; depois `alembic upgrade head` no Turso dentro do container `api` (ADR-09), `vercel pull --environment=production`, `vercel build --prod` e `vercel deploy --prebuilt --prod`. Sem algum dos cinco secrets, o job é pulado com um aviso em vez de deixar a `main` vermelha.
- As migrations rodam antes do deploy: o código ainda no ar precisa tolerar o schema novo (migrations aditivas).
- A versão do Vercel CLI está fixada em `VERCEL_CLI` nos dois workflows.

## 5. `vercel.json`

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

**Headers de segurança.** A API (`/api/*`) já responde com os seus próprios, pelo middleware do FastAPI (`default-src 'none'`, nosniff, `X-Frame-Options: DENY`, HSTS fora de `development`); por isso a regra acima exclui `/api/`. O front estático é servido pela Vercel e recebe a CSP do SPA pelo `vercel.json`, que libera `accounts.google.com` para o Google Identity Services (script, estilo, iframe e conexões do botão de login). Ao mexer no `vercel.json` da raiz, mantenha esse bloco igual a este e confira no navegador que o botão do Google carrega, sem violações de CSP no console, também com o service worker.

## 6. Checklist de smoke em produção

- [ ] `GET /api/v1/health` → `200`, `db: ok`
- [ ] Login com conta Google real
- [ ] Registrar um exercício, recarregar, continua lá
- [ ] Modo avião: registrar; voltar online; aparece em outro aparelho
- [ ] Instalar na tela inicial (Android e iOS); abrir offline
- [ ] Exportar Hoje → Compartilhar → abre no app do Claude
- [ ] Segunda conta Google não vê dados da primeira
- [ ] `DELETE /me` com conta de teste apaga tudo
