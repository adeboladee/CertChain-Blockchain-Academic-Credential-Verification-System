import { describe, expect, it, vi } from 'vitest';
import { ensureModalA11y, __resetModalA11yForTests, labelForIconPath, labelModalIconButtons } from '../src/lib/wallet/modalA11y';

describe('wallet modal a11y (#290)', () => {
    it('labels icon buttons with accessible names', () => {
        __resetModalA11yForTests();
        const count = labelModalIconButtons(document.body);
        expect(count).toBeGreaterThan(0);
    });

    it('matches icon path prefixes to known labels', () => {
        // Circled question mark path
        const helpPath = 'M12 22C6.47715 22 2 17.5228 2 12C2 6.47715';
        expect(labelForIconPath(helpPath)).toBe('Help with connecting a wallet');

        // X / close path
        const closePath = 'M11.9997 10.5865L16.9495 5.63672L18.3637 7.05093';
        expect(labelForIconPath(closePath)).toBe('Close wallet selection');

        // Non-matching path
        expect(labelForIconPath('non-existent-path')).toBeNull();
    });

    it('ensureModalA11y runs without error in test environment', () => {
        const originalTypeof = typeof document;
        ;(document as any).body = document.createElement('body');
        ensureModalA11y();
        __resetModalA11yForTests();
    });
});
