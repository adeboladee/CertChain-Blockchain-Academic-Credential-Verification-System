import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/institution/IssuedCredentialsList.tsx'), 'utf8');

describe('issued credentials explorer links (#297)', () => {
  it('uses the shared network-aware helper and no hardcoded testnet URL', () => {
    expect(source).toContain('getExplorerTxUrl(credential.blockchain_hash)');
    expect(source).not.toMatch(/explorer\/testnet\/tx/);
  });
});
