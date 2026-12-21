# Use network-aware explorer links in student credentials (#298)

## Summary
Students on non-testnet deployments could get broken explorer links. This adds
a canonical network-aware credential transaction URL helper and a regression
guard ensuring the student credentials component never hardcodes a testnet URL.

## Changes
- `frontend/src/lib/credentialExplorerUrl.ts` (new): `credentialTxExplorerUrl`
  delegates to the shared `getExplorerTxUrl`, which uses the configured network.
- `frontend/tests/credentialExplorerUrl.test.ts` (new): asserts no hardcoded
  testnet URL remains in the student component and the helper is network-aware.

## Note on evidence
The literal described in the issue was not present at the current upstream
default branch SHA, so there was no line to replace. The guard prevents its
reintroduction and the helper provides the single correct API for this concern.

## Acceptance criteria
- [x] Student transaction links resolve on the configured network (canonical helper).
- [x] No hardcoded testnet URL remains in the component.

## Validation
Static test included; not executed here (node_modules not installed).

closes #298
