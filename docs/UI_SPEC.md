# UI — 5 telas

Protótipo navegável (referência visual): https://claude.ai/artifact/594qNz1bptWfFzMmFG1AhX

## Princípios

- Mobile first, largura de referência 390 px; layout fluido até 480 px e centralizado acima disso.
- Tema escuro único no MVP. Alvos de toque ≥ 44 px. Ações principais na metade inferior.
- Teclado numérico nos campos de número (`inputmode="numeric"` para reps, `inputmode="decimal"` para kg).
- Sem diálogos de confirmação para ações reversíveis: toast com "Desfazer" (5 s).
- Wake Lock ligado na tela Treino enquanto houver card aberto (quando o navegador suportar).

## Tokens

| Token | Valor | Uso |
| --- | --- | --- |
| `--bg` | `#0E1013` | Fundo |
| `--surface` | `#171A1F` | Cards |
| `--surface-2` | `#23272E` | Item ativo, pílula da aba |
| `--tabbar` | `#14171B` | Barra inferior |
| `--border` | `#262A31` | Bordas de card |
| `--border-input` | `#2C313A` | Campos |
| `--text` | `#F2F3F5` | Texto |
| `--muted` | `#9AA1AC` | Texto secundário (contraste ≥ 4.5:1 sobre `--surface`) |
| `--accent` | `#C8F25A` | Ação principal, aba ativa, RP |
| `--on-accent` | `#0E1013` | Texto sobre `--accent` |
| Fonte | Inter 400/500/600/700 | |
| Raio | 12 px campos, 14–18 px cards | |

Mapear para Vant via `ConfigProvider` (`theme="dark"` + `theme-vars`), ex.: `--van-primary-color: var(--accent)`, `--van-tabbar-background: var(--tabbar)`.

## Navegação

- `App.vue`: `<router-view>` + `van-tabbar` fixo (rotas `/historico`, `/rp`, `/`, `/exportar`, `/perfil`), ordem **Histórico · RP · Treino · Exportar · Perfil**. **Treino é o item central**, elevado (círculo `--accent` de 56 px acima da barra, ícone `--on-accent`). Nada do shell renderiza antes de o guard decidir (splash com o ícone sobre `--bg`). Feedback transitório via `useFlash` (verde sucesso, vermelho `--danger` erro, topo, safe-area). Aba ativa: ícone e rótulo em `--accent` e pílula `--surface-2`.
- `/login` sem tabbar. Guarda de rota: sem sessão → `/login`; com sessão em `/login` → `/`.
- Topo de cada tela: título (H1) e subtítulo; sem menu lateral.

## 1. Login (`/login`)

- Centro: ícone do app (quadrado `--accent` 72 px), nome do app, frase "Registre seus treinos em poucos toques, mesmo sem internet."
- Base: botão do Google renderizado pelo GIS (`google.accounts.id.renderButton`, tema `filled_black`, `size: large`, `width` 100%). Embaixo: link para Política de privacidade.
- Estados: carregando o GIS (skeleton do botão), erro `403 email_not_allowed` ("Sua conta ainda não tem acesso."), erro genérico com tentar de novo.

## 2. Treino (`/`)

- **Cabeçalho:** "Hoje · {dia} {DD} {mês abrev.}" (muted) e H1 com o nome do treino calculado.
- **Exercícios salvos:** uma linha por exercício: check verde, categoria em caixa alta `--accent` 11 px, nome 15 px 600, linha das séries `12×20 · 10×30 · 10×30` (muted), botão editar (44 px).
- **Card do exercício atual:**
  - Linha 1: campo **Exercício** (autocomplete com os exercícios do usuário, recentes primeiro) + **select de categoria** à direita (nativo, estilizado; opções na ordem fixa).
  - Linha 2: "Séries" + stepper `−` `N` `+` (1 a 10, padrão 3).
  - Blocos: um por série: número, campo reps (sufixo "reps"), campo kg (sufixo "kg"). Placeholder com o valor do último treino.
  - Regra de cópia: editar a série 1 copia para as séries ainda não editadas.
  - Botão **OK** (largura total, 54 px, `--accent`): salva, fecha o card em linha resumo e mantém a categoria para o próximo.
  - Escolher um exercício existente no autocomplete preenche a categoria dele.
- **"+ Exercício":** botão tracejado que abre um card novo, foco no nome. Some enquanto há card aberto.
- **Status de sync:** chip discreto no topo direito: "Salvo" / "3 pendentes" / "Offline".
- Vazio: só o card aberto, título "Treino de hoje".

## 3. Histórico (`/historico`)

- Chips: 7 dias (padrão) · 30 dias · Tudo.
- Lista de cards por dia (mais recente primeiro): título = nome do treino; subtítulo "Seg, 07 dez · 7 exercícios · 20 séries"; chevron.
- Expandido: um item por exercício com nome e linha de séries.
- Vazio: "Nenhum treino nesse período."
- Dados: Dexie (funciona offline).

## 4. RP (`/rp`)

- H1 "Recordes pessoais", subtítulo "Maior carga de cada exercício".
- Um card por categoria na ordem fixa: título da categoria em caixa alta `--accent` + contagem ("3 exercícios").
- Linhas: nome (15 px 600) e data (12 px muted) à esquerda; carga grande (18 px 700) + "kg" e "× N reps" à direita. Ordem: carga decrescente.
- Categoria sem dados: "Nenhum registro ainda".

## 5. Exportar (`/exportar`)

- Controle segmentado: Hoje · 3 dias · 7 dias.
- Linha: período ("07/12/2026 · 1 treino") e nome do arquivo com ícone.
- Prévia: `<pre>` monoespaçado 11 px, rolável, com o `.md` exato (`docs/EXPORT.md`).
- Botões: **Compartilhar** (principal; `navigator.share({ files: [new File([md], nome, { type: 'text/markdown' })] })`; se `canShare` falhar, compartilha como `text`), **Copiar** (vira "Copiado" por 2 s), **Baixar .md**.
- Gerado localmente a partir do Dexie.

## Acessibilidade

- Botões de ícone com `aria-label`. Campos com `<label>`. Ordem de foco natural.
- Contraste mínimo 4.5:1 para texto. Estados de foco visíveis (`outline: 2px solid var(--accent)`).
- Respeitar `prefers-reduced-motion`.

## 6. Perfil (`/perfil`)

- Cartão com avatar (foto do Google ou iniciais), nome e e-mail; cartão de sincronização (pendentes / última sincronização).
- **Instalar app**: só aparece quando o app não está instalado (fora de `display-mode: standalone`). Com `beforeinstallprompt` (capturado em `main.ts` por `usePwaInstall`) mostra o botão "Instalar app"; no iOS Safari mostra "Toque em Compartilhar e depois em Adicionar à Tela de Início."
- Botões **Sair** e **Apagar conta** (vermelho, com confirmação). Rodapé: links para `/privacidade` e `/termos`.
- O ícone do app é o halter (`web/public/icon.svg`; PNGs maskable com margem de segurança).
