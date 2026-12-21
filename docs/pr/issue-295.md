# Associate labels with repeated subject inputs (#295)

## Summary
Subject name/marks/max/grade fields lacked programmatic labels, especially in
repeated rows. Each `Label` is now connected to its `Input` with an id derived
from the subject row id, so every control has an accessible name and repeated
rows never share duplicate ids.

## Changes
- `frontend/src/components/institution/credential-upload/CredentialUploadFormSections.tsx`:
  added `htmlFor`/`id` pairs (`subject-{field}-${subject.id}`) for all four
  subject fields.
- `frontend/tests/subjectInputAccessibleNames.test.ts` (new): asserts every
  label is paired and that no static duplicate id remains.

## Acceptance criteria
- [x] Every subject input has an accessible name.
- [x] Repeated rows do not share duplicate ids.

## Validation
Static/accessibility test included; not executed here (node_modules not installed).

closes #295
