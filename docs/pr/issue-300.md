# Check Supabase errors when updating a student wallet address (#300)

## Summary

The wallet-address sync ignored the result of the Supabase update, so a failed write could silently continue and subsequent credential queries would run with stale wallet data.

## Changes

- `frontend/src/components/student/StudentCredentialsList.tsx`
  - The `.update(...).eq(...)` result is now awaited and its `error` inspected.
  - A failed update throws immediately, which is caught by `loadCredentials`,
    logged via `captureException` and surfaced in the existing error banner.
  - Successful updates keep the previous behaviour exactly.
- `frontend/src/lib/supabaseMutationResult.ts` (new)
  - Pure helper producing a consistent user-facing message from a Supabase
    error (including the underlying reason when available).
- `frontend/tests/supabaseMutationResult.test.ts` (new) covers success,
  detailed error and empty-error cases.

## Acceptance criteria

- [x] Failed wallet-address updates are surfaced and block stale-state continuation.
- [x] Successful updates behave as before.

## Validation

`npm --prefix frontend test -- --run tests/supabaseMutationResult.test.ts`

closes #300
