# Harden wallet modal icon labels against kit icon changes (#290)

## Summary
Icon buttons in the wallet modal were labelled by hardcoded SVG path prefixes.
A wallet-kit upgrade that redraws an icon would silently drop the accessible
name. A path-independent fallback now labels header buttons by their position,
a contract test pins the observed icon paths, and upgrade steps are documented.

## Changes
- `frontend/src/lib/wallet/modalA11y.ts`: added `labelForWithFallback`, which
  uses the path match first and otherwise assigns an ordered header fallback
  label, marking the button with `data-certchain-a11y-fallback="path-mismatch"`
  so kit drift is visible in review. Exported `PINNED_WALLET_KIT_VERSION` and
  `WALLET_KIT_A11Y_UPGRADE_STEPS`.
- `frontend/src/lib/wallet/__fixtures__/kit-icon-paths.json` (new): pinned icon
  path data for kit 2.7.0.
- `frontend/tests/walletModalIconContract.test.ts` (new): fails when an icon's
  path no longer matches, verifies fallback labelling and documents upgrade.

## Acceptance criteria
- [x] Tests fail when kit icon markup changes unexpectedly.
- [x] Modal buttons still receive accessible labels via fallback behavior.

## Validation
Focused tests included; not executed here (node_modules not installed).

closes #290
