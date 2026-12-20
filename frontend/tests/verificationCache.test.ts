import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCaptureException, mockRecordMetric } = vi.hoisted(() => ({
    mockCaptureException: vi.fn(),
    mockRecordMetric: vi.fn(),
}));

vi.mock('@/lib/debug', () => ({
    captureException: mockCaptureException,
    recordMetric: mockRecordMetric,
}));

import { invalidateCachedRevocationStatus } from '@/lib/verificationCache';

describe('verificationCache revocation invalidation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example');
        vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-token');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('deletes the cached revocation value for a token', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', fetchMock);

        await invalidateCachedRevocationStatus('token-123');

        expect(fetchMock).toHaveBeenCalledWith(
            'https://redis.example/del/verify%3Arevoked%3Atoken-123',
            expect.objectContaining({
                method: 'POST',
                headers: { Authorization: 'Bearer test-token' },
            }),
        );
        expect(mockRecordMetric).toHaveBeenCalledWith('verification.cache.invalidate', 1, {
            kind: 'revocation',
            tokenId: 'token-123',
        });
    });
});
