# Disable issue form submit until a wallet signer is available (#293)

## Summary
Users could complete the form and reach review without a connected signer, then
fail at final confirmation. The submit CTA is now disabled when no signer is
available and says "Connect your wallet to issue"; the existing guard in
`handleConfirmIssue` is retained as defence in depth.

## Changes
- `frontend/src/components/institution/CredentialUploadForm.tsx`: added `!signer`
  to the submit `disabled` condition and a wallet-required button label.

## Acceptance criteria
- [x] Issue CTA reflects signer availability.
- [x] Users cannot reach a dead-end confirm flow without a signer.

## Validation
Static regression test included; browser test not run here.

closes #293
