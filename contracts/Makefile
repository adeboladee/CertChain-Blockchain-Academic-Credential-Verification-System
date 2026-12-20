# Makefile for CertChain Soroban Smart Contract
# Prerequisites: cargo, stellar-cli installed
#
# Quick start:
#   make build          — compile WASM
#   make test           — run full test suite (unit + property)
#   make deploy-testnet — build and deploy to testnet
#   make fetch-info     — read contract name/version from live testnet contract
#   make check-issuer ISSUER=<GADDR> — check if a wallet is authorized
#   make check-paused   — check if the contract is currently paused

CONTRACT_NAME    := certchain-credential
# The WASM file name is derived from the crate name in Cargo.toml (dashes
# become underscores), so renaming the package cannot leave a stale path here
# (#325). Override WASM_PATH only for a custom target dir.
CRATE_NAME       := $(shell sed -n 's/^name *= *"\(.*\)"/\1/p' Cargo.toml | head -n1)
WASM_NAME        := $(subst -,_,$(CRATE_NAME))
TARGET_DIR       ?= target
WASM_PATH        ?= $(TARGET_DIR)/wasm32v1-none/release/$(WASM_NAME).wasm
TESTNET_NETWORK  := testnet
MAINNET_NETWORK  := mainnet
# Network the post-deploy smoke check talks to (testnet or mainnet).
NETWORK          ?= $(TESTNET_NETWORK)

# Deployed testnet contract — override with CERTCHAIN_CONTRACT_ID env var.
CERTCHAIN_CONTRACT_ID ?= CARWFW27MJ3OJADAUAHI3TDFHIL62YMLVEKTUTMSNXOMH7JJTNZKC3DK

# Stellar CLI identity names (set up with: stellar keys generate --network testnet <name>)
TESTNET_DEPLOYER ?= test-deployer
MAINNET_DEPLOYER ?= mainnet-deployer
OWNER_IDENTITY   ?= owner

.PHONY: all build check-wasm wasm-path test test-verbose test-property \
        deploy-testnet deploy-mainnet initialize-testnet post-deploy smoke-test \
        fetch-info check-issuer check-owner check-paused check-total \
        authorize-issuer revoke-issuer bump-credential \
        pause unpause \
        bindings clean format setup help

# ──────────────────────────────────────────────────────────────────────────────
# Default
# ──────────────────────────────────────────────────────────────────────────────

all: build

help:
	@echo ""
	@echo "CertChain Contract — Makefile targets"
	@echo "──────────────────────────────────────────────────────────────────"
	@echo "  make build                     Compile WASM (optimized release)"
	@echo "  make test                      Run unit + property tests"
	@echo "  make test-verbose              Run tests with output"
	@echo "  make deploy-testnet            Build + deploy to Stellar testnet"
	@echo "  make initialize-testnet        Initialize a freshly-deployed contract"
	@echo "  make post-deploy CONTRACT_ID=<C..> [NETWORK=..]  Verify info/owner/pause after deploy"
	@echo "  make wasm-path                 Print the WASM artifact path"
	@echo "  make fetch-info                Read contract name/version from chain"
	@echo "  make check-owner               Read the current contract owner"
	@echo "  make check-paused              Check if the contract is paused"
	@echo "  make check-total               Read total credentials issued"
	@echo "  make check-issuer ISSUER=<G..> Check if an address is authorized"
	@echo "  make authorize-issuer ISSUER=<G..>  Authorize a new issuer (owner only)"
	@echo "  make revoke-issuer ISSUER=<G..>     Revoke an issuer (owner only)"
	@echo "  make bump-credential TOKEN=<id>     Extend a credential's TTL"
	@echo "  make pause                     Pause the contract (owner only)"
	@echo "  make unpause                   Unpause the contract (owner only)"
	@echo "  make bindings                  Generate TypeScript bindings"
	@echo "  make clean                     Remove build artifacts"
	@echo "  make format                    Format Rust source"
	@echo ""

# ──────────────────────────────────────────────────────────────────────────────
# Build
# ──────────────────────────────────────────────────────────────────────────────

setup:
	rustup target add wasm32v1-none

format:
	cargo fmt

# soroban-sdk 29 refuses a plain `cargo build` for wasm: the Stellar CLI's
# build is what shakes the contract spec, so build through it.
build: setup
	stellar contract build
	@$(MAKE) --no-print-directory check-wasm
	stellar contract optimize --wasm $(WASM_PATH)
	@echo ""
	@echo "✅ Build complete: $(WASM_PATH)"
	@echo "   Run 'make test' to verify correctness before deploying."

# Fails when the artifact every deploy/optimize step uses is missing.
check-wasm:
	@test -f "$(WASM_PATH)" || (echo "❌ $(WASM_PATH) not found. Expected crate '$(CRATE_NAME)' to produce $(WASM_NAME).wasm; run 'make build'." && exit 1)

# Prints the artifact path (used by CI and scripts).
wasm-path:
	@echo $(WASM_PATH)

# ──────────────────────────────────────────────────────────────────────────────
# Test
# ──────────────────────────────────────────────────────────────────────────────

test:
	cargo test

test-verbose:
	cargo test -- --nocapture

# Runs only the property-based tests (proptest / quickcheck).
test-property:
	cargo test property_ -- --nocapture

# ──────────────────────────────────────────────────────────────────────────────
# Deploy
# ──────────────────────────────────────────────────────────────────────────────

deploy-testnet: build check-wasm
	@echo ""
	@echo "🚀 Deploying to Stellar testnet..."
	@echo "   Identity: $(TESTNET_DEPLOYER)"
	@echo "   Run 'make initialize-testnet CONTRACT_ID=<returned-id>' after this."
	stellar contract deploy \
		--wasm $(WASM_PATH) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER)

# After deploying, call initialize with the deployer as owner.
# Usage: make initialize-testnet CONTRACT_ID=C...
initialize-testnet:
	@test -n "$(CONTRACT_ID)" || (echo "❌ Usage: make initialize-testnet CONTRACT_ID=<id>" && exit 1)
	stellar contract invoke \
		--id $(CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- initialize \
		--owner $$(stellar keys address $(TESTNET_DEPLOYER))
	@echo "✅ Contract initialized. Owner: $(stellar keys address $(TESTNET_DEPLOYER))"

# Post-deploy smoke check (#326): reads get_contract_info, get_owner and
# is_paused from the deployed contract and exits non-zero on any unexpected
# value: uninitialized contract, wrong contract or version, wrong owner, or a
# paused contract. Read-only. (The previous recipe wrote $(stellar ...) and
# $INFO, which Make expands to empty strings, so it never checked anything.)
# Usage: make post-deploy CONTRACT_ID=C... [NETWORK=testnet|mainnet]
#        [EXPECTED_OWNER=G...] [EXPECTED_VERSION=...] [EXPECTED_PAUSED=false]
EXPECTED_VERSION ?= $(shell sed -n 's/^const CONTRACT_VERSION: &str = "\(.*\)";/\1/p' src/lib.rs)
EXPECTED_PAUSED  ?= false
SMOKE_SOURCE     ?= $(if $(filter $(MAINNET_NETWORK),$(NETWORK)),$(MAINNET_DEPLOYER),$(TESTNET_DEPLOYER))
SMOKE_INVOKE      = stellar contract invoke --id $(CONTRACT_ID) --network $(NETWORK) --source $(SMOKE_SOURCE) --send=no --

post-deploy:
	@test -n "$(CONTRACT_ID)" || (echo "❌ Usage: make post-deploy CONTRACT_ID=<id> [NETWORK=testnet|mainnet] [EXPECTED_OWNER=<address>]" && exit 1)
	@echo "🔍 Post-deploy smoke check: $(CONTRACT_ID) on $(NETWORK)"
	@INFO=$$($(SMOKE_INVOKE) get_contract_info 2>&1) || { echo "❌ get_contract_info failed: $$INFO"; exit 1; }; \
	echo "$$INFO" | grep -q "CertChain Credential" || { echo "❌ Not a CertChain contract: $$INFO"; exit 1; }; \
	if [ -n "$(EXPECTED_VERSION)" ]; then \
		echo "$$INFO" | grep -qF "$(EXPECTED_VERSION)" || { echo "❌ Version mismatch: expected $(EXPECTED_VERSION), got: $$INFO"; exit 1; }; \
	fi; \
	echo "  ✅ [1/3] contract info: $$INFO"; \
	OWNER=$$($(SMOKE_INVOKE) get_owner 2>&1) || { echo "❌ get_owner failed (uninitialized contract?): $$OWNER"; exit 1; }; \
	TARGET_OWNER="$(EXPECTED_OWNER)"; \
	if [ -z "$$TARGET_OWNER" ]; then TARGET_OWNER=$$(stellar keys address $(SMOKE_SOURCE) 2>/dev/null || true); fi; \
	if [ -z "$$TARGET_OWNER" ]; then echo "❌ Set EXPECTED_OWNER (no address for identity $(SMOKE_SOURCE))"; exit 1; fi; \
	echo "$$OWNER" | grep -qF "$$TARGET_OWNER" || { echo "❌ Owner mismatch: expected $$TARGET_OWNER, got: $$OWNER"; exit 1; }; \
	echo "  ✅ [2/3] owner: $$OWNER"; \
	PAUSED=$$($(SMOKE_INVOKE) is_paused 2>&1) || { echo "❌ is_paused failed: $$PAUSED"; exit 1; }; \
	[ "$$PAUSED" = "$(EXPECTED_PAUSED)" ] || { echo "❌ Pause state: expected $(EXPECTED_PAUSED), got: $$PAUSED"; exit 1; }; \
	echo "  ✅ [3/3] paused: $$PAUSED"; \
	echo "🎉 Post-deploy smoke check passed for $(CONTRACT_ID)"

smoke-test: post-deploy


deploy-mainnet: build check-wasm
	@echo ""
	@echo "⚠️  Deploying to Stellar MAINNET. This uses real XLM."
	@echo "   Read docs/mainnet-readiness.md before proceeding."
	@echo "   Press Ctrl-C to abort, or wait 5 seconds..."
	@sleep 5
	stellar contract deploy \
		--wasm $(WASM_PATH) \
		--network $(MAINNET_NETWORK) \
		--source $(MAINNET_DEPLOYER)

# ──────────────────────────────────────────────────────────────────────────────
# Read-only contract queries (no signature needed)
# ──────────────────────────────────────────────────────────────────────────────

# Reads get_contract_info() — confirms the contract is alive and returns its
# version string. Safe to run as a health check.
fetch-info:
	@echo "📋 Contract info ($(CERTCHAIN_CONTRACT_ID)):"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- get_contract_info

check-owner:
	@echo "👤 Contract owner:"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- get_owner

check-paused:
	@echo "⏸️  Contract paused:"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- is_paused

check-total:
	@echo "📊 Total credentials issued:"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- total_credentials

# Usage: make check-issuer ISSUER=GABCDEF...
check-issuer:
	@test -n "$(ISSUER)" || (echo "❌ Usage: make check-issuer ISSUER=<stellar-address>" && exit 1)
	@echo "🔐 Is $(ISSUER) authorized:"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- is_authorized_issuer \
		--issuer $(ISSUER)

# Usage: make bump-credential TOKEN=42
bump-credential:
	@test -n "$(TOKEN)" || (echo "❌ Usage: make bump-credential TOKEN=<token-id>" && exit 1)
	@echo "⏰ Bumping TTL for credential #$(TOKEN):"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(TESTNET_DEPLOYER) \
		-- bump_credential \
		--token_id $(TOKEN)

# ──────────────────────────────────────────────────────────────────────────────
# Owner-only operations (require OWNER_IDENTITY to be set up in stellar-cli)
# ──────────────────────────────────────────────────────────────────────────────

# Usage: make authorize-issuer ISSUER=GABCDEF...
authorize-issuer:
	@test -n "$(ISSUER)" || (echo "❌ Usage: make authorize-issuer ISSUER=<stellar-address>" && exit 1)
	@echo "✅ Authorizing issuer: $(ISSUER)"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(OWNER_IDENTITY) \
		-- authorize_issuer \
		--issuer $(ISSUER)

# Usage: make revoke-issuer ISSUER=GABCDEF...
revoke-issuer:
	@test -n "$(ISSUER)" || (echo "❌ Usage: make revoke-issuer ISSUER=<stellar-address>" && exit 1)
	@echo "🚫 Revoking issuer: $(ISSUER)"
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(OWNER_IDENTITY) \
		-- revoke_issuer \
		--issuer $(ISSUER)

pause:
	@echo "⏸️  Pausing contract (emergency use only)..."
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(OWNER_IDENTITY) \
		-- pause

unpause:
	@echo "▶️  Unpausing contract..."
	stellar contract invoke \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--source $(OWNER_IDENTITY) \
		-- unpause

# ──────────────────────────────────────────────────────────────────────────────
# TypeScript bindings
# ──────────────────────────────────────────────────────────────────────────────

# Generates TypeScript bindings from the WASM ABI.
# Requires: build step completed, CONTRACT_ID set.
# The output is written to ../frontend/src/contracts/ and checked in.
bindings: build check-wasm
	@test -n "$(CERTCHAIN_CONTRACT_ID)" || (echo "❌ Set CERTCHAIN_CONTRACT_ID" && exit 1)
	stellar contract bindings typescript \
		--wasm $(WASM_PATH) \
		--id $(CERTCHAIN_CONTRACT_ID) \
		--network $(TESTNET_NETWORK) \
		--output-dir ../frontend/src/contracts
	@echo "✅ TypeScript bindings written to ../frontend/src/contracts/"

# ──────────────────────────────────────────────────────────────────────────────
# Housekeeping
# ──────────────────────────────────────────────────────────────────────────────

clean:
	cargo clean
