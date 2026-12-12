.DEFAULT_GOAL := help
.PHONY: help install build test typecheck lint format check check-docs verify-corpus package-check version-check \
	promotion-check release-tooling-check actionlint shellcheck release-check harness-up harness-down \
	harness-logs test-integration fixtures quickstart examples dev-server dev-server-down floor-check \
	proxy-check smoke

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

check: ## Fast pre-push gate (lint + typecheck + test + docs check)
	npm run check

check-docs: ## Build, then type-check the README and guide snippets and check their links
	npm run check:docs

verify-corpus: ## Re-fetch every vendored fixture and spec from its upstream commit and compare sha256
	node scripts/verify-corpus.mjs

package-check: build ## Pack one tarball and check it: files, install hooks, ESM + CJS load, publint, attw (PACK_DIR=<dir> keeps it)
	./scripts/package-check.sh $(PACK_DIR)

floor-check: build ## Pack, install outside the checkout, import + require it and make one request (CI: Node 22.0.0)
	node scripts/floor-check.mjs

proxy-check: build ## Pack, then run the guide's proxy recipe as written through a local forward proxy
	node scripts/proxy-check/check.mjs

smoke: build ## Pack, then run its README quickstart twice on the running dev server, read-only token
	@env_file=$$(sh scripts/octonomy-dev-server env); \
	case "$$env_file" in /*) ;; *) env_file="./$$env_file" ;; esac; \
	test -f "$$env_file" || { echo "smoke: no $$env_file: run make dev-server first" >&2; exit 2; }; \
	dir=$$(mktemp -d) && mkdir "$$dir/pack" && \
	npm pack --ignore-scripts --pack-destination "$$dir/pack" >/dev/null && \
	echo "smoke: installing into $$dir/smoke (kept for inspection)" && \
	OCTONOMY_BASE_URL=$$(sed -n 's/^OCTONOMY_TEST_BASE_URL=//p' "$$env_file") \
	OCTONOMY_TOKEN=$$(sed -n 's/^OCTONOMY_TEST_READ_TOKEN=//p' "$$env_file") \
	OCTONOMY_TENANT_ID=$$(sed -n 's/^OCTONOMY_TEST_TENANT_ID=//p' "$$env_file") \
	./scripts/smoke-quickstart.sh "$$dir"/pack/*.tgz "$$dir/smoke"

version-check: ## Fail unless the version stamps, CHANGELOG, README install line and README link pins name one releasable version (TAG=<tag>)
	./scripts/version-check.sh $(TAG)

promotion-check: ## Fail unless stable TAG=vX.Y.Z changes only release metadata since its last rc tag
	@test -n "$(TAG)" || { echo "promotion-check: set TAG=vX.Y.Z" >&2; exit 2; }
	./scripts/check-promotion.sh $(TAG)

release-tooling-check: ## Prove the release scripts pass and fail as documented
	./scripts/release-tooling-test.sh

actionlint: ## Lint the GitHub Actions workflows (needs actionlint on PATH; with shellcheck, their scripts too)
	actionlint

shellcheck: ## Lint the shell scripts (needs shellcheck on PATH)
	shellcheck -x scripts/*.sh scripts/octonomy-dev-server

# --- A real Octonomy in Docker (docs/development.md) ------------------------------
# The integration harness serves the integration suite on 127.0.0.1:8000 and must stay exactly as
# seeded; the dev server is a separate one on 127.0.0.1:8001 to try the SDK against. Both need
# Docker and curl, and pull the pinned server and Postgres images on first use.

harness-up: ## Boot, verify and seed the integration harness (Octonomy 3.2.2 in Docker, 127.0.0.1:8000)
	sh scripts/octonomy-harness.sh up

harness-down: ## Remove the integration harness's containers, network and env file
	sh scripts/octonomy-harness.sh down

harness-logs: ## Print the integration harness's container logs
	sh scripts/octonomy-harness.sh logs

# OCTONOMY_TEST_REQUIRED=1 makes a missing credential fail the run rather than skip every test.
test-integration: ## Run test/integration against the running harness (make harness-up first)
	@env_file=$$(sh scripts/octonomy-harness.sh env); \
	case "$$env_file" in /*) ;; *) env_file="./$$env_file" ;; esac; \
	test -f "$$env_file" || { echo "test-integration: no $$env_file: run make harness-up first" >&2; exit 2; }; \
	set -a; . "$$env_file"; set +a; \
	OCTONOMY_TEST_REQUIRED=1 npx --no-install vitest run test/integration

# A harness of its own (prefix octonomy-js-fixtures, port 8002 or OCTONOMY_FIXTURES_PORT), so the
# integration harness keeps running. Commit the result in a PR of its own: a refresh is reviewed,
# never automatic. The INT and TERM traps make an interrupt run the EXIT trap, which dash skips.
fixtures: ## Re-capture test/fixtures-js/ from a fresh harness of its own, then remove it
	@set -e; \
	trap 'exit 130' INT; trap 'exit 143' TERM; \
	OCTONOMY_HARNESS_PREFIX=octonomy-js-fixtures; OCTONOMY_HARNESS_PORT=$${OCTONOMY_FIXTURES_PORT:-8002}; \
	OCTONOMY_HARNESS_ENV_FILE=.octonomy-fixtures.env; \
	export OCTONOMY_HARNESS_PREFIX OCTONOMY_HARNESS_PORT OCTONOMY_HARNESS_ENV_FILE; \
	trap 'sh scripts/octonomy-harness.sh down' EXIT; \
	sh scripts/octonomy-harness.sh up; \
	set -a; . ./.octonomy-fixtures.env; set +a; \
	npx --no-install tsx scripts/capture-fixtures.ts

quickstart: build ## Build, then run examples/quickstart.ts against the dev server, booting one first if none is up
	TSX_TSCONFIG_PATH=$(CURDIR)/examples/tsconfig.json sh scripts/octonomy-dev-server run examples/quickstart.ts

examples: build ## Build, then run every example twice against the dev server and require the same output
	sh scripts/run-examples.sh

dev-server: ## Boot a fresh dev server (127.0.0.1:8001) and print its OCTONOMY_* variables as exports
	@sh scripts/octonomy-dev-server up >&2 && sh scripts/octonomy-dev-server vars

dev-server-down: ## Remove the dev server's containers, network and env file
	sh scripts/octonomy-dev-server down

release-check: lint typecheck test package-check release-tooling-check version-check ## Full pre-release gate
	@echo "release-check passed"
