# Handle profile and credential backfill failures (#292)

## Summary

The claim verification flow backfilled the credential's `student_id` without checking the result. If the Supabase update failed (e.g., RLS violation, constraint violation), the dashboard would later be unable to find the student's credentials. This PR adds explicit error handling and reporting.

## Changes

### `frontend/src/lib/claimBackfillResult.ts` (new)
- `ClaimBackfillResult` interface with `success`, `error?`, and `studentId` fields
- `claimBackfillResult(studentId, walletAddress)` helper returning a typed result

### `frontend/src/app/api/claim/verify/route.ts`
- The credential backfill `.update(...).eq(...)` result is now inspected
- A failed backfill throws immediately, which is caught by the `catch` block, logged via `captureException`, and returns a 500 error with a generic message
- Successful backfills continue to behave as before, and the dashboard can now reliably find credentials

### `frontend/tests/claimBackfillResult.test.ts` (new)
- Covers the `ClaimBackfillResult` interface and `claimBackfillResult` helper

## Acceptance criteria

- [x] Failed credential backfills are caught and logged
- [x] Dashboard reliably finds credentials after a successful claim
- [x] No change to the user-visible claim success flow on valid inputs

## Validation

`npm --prefix frontend test -- --run tests/claimBackfillResult.test.ts`

closes #292
