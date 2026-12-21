#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# check-security-headers.sh
# ──────────────────────────────────────────────────────────────────────────────
# Usage:
#   ./scripts/check-security-headers.sh <base-url> [api-path]
#
# Example:
#   ./scripts/check-security-headers.sh https://acredia-stellar-tau.vercel.app /api/health
#
# This script checks that the expected security headers are present in the
# response from a production (or preview) deployment, and verifies that CSP
# nonces rotate across requests for both an HTML page and an API route.
# It exits with code 0 if all checks pass, or 1 with details about failures.
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

validate_csp() {
    local csp="$1"
    local failures=0
    local segment name value
    declare -A directives=()

    while IFS=';' read -r -a segments; do
        for segment in "${segments[@]}"; do
            segment="$(echo "$segment" | xargs)"
            [ -z "$segment" ] && continue
            name="${segment%% *}"
            value="$(echo "${segment:${#name}}" | tr '[:upper:]' '[:lower:]' | xargs)"
            name="$(echo "$name" | tr '[:upper:]' '[:lower:]')"
            directives["$name"]="$value"
        done
    done <<< "$csp"

    for name in script-src object-src base-uri frame-ancestors; do
        if [ -z "${directives[$name]+present}" ]; then
            echo "  FAIL: required CSP directive '$name' is missing"
            failures=$((failures + 1))
        fi
    done

    if [ -n "${directives[script-src]+present}" ]; then
        if ! echo " ${directives[script-src]} " | grep -qE "(^|[[:space:]])'nonce-[a-z0-9+/=_-]+'([[:space:]]|$)"; then
            echo "  FAIL: script-src must contain a nonce source"
            failures=$((failures + 1))
        fi
        if ! echo " ${directives[script-src]} " | grep -qE "(^|[[:space:]])'strict-dynamic'([[:space:]]|$)"; then
            echo "  FAIL: script-src must contain 'strict-dynamic'"
            failures=$((failures + 1))
        fi
        if echo " ${directives[script-src]} " | grep -qiE "(^|[[:space:]])'unsafe-(inline|eval)'([[:space:]]|$)"; then
            echo "  FAIL: script-src must not contain 'unsafe-inline' or 'unsafe-eval'"
            failures=$((failures + 1))
        fi
    fi

    if [ -n "${directives[object-src]+present}" ] &&
       [ "${directives[object-src]}" != "'none'" ]; then
        echo "  FAIL: object-src must be 'none'"
        failures=$((failures + 1))
    fi
    if [ -n "${directives[base-uri]+present}" ] &&
       [ "${directives[base-uri]}" != "'self'" ] &&
       [ "${directives[base-uri]}" != "'none'" ]; then
        echo "  FAIL: base-uri must be 'self' or 'none'"
        failures=$((failures + 1))
    fi
    if [ -n "${directives[frame-ancestors]+present}" ] &&
       [ "${directives[frame-ancestors]}" != "'none'" ]; then
        echo "  FAIL: frame-ancestors must be 'none'"
        failures=$((failures + 1))
    fi

    return "$failures"
}

run_self_test() {
    local good_csp="default-src 'self'; script-src 'nonce-AbC123_-' 'strict-dynamic'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'"
    local bad_inline="default-src 'self'; script-src 'self' 'unsafe-inline' 'strict-dynamic'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    local bad_eval="default-src 'self'; script-src 'self' 'unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    local bad_missing="default-src 'self'; script-src 'nonce-AbC123' 'strict-dynamic'; object-src 'none'"

    echo "── Security-header checker self-test ──"
    if validate_csp "$good_csp" >/dev/null; then
        echo "  OK: compliant nonce/strict-dynamic CSP"
    else
        echo "  FAIL: compliant nonce/strict-dynamic CSP"
        return 1
    fi

    if validate_csp "$bad_inline" >/dev/null 2>&1; then
        echo "  FAIL: unsafe-inline CSP passed"
        return 1
    else
        echo "  OK: unsafe-inline CSP rejected"
    fi

    if validate_csp "$bad_eval" >/dev/null 2>&1; then
        echo "  FAIL: unsafe-eval CSP passed"
        return 1
    else
        echo "  OK: unsafe-eval CSP rejected"
    fi

    if validate_csp "$bad_missing" >/dev/null 2>&1; then
        echo "  FAIL: CSP with missing directives passed"
        return 1
    else
        echo "  OK: CSP with missing directives rejected"
    fi
}

if [ "${1:-}" = "--self-test" ]; then
    run_self_test
    exit $?
fi

if [ $# -lt 1 ]; then
    if [ -n "${BASE_URL:-}" ]; then
        set -- "$BASE_URL"
    else
        echo "Usage: $0 <base-url> [api-path]"
        echo "Example: $0 https://acredia-stellar-tau.vercel.app /api/health"
        exit 1
    fi
fi

BASE_URL="${1%/}"
API_PATH="${2:-/api/health}"
FAILED=0

check_header() {
    local header_name="$1"
    local expected_pattern="$2"
    local location="$3"

    local value
    value=$(curl -sI "$location" | grep -i "^${header_name}:" | sed 's/^[^:]*:\s*//i' | tr -d '\r')

    if [ -z "$value" ]; then
        echo "  MISSING: $header_name"
        FAILED=1
        return
    fi

    if echo "$value" | grep -qE "$expected_pattern"; then
        echo "  OK: $header_name"
    else
        echo "⚠  $header_name present but pattern mismatch"
        echo "   Expected pattern: $expected_pattern"
        echo "   Got: $value"
        FAILED=1
    fi
}

extract_nonce() {
    local location="$1"
    curl -sI "$location" | grep -i "^content-security-policy:" \
        | grep -oE "'nonce-[A-Za-z0-9+/=_-]+'" | head -n1 | tr -d "'"
}

check_nonce_rotation() {
    local label="$1"
    local location="$2"

    local first second
    first=$(extract_nonce "$location")
    second=$(extract_nonce "$location")

    if [ -z "$first" ] || [ -z "$second" ]; then
        echo "  MISSING: nonce in CSP for $label"
        FAILED=1
        return
    fi

    if [ "$first" = "$second" ]; then
        echo "  FAIL: CSP nonce not rotating for $label"
        FAILED=1
    else
        echo "  OK: CSP nonce rotates for $label"
    fi
}

echo "── Checking security headers at ${BASE_URL} ──"
echo ""

CSP_HEADER=$(curl -sI "$BASE_URL" | grep -i "^content-security-policy:" | head -n1 | sed 's/^[^:]*:[[:space:]]*//' | tr -d '\r')
if [ -z "$CSP_HEADER" ]; then
    echo "  MISSING: Content-Security-Policy"
    FAILED=1
else
    if validate_csp "$CSP_HEADER"; then
        echo "  OK: Content-Security-Policy"
    else
        FAILED=1
    fi
fi
check_header "X-Frame-Options" "DENY" "$BASE_URL"
check_header "X-Content-Type-Options" "nosniff" "$BASE_URL"
check_header "Referrer-Policy" "strict-origin-when-cross-origin" "$BASE_URL"
check_header "Permissions-Policy" "camera=\(self\)" "$BASE_URL"
check_header "Strict-Transport-Security" "max-age=" "$BASE_URL"

echo ""
echo "── Checking CSP nonce rotation ──"
check_nonce_rotation "HTML page" "$BASE_URL/"
check_nonce_rotation "API route" "${BASE_URL}${API_PATH}"

echo ""
if [ $FAILED -eq 0 ]; then
    echo "✓ All security headers are present and nonces rotate."
else
    echo "✗ Some security checks failed (headers or nonce rotation)."
    echo "  Update the CSP in src/lib/securityHeaders.ts if a new integration"
    echo "  intentionally requires additional domains."
fi
exit $FAILED
