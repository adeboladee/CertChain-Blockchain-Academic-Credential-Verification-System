# Announce issuance progress steps for screen readers (#294)

## Summary
Progress chips were visual-only, using a `*` marker, so screen-reader users
could not tell when issuance moved between validation, IPFS and blockchain
stages. A polite live region now announces each step, and the chips use a
semantic ordered list with `aria-current="step"`.

## Changes
- `frontend/src/components/institution/CredentialUploadForm.tsx`:
  - added an `sr-only` `role="status" aria-live="polite"` region naming the
    current step and whether it is in progress;
  - converted the chip grid to an `<ol aria-label="Issuance progress">` with
    `aria-current="step"` and screen-reader status prefixes;
  - removed reliance on `*` as the only progress indicator while keeping the
    existing visual styling.
- `frontend/tests/credentialProgressA11y.test.ts` (new): live region and
  semantic step assertions.

## Acceptance criteria
- [x] Step changes are announced by assistive technology.
- [x] Visual progress indicator remains intact.

## Validation
Static regression test included; screen-reader/browser run not executed here.

closes #294
