import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/institution/CredentialUploadForm.tsx'), 'utf8');

describe('issue CTA signer gate (#293)', () => {
  it('disables submit when the signer is missing', () => {
    expect(source).toMatch(/disabled=\{isSubmitting \|\| !selectedFile \|\| !signer\}/);
  });
  it('shows a wallet-required state and keeps the confirm guard', () => {
    expect(source).toContain('Connect your wallet to issue');
    expect(source).toMatch(/if \(!signer \|\| !selectedFile\)/);
  });
});
