import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
    state,
    mockGetServiceRoleClient,
    mockAuthorizeCronRequest,
    mockCaptureException,
    mockRecordMetric,
} = vi.hoisted(() => ({
    state: {
        nonces: [] as Array<{ expires_at: string }>,
    },
    mockGetServiceRoleClient: vi.fn(),
    mockAuthorizeCronRequest: vi.fn(),
    mockCaptureException: vi.fn(),
    mockRecordMetric: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    getServiceRoleClient: mockGetServiceRoleClient,
}));

vi.mock('../src/lib/cronAuth', () => ({
    authorizeCronRequest: mockAuthorizeCronRequest,
}));

vi.mock('../src/lib/debug', () => ({
    structuredLog: vi.fn(),
    captureException: mockCaptureException,
    recordMetric: mockRecordMetric,
}));

import { GET } from '../src/app/api/cron/auth-nonces/route';

function cronRequest(headers: Record<string, string> = {}): NextRequest {
    return new NextRequest('http://localhost:3000/api/cron/auth-nonces', {
        method: 'GET',
        headers,
    });
}

function createSupabaseMock() {
    return {
        from: vi.fn((table: string) => {
            if (table !== 'wallet_claim_nonces') {
                throw new Error(`unexpected table: ${table}`);
            }

            return {
                delete: vi.fn((options: { count: string }) => {
                    expect(options).toEqual({ count: 'exact' });
                    return {
                        lt: vi.fn(async (column: string, cutoff: string) => {
                            expect(column).toBe('expires_at');
                            const cutoffTime = Date.parse(cutoff);
                            const expired = state.nonces.filter(
                                (nonce) => Date.parse(nonce.expires_at) < cutoffTime,
                            );
                            state.nonces = state.nonces.filter(
                                (nonce) => Date.parse(nonce.expires_at) >= cutoffTime,
                            );
                            return { count: expired.length, error: null };
                        }),
                    };
                }),
            };
        }),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    state.nonces = [];
    mockAuthorizeCronRequest.mockReturnValue({ ok: true });
    mockCaptureException.mockResolvedValue(undefined);
    mockRecordMetric.mockResolvedValue(undefined);
    mockGetServiceRoleClient.mockReturnValue(createSupabaseMock());
});

describe('GET /api/cron/auth-nonces', () => {
    it('rejects unauthorized calls before accessing the database', async () => {
        mockAuthorizeCronRequest.mockReturnValue({
            ok: false,
            status: 401,
            error: 'Unauthorized',
        });

        const response = await GET(cronRequest());

        expect(response.status).toBe(401);
        expect(mockGetServiceRoleClient).not.toHaveBeenCalled();
    });

    it('purges expired rows, preserves active nonces, and is safe to repeat', async () => {
        state.nonces = [
            { expires_at: '2026-01-01T00:00:00.000Z' },
            { expires_at: '2026-01-02T00:00:00.000Z' },
            { expires_at: '2999-01-01T00:00:00.000Z' },
        ];

        const firstResponse = await GET(cronRequest({ 'x-request-id': 'run-1' }));
        const firstBody = await firstResponse.json();
        const secondResponse = await GET(cronRequest({ 'x-request-id': 'run-2' }));
        const secondBody = await secondResponse.json();

        expect(firstResponse.status).toBe(200);
        expect(firstBody).toMatchObject({ success: true, deletedRows: 2 });
        expect(secondResponse.status).toBe(200);
        expect(secondBody).toMatchObject({ success: true, deletedRows: 0 });
        expect(state.nonces).toEqual([{ expires_at: '2999-01-01T00:00:00.000Z' }]);
        expect(mockRecordMetric).toHaveBeenNthCalledWith(
            1,
            'auth_nonce_cleanup.succeeded',
            1,
            expect.objectContaining({ requestId: 'run-1', deletedRows: 2 }),
        );
        expect(mockRecordMetric).toHaveBeenNthCalledWith(
            2,
            'auth_nonce_cleanup.succeeded',
            1,
            expect.objectContaining({ requestId: 'run-2', deletedRows: 0 }),
        );
    });

    it('reports database failures and emits a failure metric', async () => {
        mockGetServiceRoleClient.mockReturnValue({
            from: vi.fn(() => ({
                delete: vi.fn(() => ({
                    lt: vi.fn(async () => ({
                        count: null,
                        error: { message: 'database unavailable' },
                    })),
                })),
            })),
        });

        const response = await GET(cronRequest({ 'x-request-id': 'failed-run' }));

        expect(response.status).toBe(500);
        expect(await response.json()).toMatchObject({ success: false });
        expect(mockCaptureException).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'database unavailable' }),
            expect.objectContaining({ context: 'GET /api/cron/auth-nonces' }),
        );
        expect(mockRecordMetric).toHaveBeenCalledWith(
            'auth_nonce_cleanup.failed',
            1,
            expect.objectContaining({ requestId: 'failed-run' }),
        );
    });

    it('is scheduled daily at 04:00 UTC', () => {
        const config = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as {
            crons: Array<{ path: string; schedule: string }>;
        };

        expect(config.crons).toContainEqual({
            path: '/api/cron/auth-nonces',
            schedule: '0 4 * * *',
        });
    });
});
