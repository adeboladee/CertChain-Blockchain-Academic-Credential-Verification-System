# Use network-aware explorer links in issued credentials (#297)

## Summary
Institution users on mainnet/custom networks were sent to testnet explorer
pages. The issued credentials list now uses the shared `getExplorerTxUrl`
helper, which resolves the configured network.

## Changes
- `frontend/src/components/institution/IssuedCredentialsList.tsx`: replaced the
  hardcoded testnet URL with `getExplorerTxUrl` and imported the helper from
  `@/lib/stellar`.
- `frontend/tests/issuedExplorerLink.test.ts` (new): verifies the helper is used
  and no hardcoded testnet URL remains.

## Acceptance criteria
- [x] Explorer links point to the configured network.
- [x] Existing testnet behavior remains correct (helper uses `activeNetwork.networkName`).

## Validation
Static test included; not executed here (node_modules not installed).

closes #297
