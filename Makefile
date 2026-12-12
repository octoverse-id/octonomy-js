.DEFAULT_GOAL := help
.PHONY: help install build test typecheck lint format check verify-corpus package-check version-check \
	promotion-check release-tooling-check actionlint release-check

help: ## List available targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2}'

install: ## Install the locked dependencies without running their lifecycle scripts
	npm ci --ignore-scripts

build: ## Build dual ESM + CJS + type declarations
	npm run build

test: ## Run the test suite
	npm run test

typecheck: ## Type-check without emitting
	npm run typecheck

lint: ## Lint + format check (Biome)
	npm run lint

format: ## Apply formatting (Biome)
	npm run format

check: ## Fast pre-push gate (lint + typecheck + test)
	npm run check

verify-corpus: ## Re-fetch every vendored fixture and spec from its upstream commit and compare sha256
	node scripts/verify-corpus.mjs

package-check: build ## Pack one tarball and check it: files, install hooks, ESM + CJS load, publint, attw (PACK_DIR=<dir> keeps it)
	./scripts/package-check.sh $(PACK_DIR)

version-check: ## Fail unless the version stamps, CHANGELOG and README install line name one releasable version (TAG=<tag>)
	./scripts/version-check.sh $(TAG)

promotion-check: ## Fail unless stable TAG=vX.Y.Z changes only release metadata since its last rc tag
	@test -n "$(TAG)" || { echo "promotion-check: set TAG=vX.Y.Z" >&2; exit 2; }
	./scripts/check-promotion.sh $(TAG)

release-tooling-check: ## Prove the release scripts pass and fail as documented
	./scripts/release-tooling-test.sh

actionlint: ## Lint the GitHub Actions workflows (needs actionlint on PATH; with shellcheck, their scripts too)
	actionlint

release-check: lint typecheck test package-check release-tooling-check version-check ## Full pre-release gate
	@echo "release-check passed"
