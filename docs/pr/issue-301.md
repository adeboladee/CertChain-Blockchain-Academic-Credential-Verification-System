# Handle student roster CSV parse/read errors (#301)

## Summary

A file-read failure or a thrown CSV parser error used to leave the import
dialog in an unexplained broken state. The import flow now catches both and
reports an actionable message while keeping the UI interactive.

## Changes

- `frontend/src/lib/studentRosterImport.ts`
  - New pure `safeParseStudentCsv(text, parser?)` wrapper that never throws; it
    returns the parsed rows plus a `fatalError` and a user-facing parse error.
- `frontend/src/components/institution/StudentRoster.tsx`
  - `handleFile` wraps `file.text()` and parsing in `try`/`catch`.
  - On a read error the previous rows/errors/report are cleared, the failure is
    reported via `captureException` and a toast, and the dialog stays usable
    so the user can pick another file.
- `frontend/tests/studentRosterCsvErrors.test.ts` (new) covers a normal CSV and
  a throwing parser.

## Acceptance criteria

- [x] Malformed CSV / read failures show an error message.
- [x] The UI remains interactive after a failure (state is reset, not stuck).

## Validation

`npm --prefix frontend test -- --run tests/studentRosterCsvErrors.test.ts`

closes #301
