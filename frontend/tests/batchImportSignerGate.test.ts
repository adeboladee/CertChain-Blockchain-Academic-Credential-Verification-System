import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/institution/BatchCredentialImport.tsx'), 'utf8');

describe('batch import signer gate (#296)', () => {
  it('disables the issue action on signer availability, not account presence', () => {
    expect(source).toMatch(/disabled=\{validRows.length === 0 \|\| isBusy \|\| !signer\}/);
    expect(source).not.toMatch(/disabled=\{[^}]*!account/);
    expect(source).toMatch(/Connect a signing wallet to issue/);
  });
});
