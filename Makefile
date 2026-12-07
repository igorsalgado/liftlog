# Everything runs in Linux containers (ADR-09). Recipes are plain commands so they
# work with cmd.exe and sh; no argument starts with "/" (Git Bash path mangling).

.DEFAULT_GOAL := help
.PHONY: help setup dev up down logs test lint fmt migrate migration check-m build

help: ## Lista os alvos
	@echo Alvos disponiveis:
	@echo   setup      Constroi as imagens
	@echo   dev        Sobe db, api e web em foreground
	@echo   up         Sobe tudo em background e espera ficar saudavel
	@echo   down       Para e remove os containers
	@echo   logs       Segue os logs dos servicos
	@echo   test       Roda pytest e vitest
	@echo   lint       Roda ruff, eslint e vue-tsc
	@echo   fmt        Formata o codigo com ruff e eslint
	@echo   migrate    alembic upgrade head no DATABASE_URL do compose
	@echo   migration  Gera migration: make migration m=mensagem
	@echo   build      Build do front em web/dist

setup: ## Build das imagens
	docker compose build

dev: ## Stack em foreground
	docker compose up --build --renew-anon-volumes

up: ## Stack em background
	docker compose up --build --renew-anon-volumes -d --wait

down: ## Para a stack
	docker compose down

logs: ## Logs
	docker compose logs -f

test: ## pytest + vitest
	docker compose up -d --wait api
	docker compose run --rm -T -e TEST_LIBSQL_URL=http://db:8080 api python -m pytest backend
	docker compose run --rm -T --no-deps web npm test

lint: ## ruff + eslint + vue-tsc
	docker compose run --rm -T --no-deps api ruff check .
	docker compose run --rm -T --no-deps api ruff format --check .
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
