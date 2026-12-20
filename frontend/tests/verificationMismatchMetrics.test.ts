import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockRecordMetric } = vi.hoisted(() => ({
    mockRecordMetric: vi.fn(),
}));

vi.mock('@/lib/debug', () => ({
    captureException: vi.fn(),
    recordMetric: mockRecordMetric,
}));

import { logVerificationAttempt } from '@/lib/verifyCredential';

describe('verification mismatch metrics', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('emits category-only metrics for mismatch reasons', async () => {
        await logVerificationAttempt(
            null,
            new NextRequest('http://localhost/api/verify/token-123'),
            'token-123',
            'mismatch',
            200,
            {
                mismatchReasons: ['issuer', 'ipfs_integrity'],
            },
        );

        expect(mockRecordMetric).toHaveBeenCalledWith('verification.mismatch', 1, {
            category: 'issuer',
        });
        expect(mockRecordMetric).toHaveBeenCalledWith('verification.mismatch', 1, {
            category: 'ipfs_integrity',
        });
        expect(mockRecordMetric).not.toHaveBeenCalledWith(
            'verification.mismatch',
            1,
            expect.objectContaining({ tokenId: expect.anything() }),
        );
    });
});
