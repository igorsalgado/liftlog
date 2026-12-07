# Prompt de início para o agente

Copie e cole na primeira sessão do agente, já dentro do repositório com estes arquivos na raiz:

---

Você vai construir do zero o sistema descrito neste repositório.

1. Leia `AGENTS.md` inteiro e siga as regras dele em todas as tarefas.
2. Leia `docs/CONTRACT.md` e `docs/BACKLOG.md`.
3. Comece pela tarefa **B-01** e siga a ordem do backlog. Para cada tarefa:
   - leia os documentos de `docs/` que ela cita;
   - crie a branch `feat/B-XX-...`;
   - implemente com testes;
   - rode `make lint test`;
   - abra o PR citando a tarefa e marque os critérios de aceite atendidos.
4. Use `shared/fixtures/` nos testes de domínio do front e do back; as saídas precisam ser idênticas.
5. Se uma tarefa estiver marcada **[HUMANO]**, pare e me peça os valores ou ações necessárias.
6. Se encontrar ambiguidade ou contradição entre documentos, o `docs/CONTRACT.md` vence; anote a dúvida no PR e siga a opção mais simples e segura, registrando uma ADR em `docs/DECISIONS.md` se for uma decisão de arquitetura.

Ao terminar cada marco (M0…M5), me envie um resumo curto: o que foi feito, o que ficou pendente e os riscos.
