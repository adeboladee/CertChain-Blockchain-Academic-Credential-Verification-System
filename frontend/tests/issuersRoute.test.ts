/**
 * Tests for Issue #171 — Public Issuer Trust Registry
 * Covers the GET /api/issuers route handler.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module-level mocks (hoisted by Vitest before imports)
// ---------------------------------------------------------------------------
vi.mock('@/lib/runtimeConfig', () => ({
    runtimeConfig: {
        supabase: { url: 'https://test.supabase.co', anonKey: 'test-anon-key' },
        isProduction: false,
        stellar: {},
        contracts: {},
        ipfs: { gatewayUrl: '' },
        debug: { enableLogs: false },
    },
    serverRuntimeConfig: {
        admin: { emailAllowlist: [] },
        auth: { serviceRoleKey: '' },
        ipfs: { jwt: '' },
        verification: { hashSecret: '' },
        debug: { enableLogs: false },
    },
}));

vi.mock('@/lib/rateLimit', () => ({
    enforceRateLimit: vi.fn().mockReturnValue(null), // no rate-limit block
}));

vi.mock('@supabase/supabase-js', () => ({
    createClient: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('GET /api/issuers — route handler', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const { GET } = await import('@/app/api/issuers/route');

    const mockVerifiedIssuers = [
        {
            id: 'inst-1',
            name: 'State University',
            wallet_address: 'GABCDE',
            authorization_tx_hash: 'txhash1',
            created_at: '2025-01-15T10:00:00Z',
        },
        {
            id: 'inst-2',
            name: 'Tech College',
            wallet_address: null,
            authorization_tx_hash: null,
            created_at: '2025-03-20T08:00:00Z',
        },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns 200 with issuer list when Supabase succeeds', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: mockVerifiedIssuers, error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.issuers).toHaveLength(2);
        expect(body.issuers[0].name).toBe('State University');
        expect(body.issuers[0].created_at).toBe('2025-01-15T10:00:00Z');
        expect(body.issuers[0]).not.toHaveProperty('verified_at');
    });

    it('exposes created_at (not verified_at) and omits email', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: [mockVerifiedIssuers[0]], error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        const body = await res.json();

        const issuer = body.issuers[0];
        expect(issuer).toHaveProperty('created_at', '2025-01-15T10:00:00Z');
        expect(issuer).not.toHaveProperty('verified_at');    // no verification timestamp is stored
        expect(issuer).not.toHaveProperty('email');          // PII must not be exposed
    });

    it('pins the exact issuer JSON shape (field names and nullability)', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: mockVerifiedIssuers, error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        const body = await res.json();

        expect(Object.keys(body).sort()).toEqual(['issuers', 'success']);
        for (const issuer of body.issuers) {
            expect(Object.keys(issuer).sort()).toEqual(
                ['authorization_tx_hash', 'id', 'name', 'verified_at', 'wallet_address'],
            );
        }
        // Nullable fields must serialize as null, not be dropped or coerced.
        expect(body.issuers[1].wallet_address).toBeNull();
        expect(body.issuers[1].authorization_tx_hash).toBeNull();
        expect(typeof body.issuers[0].id).toBe('string');
        expect(typeof body.issuers[0].name).toBe('string');
    });

    it('returns an empty issuers array (not null) when no institutions are verified', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body).toEqual({ success: true, issuers: [] });
    });

    it('treats a null data payload from Supabase as an empty registry', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.issuers).toEqual([]);
    });

    it('queries only verified institutions, newest first, with public columns', async () => {
        const order = vi.fn().mockResolvedValue({ data: [], error: null });
        const eq = vi.fn().mockReturnValue({ order });
        const select = vi.fn().mockReturnValue({ eq });
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({ select }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        await GET(req);

        expect(select).toHaveBeenCalledWith('id, name, wallet_address, authorization_tx_hash, created_at');
        expect(eq).toHaveBeenCalledWith('verified', true);
        expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
    });

    it('returns 503 when Supabase config is missing', async () => {
        // Temporarily override to simulate missing config
        const { runtimeConfig } = await import('@/lib/runtimeConfig');
        const original = { ...runtimeConfig.supabase };
        runtimeConfig.supabase.url = '';

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        expect(res.status).toBe(503);

        runtimeConfig.supabase.url = original.url;
    });

    it('returns 500 when Supabase query errors', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: null, error: { message: 'DB error' } }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.success).toBe(false);
    });

    it('sets Cache-Control header on successful response', async () => {
        vi.mocked(createClient).mockReturnValue({
            from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                order: vi.fn().mockResolvedValue({ data: mockVerifiedIssuers, error: null }),
            }),
        } as never);

        const req = new Request('http://localhost/api/issuers');
        // @ts-expect-error NextRequest vs Request
        const res = await GET(req);
        expect(res.headers.get('Cache-Control')).toContain('max-age=300');
    });
});
