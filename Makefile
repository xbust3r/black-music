.PHONY: help install build up up-test down restart logs status test lint package

help: ## Show available Make targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Install root, server, and client npm dependencies
	npm run install:all

build: ## Build React SPA, package PHP public assets, and build Docker image
	npm run build:php
	docker compose build

up: ## Start portable local PHP 8.5 container on http://127.0.0.1:8080 (works on any machine)
	docker compose up -d
	@echo "Black Music running at http://127.0.0.1:8080"

up-test: ## Start PHP 8.5 container behind local Traefik on https://black-music.test
	docker compose -f docker-compose.yml -f docker-compose.traefik.yml up -d
	@echo "Black Music running at https://black-music.test"

down: ## Stop and remove local Docker container
	docker compose down

restart: down up ## Restart portable local Docker container

logs: ## Follow Docker container logs
	docker compose logs -f

status: ## Show Docker container status
	docker compose ps

lint: ## Run PHP 8.5 syntax lint and TypeScript typecheck
	npm run lint:php
	npm run typecheck

test: ## Run PHP 8.5 tests, Node tests, and TypeScript typecheck
	npm run typecheck
	npm test
	npm run test:php

package: ## Build ready-to-upload deploy-php/ bundle for shared hosting
	npm run build:php
