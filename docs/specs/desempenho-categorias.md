# Feature: Desempenho por categoria (tela RP)

> **Status: entregue** · Telas: RP (`/rp`) · Tarefas: B-43, B-44 (mais B-35 e B-45 transversais) · ADR: **ADR-17**
> Não existem pontos por RP, `pointsForEvent`, teto por evento nem rota `/rp/exercicio/:id`.

## 1. Contexto

- `RpView.vue` carrega `records()` e renderiza um `RpCategoryCard` por categoria (ordem fixa: Braço, Ombro, Costas, Pernas, Peito). A tab bar não ganha aba nova.
- `PeriodChips.vue` (Histórico) era fixo em 7/30/Tudo e foi generalizado por `options`.
- Séries: `sets` com `workoutId`, `exerciseId`, `exerciseOrder`, `setNumber`, `reps`, `weightKg`, `deletedAt`; a data vem de `workouts.date`. A categoria **atual** vem de `exercises.category`.
- Domínio existente: `personalRecords`, `recordsByCategory`, `toCents`, `formatWeight`.
- **Nenhuma mudança de API, schema ou migration.**

## 2. Problema e métrica

**Problema.** A tela RP mostra o melhor ponto de cada exercício, mas não responde "em qual grupo muscular estou progredindo mais?".

| # | Métrica | Meta |
| --- | --- | --- |
| M5.1 | Toques para ver o ranking | 0 (a seção está no topo da tela RP) |
| M5.2 | Toques para trocar o período | 1 |
| M5.3 | Exemplo da seção 3.4 reproduzido pela função (Pernas +4,9%, Peito +2,6%) | 100% (teste e fixture) |
| M5.4 | Cálculo com 20.000 séries no Dexie | < 100 ms no teste |
| M5.5 | Dependências novas | 0 |
| M5.6 | Acessibilidade | Lista e tabela equivalentes; nada só por cor |
| M5.7 | % da categoria no aviso "Novo RP!" = % desta tela | 100% (mesma função) |

## 3. Fórmula: força da categoria ponderada pelo volume

Calculada **no cliente**, a partir das séries ativas (série, treino e exercício não apagados), **sem gravar nada**. A categoria de um exercício é a **atual**.

### 3.1 Definições

- **Período:** 30 dias = datas em `[hoje − 29, hoje]`; 90 dias (padrão) = `[hoje − 89, hoje]`; Tudo = sem limite inferior. Limites inclusivos; a data é a do treino (`workouts.date`).
- **Sessão** de um exercício = uma data com séries ativas dele no período (vários slots do mesmo exercício na data viram uma sessão).
- **e1RM de uma série** (Epley) = `kg × (1 + reps / 30)`, **só com 1 ≤ reps ≤ 12 e kg > 0**.
- **e1RM da sessão** = o maior entre as séries elegíveis. Sessão **comparável** = com ao menos uma série elegível.
- **Início** e **fim** do exercício = primeira e última sessão comparável dentro do período (`e_ini`, `e_fim`).
- **Exercício incluído:** pelo menos 2 sessões comparáveis no período.
- **Ganho** `g = clamp(ln(e_fim / e_ini), −L, +L)`, com `L = ln(1,5)` (teto contra outliers). Pode ser negativo.
- **Volume** `V = Σ reps × kg` de **todas** as séries ativas do exercício no período, inclusive as de mais de 12 reps (contam no volume, não no e1RM). 0 kg soma 0.
- **Peso** `w = V / Σ V` dos exercícios incluídos da categoria. **Se o volume incluído for zero, os pesos caem para partes iguais** (`1/n`).
- **Progressão** `Prog = Σ (w × g)`. Exibida como `100 × Prog` com 1 casa, meia-casa para cima, sinal explícito e vírgula pt-BR: "+4,9%", "−2,1%", "0,0%".
- **Categoria sem dado:** nenhum exercício incluído → "Sem dados no período".

### 3.2 Exercício de uma sessão só

**Excluído** do ganho e do peso: com uma sessão não há comparação, e contá-lo com ganho 0 diluiria a categoria. Aparece na tabela como "sem comparação".

### 3.3 Ranking

1. Progressão decrescente (valor não arredondado).
2. Empate: mais volume total dos exercícios incluídos.
3. Empate: ordem fixa de categorias.
4. Categorias sem dado ficam no fim, na ordem fixa. Progressão negativa fica **acima** de "sem dados".

### 3.4 Exemplo de validação

Pernas: Agachamento 100×5 → 105×5 (e1RM 116,67 → 122,50; g = ln 1,05 = 0,0488; volume 1.025) e Leg press 200×10 → 200×12 (266,67 → 280,00; g = 0,0488; volume 4.400). Pesos 18,9% e 81,1%; `Prog = 0,0488` → **Pernas +4,9%**.

Peito: Supino 60×10 → 62×10 (80,00 → 82,67; g = 0,0328; volume 1.220) e Crucifixo 14×12 → 14×12 (g = 0; volume 336). Pesos 78% e 22%; `Prog = 0,0257` → **Peito +2,6%**. Pernas fica acima de Peito. Estes números estão na fixture compartilhada.

## 4. Histórias e critérios de aceite

**US-5.1 Ranking.** Na tela RP, a seção "Desempenho" fica **acima** dos cartões de categoria: título (H2), "Progressão de força por categoria", link "Como é calculado", chips de período (30 dias · **90 dias** · Tudo) e uma barra horizontal por categoria, na ordem do ranking.

**US-5.2 Linhas e barras.** Cada linha mostra posição em texto ("1º"), categoria, barra, progressão ("Pernas +4,9%") e "N exercícios". A barra é proporcional à maior progressão positiva (100%); positiva menor que 4% da maior ganha 4% de largura; progressão ≤ 0 mostra a trilha vazia e o texto (com seta para baixo no negativo, nunca só cor). Sem dado: trilha vazia e "Sem dados no período", no fim.

**US-5.3 Trocar período.** Tocar num chip **reconsulta** os dados do período e recalcula sem recarregar a tela; a escolha não persiste entre visitas (padrão 90 dias).

**US-5.4 Estados.** Sem categoria com dado no período: "Sem dados em 90 dias. Treine um exercício em dois dias diferentes para ver a progressão." com "Ver tudo" se houver dados em Tudo. Sem nenhuma série: "Registre treinos para ver seu desempenho.". Carregando: skeleton de 5 barras.

**US-5.5 Como é calculado.** O link (`aria-expanded`) abre: "Para cada exercício, comparamos sua melhor força estimada (1RM) na primeira e na última sessão do período. A progressão da categoria é a média desses ganhos, com mais peso para os exercícios com mais volume (repetições × carga). Exercícios feitos em um só dia ficam de fora. Séries com mais de 12 repetições contam no volume, mas não na força estimada."

**US-5.6 Acessibilidade.** `<ol aria-label="Progressão por categoria">` cujos itens têm o texto completo; barras `aria-hidden`. "Ver em tabela" (`aria-expanded`) mostra tabela com `<caption>` e `<th scope>`: Categoria, Progressão, Exercícios considerados (e sem comparação), Maior contribuição (exercício e pontos percentuais). Contraste do texto ≥ 4,5:1 e das barras ≥ 3:1; `prefers-reduced-motion` sem animação; chips ≥ 44 px.

**US-5.7 Dados vivos e offline.** A seção usa `liveQuery`: registrar série, salvar o card, editar ou apagar no Histórico e receber pull do sync atualizam o ranking sem ação. Funciona em modo avião.

**US-5.8 Coerência com o aviso.** O % que o aviso "Novo RP!" mostra para a categoria (90 dias) é igual ao da linha com o chip 90 dias.

**US-5.9 Desempenho.** Com 20.000 séries, calcular todas as categorias leva < 100 ms; a tela não bloqueia (skeleton).

## 5. Contratos de dados

Nada novo em Dexie, outbox, API ou migration (ADR-17).

- **`web/src/domain/performance.ts`** (TS puro, relógio e dados injetados): `e1rm(weightKg, reps)`, `exerciseProgress(sets, period)`, `categoryProgress(exercises, setsByExercise, period)` (sempre 5 categorias, em ordem de ranking, com `{ category, progress, volume, included, withoutComparison, top? }`), `periodFrom(period, today)`, `formatProgress(progress)`. `PerfSet = { exerciseId, date, reps, weightKg }`.
- **`web/src/db/performanceQueries.ts`:** `loadPerformanceInput(period, today)` lê os treinos ativos com `date >= from` (índice `workouts.date`), depois as séries (`sets.where('workoutId').anyOf(ids)`), filtra ativas e agrupa por exercício; Tudo lê tudo. A troca de período **reconsulta**.
- **`categoryProgressFor(category, { days: 90 })`:** usada pelo aviso "Novo RP!".
- **Componentes:** `components/rp/PerformanceSection.vue`, `PerformanceBar.vue`, `PeriodChips.vue` generalizado por `options` (Histórico com teste de regressão). Barras em CSS, sem biblioteca.
- **Fixture compartilhada:** `shared/fixtures/category_progress.json` (exemplo da seção 3.4, exercício de uma sessão, série acima de 12 reps, 0 kg, outlier limitado pelo teto, períodos, categoria sem dados). Tolerância de 1e-9 no valor bruto e igualdade no valor exibido. Esta leva não cria espelho no back.

## 6. Estados da tela

```
Desempenho
Progressão de força por categoria        (Como é calculado)
[ 30 dias ] [ 90 dias ] [ Tudo ]
 1º Pernas   ██████████████████░░░  +4,9%  · 2 exercícios
 2º Peito    ██████████░░░░░░░░░░░  +2,6%  · 2 exercícios
 4º Costas   ░░░░░░░░░░░░░░░░░░░░░  ↓ −0,8% · 2 exercícios
 5º Braço    ░░░░░░░░░░░░░░░░░░░░░  Sem dados no período
[ Ver em tabela  v ]
```

Estados: carregando, com dados, vazio no período ("Ver tudo"), sem nenhuma série, tabela aberta ou fechada, ajuda aberta ou fechada. "Maior contribuição" = `w × g × 100` em pontos percentuais.

## 7. Riscos e decisões

| Risco | Decisão |
| --- | --- |
| Exercício novo no meio do período | Entra com ≥ 2 sessões comparáveis; comparação dentro do período; ganho limitado por `±ln 1,5` |
| Troca de exercício | Cada um tem 1 sessão e fica fora; aceito (ADR-05) |
| 0 kg (peso corporal) | Fora do e1RM; soma 0 no volume |
| Outliers e erro de digitação | Teto no ganho; peso por volume sem teto (preserva o exemplo); correção definitiva pela edição no Histórico |
| Séries de mais de 12 reps | Só no volume |
| Comparar só 1ª e última sessão | Aceito; simples de explicar |
| Tudo compara a 1ª sessão de todos os tempos | Aceito; padrão é 90 dias |
| Categoria com mais exercícios | Média ponderada, não soma |
| Exercício que muda de categoria | Categoria atual (como `recordsByCategory`) |

**Fora de escopo:** pontos por RP, gráfico por exercício, 1RM por exercício, volume como métrica própria, metas, exportar o ranking no `.md`, espelho da regra no back, persistir a progressão ou o período, aba nova.

## 8. Tarefas

- **B-43** domínio, fixture e consulta (`domain/performance.ts`, `db/performanceQueries.ts`, `categoryProgressFor`).
- **B-44** seção na tela RP (`PerformanceSection`, `PerformanceBar`, tabela, ajuda, chips, estados).
- Transversais: B-35 (docs, ADR-17) e B-45 (E2E offline, cenário c).
