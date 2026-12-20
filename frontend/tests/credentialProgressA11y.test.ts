import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/institution/CredentialUploadForm.tsx'), 'utf8');

describe('issuance progress announcements (#294)', () => {
  it('exposes a polite live region for step changes', () => {
    expect(source).toMatch(/role="status" aria-live="polite"/);
    expect(source).toMatch(/Issuance step:/);
  });
  it('uses semantic step state instead of the * marker', () => {
    expect(source).toMatch(/aria-current=\{isActive \? 'step' : undefined\}/);
    expect(source).not.toMatch(/\? '\* '/);
  });
  it('keeps the visual progress list', () => {
    expect(source).toMatch(/aria-label="Issuance progress"/);
  });
});
