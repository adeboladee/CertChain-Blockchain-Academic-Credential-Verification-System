# Confirm before deactivating a student (#302)

## Summary

Deactivating a student from the institution roster used to happen on a single
click. This PR inserts an explicit confirmation step so accidental clicks can no
longer revoke a student's roster access. Reactivation keeps a clear, equally
explicit path.

## Changes

- `frontend/src/components/institution/StudentRoster.tsx`
  - Row action now opens a confirmation dialog instead of calling the PATCH
    endpoint directly.
  - `statusTarget` holds the pending student; nothing is persisted until the
    user confirms.
  - Cancel (or dismiss/Escape) leaves the student's status unchanged.
  - While the request is in flight the dialog buttons are disabled, preventing
    a double submission.
  - The dialog reuses the existing `Dialog` primitives and destructive styling.
- `frontend/src/lib/studentRosterStatus.ts` (new)
  - Pure `getStatusChangeConfirmation(deactivating)` helper supplying the
    dialog title and a per-student description that names the student and
    states the consequence (including that credentials are unaffected).
- `frontend/tests/studentRosterStatus.test.ts` (new)
  - Covers deactivation and reactivation copy, including the "credentials are
    unaffected / not reissued" guarantee.

## Acceptance criteria

- [x] Deactivation requires explicit confirmation.
- [x] Cancel leaves the status unchanged.
- [x] Reactivation flow remains clear and explicit.

## Validation

`npm --prefix frontend test -- --run tests/studentRosterStatus.test.ts`

closes #302
