import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockOr, mockGetServiceRoleClient } = vi.hoisted(() => ({
    mockOr: vi.fn(),
    mockGetServiceRoleClient: vi.fn(),
}));

vi.mock('@/lib/serverAuth', () => ({
    requireAuthenticatedRequest: vi.fn().mockResolvedValue({
        ok: true,
        userId: 'user-student-search',
        user: { id: 'user-student-search' },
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
    canWrite: vi.fn().mockReturnValue(true),
}));

vi.mock('@/lib/debug', () => ({
    captureException: vi.fn(),
    structuredLog: vi.fn(),
}));

import { GET } from '@/app/api/institution/students/route';

function makeRequest(search: string): Request {
    const url = new URL('http://localhost/api/institution/students');
    url.searchParams.set('search', search);
    return new Request(url.toString(), { headers: { 'x-forwarded-for': '198.51.100.7' } });
}

function makeSupabase() {
    const query: Record<string, unknown> = {};
    const chainable = ['select', 'eq', 'order', 'range'];
    for (const method of chainable) query[method] = () => query;
    query.or = (filter: string) => {
        mockOr(filter);
        return query;
    };
    query.then = (resolve: (value: unknown) => void) =>
        resolve({ data: [], error: null, count: 0 });

    return { from: () => query };
}

async function filterFor(search: string): Promise<string> {
    const response = await GET(makeRequest(search) as Parameters<typeof GET>[0]);
    expect(response.status).toBe(200);
    expect(mockOr).toHaveBeenCalledTimes(1);
    return mockOr.mock.calls[0][0] as string;
}

function expectedFilter(term: string): string {
    return [
        'name',
        'email',
        'student_ref',
        'wallet_address',
    ].map((column) => `${column}.ilike.%${term}%`).join(',');
}

describe('GET /api/institution/students LIKE search escaping', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetServiceRoleClient.mockReturnValue(makeSupabase());
    });

    it('preserves ordinary partial searches', async () => {
        await expect(filterFor('Alice')).resolves.toBe(expectedFilter('Alice'));
    });

    it('matches a percent sign literally instead of treating it as a wildcard', async () => {
        await expect(filterFor('A%20')).resolves.toBe(expectedFilter('A\\%20'));
    });

    it('matches an underscore literally instead of treating it as a single-character wildcard', async () => {
        await expect(filterFor('A_B')).resolves.toBe(expectedFilter('A\\_B'));
    });

    it('escapes percent, underscore, and the LIKE escape character together', async () => {
        await expect(filterFor('A%_\\B')).resolves.toBe(expectedFilter('A\\%\\_\\\\B'));
    });

    it('continues neutralizing PostgREST OR delimiters', async () => {
        const filter = await filterFor('Alice,student_ref.eq.other(1)');

        expect(filter).toBe(expectedFilter('Alice student\\_ref.eq.other 1'));
        expect(filter.split(',')).toHaveLength(4);
    });

    it('skips the filter when escaping leaves no searchable text', async () => {
        const response = await GET(makeRequest(',()') as Parameters<typeof GET>[0]);

        expect(response.status).toBe(200);
        expect(mockOr).not.toHaveBeenCalled();
    });
});
