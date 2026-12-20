import { describe, expect, it } from 'vitest';
import { claimBackfillResult } from '../src/lib/claimBackfillResult';

describe('claimBackfillResult (#292)', () => {
    it('returns a success result for a valid backfill', () => {
        const result = claimBackfillResult('student-123', 'GD4CT6FQBUTCG7A3X3QAYXZSZLLJYPMKJNIBD7UCTLKV7MX4XK66OIHU');
        expect(result.success).toBe(true);
        expect(result.studentId).toBe('student-123');
    });
});
