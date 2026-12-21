# Handle profile and credential backfill failures in claim verification (#292)

## Summary
The claim endpoint ignored both the profile upsert result and the credential
backfill result, so it could return success with a missing profile or unlinked
credentials. Both writes are now checked; failures roll back the created account
and return an error rather than a false-success response.

## Changes
- `frontend/src/app/api/claim/verify/route.ts`:
  - `profiles.upsert` result is inspected; on error the auth user is deleted and
    a 500 is returned.
  - `credentials.update` backfill result is inspected; on error the newly
    created student (if any) and auth user are deleted and a 500 is returned.
  - Both failures are logged and captured before the rollback.

## Acceptance criteria
- [x] Failed profile/backfill writes return an error, never false success.
- [x] Successful claims still link credentials and create the profile.
- [x] Rollback leaves no partially persisted account for a retry.

## Validation
Static regression test included; integration test with Supabase not run here
(no database/credentials).

closes #292
