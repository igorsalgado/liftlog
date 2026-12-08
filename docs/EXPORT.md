# Export Markdown — formato exato

O mesmo texto precisa sair do front (`web/src/export/markdown.ts`) e do back (`backend/app/services/export_md.py`). Os testes comparam os dois com `shared/fixtures/*.md` byte a byte. A implementação de referência está em `docs/reference/export_reference.py`.

## Entrada

- `today`: data local (`YYYY-MM-DD`)
- `days`: 1, 3 ou 7 → período `[today - (days-1), today]`
- Todas as séries não apagadas do usuário (o RP do dia precisa do histórico anterior)
- Exercícios planejados sem séries (plano local da tela Treino, ADR-12) não existem para o export.

## Regras de formatação

| Item | Regra | Exemplo |
| --- | --- | --- |
| Categoria (exibição) | Braço, Ombro, Costas, Pernas, Peito | `Braço` |
| Categoria (título/frontmatter) | minúsculas com acento | `braço` |
| Carga | inteiro sem casas; senão vírgula e até 2 casas, sem zeros à direita | `30`, `2,5`, `12,25` |
| Série | `{reps}×{carga}` com `×` (U+00D7) | `12×20` |
| Séries do exercício | todas iguais e mais de 1 → `{série} ×{n}`; senão unidas por ` · ` (U+00B7) | `12×14 ×3`, `6×30 · 8×20` |
| Máx. | maior carga do exercício no dia | `50` |
| Dia da semana | dom, seg, ter, qua, qui, sex, sáb | `seg` |
| Data curta | `DD/MM` | `07/12` |
| Data longa | `DD/MM/AAAA` | `07/12/2026` |

## Estrutura — 1 dia (`days=1`)

```
---
periodo: {today}
treinos: {0|1}
categorias: [{categorias do dia, minúsculas, ordem de aparição, separadas por ", "}]
---
# {Nome do treino} — {dia da semana} {DD/MM/AAAA}

| Categoria | Exercício | Séries (reps×kg) | Máx. (kg) |
|---|---|---|---|
| {Categoria} | {Exercício} | {séries} | {máx} |

**RP:** {Exercício} {carga} kg × {reps} · …
```

- Exercícios na ordem de `exercise_order`.
- Linha RP: exercícios cujo máximo do dia superou todos os dias anteriores, na ordem dos exercícios; `{carga} kg × {reps}` é a melhor série do dia daquele exercício (maior carga, depois mais reps). Sem RP: `**RP:** —`.
- Sem treino no dia: frontmatter com `treinos: 0` e `categorias: []`, título `# Sem treino — {dia} {DD/MM/AAAA}` e a linha `_Nenhum treino registrado._`.

## Estrutura — 3 ou 7 dias

```
---
periodo: {início} a {today}
treinos: {n}
categorias: [{todas as categorias do período, ordem de primeira aparição}]
---
# Treinos — {DD/MM início} a {DD/MM/AAAA today}

## {Dia da semana com inicial maiúscula} {DD/MM} — {Nome do treino}

(tabela e linha RP iguais ao formato de 1 dia)

## Resumo do período

- Treinos: {n}
- Categorias: {Categoria} {k}× · …   (dias em que a categoria apareceu, ordem fixa de categorias)
- RPs: {total de RPs batidos no período}
```

- Dias em ordem crescente; dias sem treino são omitidos.
- Sem nenhum treino no período: título, a linha `_Nenhum treino no período._` e o resumo com zeros (`- Categorias: —`).

## Detalhes que quebram teste se esquecidos

- Uma linha em branco entre blocos; o arquivo termina com exatamente um `\n`.
- Nada de espaço no fim das linhas.
- Exercício com `|` no nome: escapar como `\|`.
- Nome do arquivo: `treino-{today}.md` (1 dia) ou `treinos-{início}_{DD de today}.md` (ex.: `treinos-2026-12-01_07.md`). Se o período cruzar o mês: `treinos-{início}_{today}.md`.
