# Everything runs in Linux containers (ADR-09). Recipes are plain commands so they
# work with cmd.exe and sh; no argument starts with "/" (Git Bash path mangling).

.DEFAULT_GOAL := help
.PHONY: help setup setup-api setup-web dev up down logs test test-api test-web e2e lint lint-api lint-web fmt migrate migration check-m build

help: ## Lista os alvos
	@echo Alvos disponiveis:
	@echo   setup      Constroi as imagens
	@echo   setup-api  Constroi so a imagem da api
	@echo   setup-web  Constroi so a imagem do web
	@echo   dev        Sobe db, api e web em foreground
	@echo   up         Sobe tudo em background e espera ficar saudavel
	@echo   down       Para e remove os containers
	@echo   logs       Segue os logs dos servicos
	@echo   test       Roda pytest e vitest
	@echo   test-api   Roda so o pytest
	@echo   test-web   Roda so o vitest
	@echo   e2e        Roda o Playwright (stack efemera, viewport 390x844)
	@echo   lint       Roda ruff, eslint e vue-tsc
	@echo   lint-api   Roda so ruff
	@echo   lint-web   Roda so eslint e vue-tsc
	@echo   fmt        Formata o codigo com ruff e eslint
	@echo   migrate    alembic upgrade head no DATABASE_URL do compose
	@echo   migration  Gera migration: make migration m=mensagem
	@echo   build      Build do front em web/dist

setup: ## Build das imagens
	docker compose build

setup-api: ## Build da imagem api
	docker compose build api

setup-web: ## Build da imagem web
	docker compose build web

dev: ## Stack em foreground
	docker compose up --build --renew-anon-volumes

up: ## Stack em background
	docker compose up --build --renew-anon-volumes -d --wait

down: ## Para a stack
	docker compose --profile test down

logs: ## Logs
	docker compose logs -f

test: test-api test-web ## pytest + vitest

test-api: ## pytest (integracao contra o db-test efemero)
	docker compose up -d --wait api db-test
	docker compose run --rm -T -e TEST_LIBSQL_URL=http://db-test:8080 api python -m pytest backend

test-web: ## vitest
	docker compose run --rm -T --no-deps web npm test

# Own ephemeral stack (db-e2e, api-e2e, web-e2e; profile e2e). Always torn down, and the exit
# status is the one from Playwright; reports land in web/playwright-report and web/test-results.
e2e: ## Playwright ponta a ponta (viewport 390x844)
	docker compose --profile e2e build api-e2e web-e2e e2e
	docker compose --profile e2e up -d --wait web-e2e; status=$$?; \
	if [ $$status -eq 0 ]; then docker compose --profile e2e run --rm -T e2e; status=$$?; fi; \
	if [ $$status -ne 0 ]; then docker compose --profile e2e logs --tail=60 api-e2e web-e2e; fi; \
	docker compose --profile e2e down --volumes --remove-orphans; \
	exit $$status

lint: lint-api lint-web ## ruff + eslint + vue-tsc

lint-api: ## ruff
	docker compose run --rm -T --no-deps api ruff check .
	docker compose run --rm -T --no-deps api ruff format --check .

lint-web: ## eslint + vue-tsc
	docker compose run --rm -T --no-deps web npm run lint
	docker compose run --rm -T --no-deps web npm run type-check

fmt: ## Formata
	docker compose run --rm -T --no-deps api ruff format .
	docker compose run --rm -T --no-deps api ruff check --fix .
	docker compose run --rm -T --no-deps web npm run lint:fix

migrate: ## alembic upgrade head
	docker compose run --rm -T api alembic -c backend/alembic.ini upgrade head

check-m:
ifndef m
	$(error Informe a mensagem: make migration m=mensagem)
endif

migration: check-m ## alembic revision --autogenerate
	docker compose run --rm -T api alembic -c backend/alembic.ini revision --autogenerate -m "$(m)"

build: ## Build do front
	docker compose run --rm -T --no-deps web npm run build
