import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRange, mockGetServiceRoleClient } = vi.hoisted(() => ({
    mockRange: vi.fn(),
    mockGetServiceRoleClient: vi.fn(),
}));

vi.mock('@/lib/serverAuth', () => ({
    requireAuthenticatedRequest: vi.fn().mockResolvedValue({
        ok: true,
        userId: 'user-inst-pagination',
        user: { id: 'user-inst-pagination' },
        accessToken: 'tok',
    }),
    hasServiceRoleEnv: () => true,
    getServiceRoleClient: mockGetServiceRoleClient,
}));

vi.mock('@/lib/rateLimit', () => ({
    enforceRateLimit: vi.fn().mockResolvedValue(null),
    resetRateLimitStore: vi.fn(),
}));

vi.mock('@/lib/institutionMembership', () => ({
    resolveInstitutionForUser: vi.fn().mockResolvedValue({
        institutionId: 'inst-1',
        role: 'admin',
    }),
}));

vi.mock('@/lib/debug', () => ({
    captureException: vi.fn(),
    structuredLog: vi.fn(),
}));

import { GET } from '@/app/api/institution/credentials/route';

function makeRequest(params: Record<string, string> = {}): Request {
    const url = new URL('http://localhost/api/institution/credentials');
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return new Request(url.toString(), { headers: { 'x-forwarded-for': '198.51.100.9' } });
}

function makeSupabase(count: number) {
    const query: Record<string, unknown> = {};
    const chainable = ['select', 'eq', 'order', 'gte', 'lte', 'or'];
    for (const method of chainable) query[method] = () => query;
    query.range = (from: number, to: number) => {
        mockRange(from, to);
        return query;
    };
    query.then = (resolve: (value: unknown) => void) =>
        resolve({ data: [], error: null, count });

    return { from: () => query };
}

describe('GET /api/institution/credentials pagination bounds', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetServiceRoleClient.mockReturnValue(makeSupabase(250));
    });

    it('uses page 1 and pageSize 20 by default', async () => {
        const res = await GET(makeRequest() as Parameters<typeof GET>[0]);
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(mockRange).toHaveBeenCalledWith(0, 19);
        expect(body).toMatchObject({ page: 1, pageSize: 20, total: 250, totalPages: 13 });
    });

    it('clamps pageSize above the maximum of 100', async () => {
        const res = await GET(makeRequest({ pageSize: '5000' }) as Parameters<typeof GET>[0]);
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(mockRange).toHaveBeenCalledWith(0, 99);
        expect(body.pageSize).toBe(100);
        expect(body.totalPages).toBe(3);
    });

    it('accepts pageSize exactly at the maximum of 100', async () => {
        const res = await GET(makeRequest({ pageSize: '100' }) as Parameters<typeof GET>[0]);
        const body = await res.json();

        expect(body.pageSize).toBe(100);
        expect(mockRange).toHaveBeenCalledWith(0, 99);
    });

    it('clamps pageSize below the minimum of 1', async () => {
        for (const pageSize of ['0', '-5']) {
            mockRange.mockClear();
            const res = await GET(makeRequest({ pageSize }) as Parameters<typeof GET>[0]);
            const body = await res.json();

            expect(body.pageSize).toBe(1);
            expect(mockRange).toHaveBeenCalledWith(0, 0);
        }
    });

    it('falls back to the default pageSize for non-numeric input', async () => {
        const res = await GET(makeRequest({ pageSize: 'abc' }) as Parameters<typeof GET>[0]);
        const body = await res.json();

        expect(body.pageSize).toBe(20);
        expect(mockRange).toHaveBeenCalledWith(0, 19);
    });

    it('clamps page below 1 to the first page', async () => {
        for (const page of ['0', '-3', 'xyz']) {
            mockRange.mockClear();
            const res = await GET(makeRequest({ page }) as Parameters<typeof GET>[0]);
            const body = await res.json();

            expect(body.page).toBe(1);
            expect(mockRange).toHaveBeenCalledWith(0, 19);
        }
    });

    it('computes the offset from page and clamped pageSize', async () => {
        const res = await GET(
            makeRequest({ page: '3', pageSize: '10' }) as Parameters<typeof GET>[0],
        );
        const body = await res.json();

        expect(mockRange).toHaveBeenCalledWith(20, 29);
        expect(body).toMatchObject({ page: 3, pageSize: 10, total: 250, totalPages: 25 });
    });
});
