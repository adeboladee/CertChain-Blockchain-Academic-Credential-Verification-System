import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/student/StudentCredentialsList.tsx'), 'utf8');

describe('student credentials explorer links (#298)', () => {
  it('contains no hardcoded testnet explorer URL', () => {
    expect(source).not.toMatch(/explorer\/testnet\/tx/);
  });
  it('exposes a network-aware credential URL helper', () => {
    const helper = readFileSync(resolve(process.cwd(), 'src/lib/credentialExplorerUrl.ts'), 'utf8');
    expect(helper).toContain('getExplorerTxUrl(txHash)');
  });
});
