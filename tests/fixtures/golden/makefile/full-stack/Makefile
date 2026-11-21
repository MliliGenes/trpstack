.DEFAULT_GOAL := help
COMPOSE ?= docker compose
COMPOSE_FILES ?= -f compose.yaml -f compose.dev.yaml

.PHONY: help up down build logs ps reset up-api build-api stop-api restart-api logs-api ps-api up-cache build-cache stop-cache restart-cache logs-cache ps-cache up-db build-db stop-db restart-db logs-db ps-db up-web build-web stop-web restart-web logs-web ps-web seed

help:
	@printf '%s\n' 'Targets: help up down build logs ps reset up-api build-api stop-api restart-api logs-api ps-api up-cache build-cache stop-cache restart-cache logs-cache ps-cache up-db build-db stop-db restart-db logs-db ps-db up-web build-web stop-web restart-web logs-web ps-web seed'

up:
	$(COMPOSE) $(COMPOSE_FILES) up -d

down:
	$(COMPOSE) $(COMPOSE_FILES) down --remove-orphans

build:
	$(COMPOSE) $(COMPOSE_FILES) build

logs:
	$(COMPOSE) $(COMPOSE_FILES) logs --follow

ps:
	$(COMPOSE) $(COMPOSE_FILES) ps

reset:
	$(COMPOSE) $(COMPOSE_FILES) down --remove-orphans
	$(COMPOSE) $(COMPOSE_FILES) up -d

up-api:
	$(COMPOSE) $(COMPOSE_FILES) up -d api

build-api:
	$(COMPOSE) $(COMPOSE_FILES) build api

stop-api:
	$(COMPOSE) $(COMPOSE_FILES) stop api

restart-api:
	$(COMPOSE) $(COMPOSE_FILES) restart api

logs-api:
	$(COMPOSE) $(COMPOSE_FILES) logs api

ps-api:
	$(COMPOSE) $(COMPOSE_FILES) ps api

up-cache:
	$(COMPOSE) $(COMPOSE_FILES) up -d cache

build-cache:
	$(COMPOSE) $(COMPOSE_FILES) build cache

stop-cache:
	$(COMPOSE) $(COMPOSE_FILES) stop cache

restart-cache:
	$(COMPOSE) $(COMPOSE_FILES) restart cache

logs-cache:
	$(COMPOSE) $(COMPOSE_FILES) logs cache

ps-cache:
	$(COMPOSE) $(COMPOSE_FILES) ps cache

up-db:
	$(COMPOSE) $(COMPOSE_FILES) up -d db

build-db:
	$(COMPOSE) $(COMPOSE_FILES) build db

stop-db:
	$(COMPOSE) $(COMPOSE_FILES) stop db

restart-db:
	$(COMPOSE) $(COMPOSE_FILES) restart db

logs-db:
	$(COMPOSE) $(COMPOSE_FILES) logs db

ps-db:
	$(COMPOSE) $(COMPOSE_FILES) ps db

up-web:
	$(COMPOSE) $(COMPOSE_FILES) up -d web

build-web:
	$(COMPOSE) $(COMPOSE_FILES) build web

stop-web:
	$(COMPOSE) $(COMPOSE_FILES) stop web

restart-web:
	$(COMPOSE) $(COMPOSE_FILES) restart web

logs-web:
	$(COMPOSE) $(COMPOSE_FILES) logs web

ps-web:
	$(COMPOSE) $(COMPOSE_FILES) ps web

seed:
	docker compose exec api bun run seed

