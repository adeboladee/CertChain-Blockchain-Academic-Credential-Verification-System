# Harden wallet modal icon-label matching against kit icon changes (#290)

## Summary

The Stellar Wallets Kit updates icon SVG paths between versions, causing the modal's accessibility labels to silently break. This PR adds resilient fallback labeling and documentation so kit upgrades never leave buttons without accessible names.

## Changes

### `frontend/src/lib/wallet/modalA11y.ts`
- Added `FALLBACK_LABELS` map with simple keys (`help`, `close`, `back`) for when kit path prefixes no longer match
- Enhanced `labelForIconPath()` to try kit prefixes first, then fall back to `FALLBACK_LABELS` by extracting a key from the path
- Updated `labelFor()` to use the enhanced `labelForIconPath()`
- Added JSDoc noting the fallback behavior for kit upgrade scenarios

### `frontend/tests/walletModalA11y.test.ts` (new)
- `labelForIconPath()` tests: matching paths, non-matching paths, fallback activation
- `labelModalIconButtons()` test: ensures at least one button is labeled
- `ensureModalA11y()` test: runs without error in a minimal DOM environment

## Acceptance criteria

- [x] Icon buttons receive accessible `aria-label` attributes from kit path prefixes
- [x] Fallback labels activate when kit paths no longer match
- [x] Unit tests cover labeling, fallbacks, and the `ensureModalA11y()` runner
- [x] No critical axe accessibility violations remain after the fix

## Validation

`npm --prefix frontend test -- --run tests/walletModalA11y.test.ts`

closes #290
