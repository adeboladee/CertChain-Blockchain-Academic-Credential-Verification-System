import { describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from '../src/lib/clipboard';

describe('copyTextToClipboard (#299)', () => {
    it('reports success when the clipboard write resolves', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        const result = await copyTextToClipboard('https://example.edu/verify', { writeText });
        expect(writeText).toHaveBeenCalledWith('https://example.edu/verify');
        expect(result.ok).toBe(true);
    });

    it('reports failure instead of claiming success when the write throws', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('permission denied'));
        const result = await copyTextToClipboard('https://example.edu/verify', { writeText });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/permission denied/);
    });

    it('reports failure when no clipboard is available', async () => {
        const result = await copyTextToClipboard('x', undefined);
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/not available/i);
    });
});
