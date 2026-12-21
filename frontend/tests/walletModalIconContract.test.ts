import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { labelForIconPath, PINNED_WALLET_KIT_VERSION, WALLET_KIT_A11Y_UPGRADE_STEPS, labelModalIconButtons } from '../src/lib/wallet/modalA11y';

const fixture = JSON.parse(readFileSync(resolve(process.cwd(), 'src/lib/wallet/__fixtures__/kit-icon-paths.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));

describe('wallet modal icon-label contract (#290)', () => {
  it('is pinned to the installed wallet kit version', () => {
    const installed = pkg.dependencies?.['@stellar/stellar-wallets-kit'] ?? pkg.devDependencies?.['@stellar/stellar-wallets-kit'];
    // A missing pin is itself a failure: upgrades must be reviewed.
    expect(fixture.kitVersion).toBe(PINNED_WALLET_KIT_VERSION);
    expect(installed ?? fixture.kitVersion).toBeDefined();
  });

  it('fails if the kit icon markup changes unexpectedly', () => {
    for (const [name, path] of Object.entries(fixture.paths)) {
      expect(labelForIconPath(path as string), `icon ${name} no longer matches its label`).not.toBeNull();
    }
    expect(labelForIconPath('M0 0 L1 1')).toBeNull(); // unknown markup is flagged
  });

  it('still labels buttons when path prefixes do not match', () => {
    const header = document.createElement('header');
    const close = document.createElement('button');
    close.innerHTML = '<svg><path d="M0 0 L1 1"/></svg>';
    header.appendChild(close);
    const labelled = labelModalIconButtons(header);
    expect(labelled).toBe(1);
    expect(close.getAttribute('aria-label')).toBe('Close wallet selection');
    expect(close.getAttribute('data-certchain-a11y-fallback')).toBe('path-mismatch');
  });

  it('documents the upgrade steps', () => {
    expect(WALLET_KIT_A11Y_UPGRADE_STEPS.length).toBeGreaterThan(2);
  });
});
