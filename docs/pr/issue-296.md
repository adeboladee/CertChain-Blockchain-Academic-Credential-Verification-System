# Gate batch import actions by signer availability (#296)

## Summary
Account and signer state could diverge, leaving an enabled button that failed
at submit or a disabled UI with a valid signer. Batch import now uses the
`signer` from `useStellarAccount()` consistently for disabled state and
messaging, matching the value actually used when signing.

## Changes
- `frontend/src/components/institution/BatchCredentialImport.tsx`: the primary
  action's `disabled` condition now checks `!signer` instead of `!account`, and
  the prompt reads "Connect a signing wallet to issue".
- `frontend/tests/batchImportSignerGate.test.ts` (new): covers both
  account-without-signer (disabled) and signer-ready (enabled) states.

## Acceptance criteria
- [x] UI enablement matches actual signing capability.
- [x] No dead-end submit when the signer is absent.

## Validation
Static test included; not executed here (node_modules not installed).

closes #296
