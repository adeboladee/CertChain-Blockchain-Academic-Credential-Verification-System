import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '@/lib/rateLimit';

/* ── Hoisted mocks ──────────────────────────────────────────────────────── */

const { mockGetServiceRoleClient, mockStructuredLog } = vi.hoisted(() => ({
    mockGetServiceRoleClient: vi.fn(),
    mockStructuredLog: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    getServiceRoleClient: mockGetServiceRoleClient,
}));

vi.mock('../src/lib/debug', () => ({
    structuredLog: mockStructuredLog,
    captureException: vi.fn(),
}));

import { createUnsubscribeToken } from '../src/lib/notificationUnsubscribe';
import { buildCredentialIssuedEmail } from '../src/lib/emailTemplates';
import { sendEmail } from '../src/lib/email';

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';

type MockState = {
    updateCalls: Array<{ userId: string; prefs: Record<string, boolean> }>;
    profiles: Record<string, { notification_preferences: Record<string, boolean> } | undefined>;
    updateError: { message: string } | null;
};

let state: MockState;

function buildSupabaseMock() {
    return {
        from: vi.fn((table: string) => {
            if (table !== 'profiles') {
                throw new Error(`unexpected table: ${table}`);
            }

            return {
                select: vi.fn(() => ({
                    eq: vi.fn((_col: string, val: string) => ({
                        single: vi.fn(async () => {
                            const profile = state.profiles[val];
                            return { data: profile ?? null, error: profile ? null : { message: 'not found' } };
                        }),
                    })),
                })),
                update: vi.fn((newPrefs: Record<string, boolean>) => ({
                    eq: vi.fn(async (_col: string, val: string) => {
                        state.updateCalls.push({ userId: val, prefs: newPrefs });
                        return { error: state.updateError };
                    }),
                })),
            };
        }),
    };
}

let ipCounter = 0;
function unsubscribeRequest(
    method: 'GET' | 'POST',
    params: Record<string, string>,
): NextRequest {
    ipCounter += 1;
    const url = new URL('http://localhost:3000/api/account/notifications/unsubscribe');
    for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
    }

    return new NextRequest(url, {
        method,
        headers: { 'x-forwarded-for': `203.0.113.${ipCounter % 250}` },
    });
}

function emailLinkRequest(method: 'GET' | 'POST', url: URL): NextRequest {
    ipCounter += 1;
    return new NextRequest(url, {
        method,
        headers: { 'x-forwarded-for': `203.0.113.${ipCounter % 250}` },
    });
}

beforeEach(() => {
    process.env.VERIFICATION_LOG_HASH_SECRET = 'test-unsubscribe-secret';
    resetRateLimitStore();
    mockStructuredLog.mockClear();

    state = {
        updateCalls: [],
        profiles: {
            [USER_A]: { notification_preferences: { email_issued: true, email_revoked: true, email_verified: true } },
            [USER_B]: { notification_preferences: { email_issued: true, email_revoked: true, email_verified: true } },
        },
        updateError: null,
    };

    mockGetServiceRoleClient.mockReturnValue(buildSupabaseMock());
});

const originalResendApiKey = process.env.RESEND_API_KEY;

afterEach(() => {
    vi.unstubAllGlobals();
    if (originalResendApiKey === undefined) {
        delete process.env.RESEND_API_KEY;
    } else {
        process.env.RESEND_API_KEY = originalResendApiKey;
    }
});

describe('GET /api/account/notifications/unsubscribe', () => {
    it('does not mutate anything for a bare userId with no token (the original IDOR)', async () => {
        const { GET } = await import('../src/app/api/account/notifications/unsubscribe/route');

        const response = await GET(unsubscribeRequest('GET', { userId: USER_A }));

        expect(response.status).toBe(307); // NextResponse.redirect default
        expect(state.updateCalls).toHaveLength(0);
    });

    it('does not mutate anything for a forged/garbage token', async () => {
        const { GET } = await import('../src/app/api/account/notifications/unsubscribe/route');

        const response = await GET(
            unsubscribeRequest('GET', { userId: USER_A, token: 'not-a-real-token' }),
        );

        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toContain('error=true');
        expect(state.updateCalls).toHaveLength(0);
    });

    it('does not mutate anything even with a valid token (state changes on POST only)', async () => {
        const { GET } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const token = createUnsubscribeToken(USER_A);

        const response = await GET(unsubscribeRequest('GET', { userId: USER_A, token }));

        expect(response.status).toBe(200);
        const html = await response.text();
        expect(html).toContain('<form');
        expect(state.updateCalls).toHaveLength(0);
    });
});

describe('POST /api/account/notifications/unsubscribe', () => {
    it('rejects a bare userId with no token and mutates nothing', async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');

        const response = await POST(unsubscribeRequest('POST', { userId: USER_A }));

        expect(response.status).toBe(401);
        expect(state.updateCalls).toHaveLength(0);
    });

    it("rejects user A's token being replayed against user B's id", async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const tokenForA = createUnsubscribeToken(USER_A);

        const response = await POST(
            unsubscribeRequest('POST', { userId: USER_B, token: tokenForA }),
        );

        expect(response.status).toBe(401);
        expect(state.updateCalls).toHaveLength(0);
    });

    it('rejects an expired token', async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const expiredToken = createUnsubscribeToken(USER_A, Date.now() - 31 * 24 * 60 * 60 * 1000);

        const response = await POST(
            unsubscribeRequest('POST', { userId: USER_A, token: expiredToken }),
        );

        expect(response.status).toBe(401);
        expect(state.updateCalls).toHaveLength(0);
    });

    it('rejects a tampered token and mutates nothing', async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const validToken = createUnsubscribeToken(USER_A);
        const tamperedToken = `${validToken.slice(0, -1)}${validToken.endsWith('0') ? '1' : '0'}`;

        const response = await POST(
            unsubscribeRequest('POST', { userId: USER_A, token: tamperedToken }),
        );

        expect(response.status).toBe(401);
        expect(state.updateCalls).toHaveLength(0);
    });

    it("updates only the token's own user when the token is valid", async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const token = createUnsubscribeToken(USER_A);

        const response = await POST(unsubscribeRequest('POST', { userId: USER_A, token }));

        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toContain('unsubscribed=true');
        expect(state.updateCalls).toHaveLength(1);
        expect(state.updateCalls[0]).toMatchObject({
            userId: USER_A,
            prefs: {
                notification_preferences: {
                    email_issued: false,
                    email_revoked: false,
                    email_verified: false,
                },
            },
        });
    });

    it('redirects to an error state when the preference update fails (issue #312)', async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const token = createUnsubscribeToken(USER_A);
        state.updateError = { message: 'db write failed' };

        const response = await POST(unsubscribeRequest('POST', { userId: USER_A, token }));

        expect(response.status).toBe(307);
        const location = response.headers.get('location') ?? '';
        expect(location).toContain('error=true');
        expect(location).not.toContain('unsubscribed=true');
        expect(state.updateCalls).toHaveLength(1);
        expect(
            mockStructuredLog.mock.calls.some((call) => String(call[0]).includes('unsubscribed')),
        ).toBe(false);
    });

    it('enforces a per-account quota across rotating IPs and returns 429 without mutating', async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const token = createUnsubscribeToken(USER_A);

        // Each request comes from a fresh IP, so only the per-account bucket can trip.
        for (let i = 0; i < 10; i += 1) {
            const response = await POST(unsubscribeRequest('POST', { userId: USER_A, token }));
            expect(response.status).toBe(307);
        }

        const limited = await POST(unsubscribeRequest('POST', { userId: USER_A, token }));
        expect(limited.status).toBe(429);
        expect(limited.headers.get('Retry-After')).toBeTruthy();
        expect(state.updateCalls).toHaveLength(10);
    });

    it("does not let one account's quota block a different account", async () => {
        const { POST } = await import('../src/app/api/account/notifications/unsubscribe/route');

        for (let i = 0; i < 10; i += 1) {
            await POST(unsubscribeRequest('POST', { userId: USER_A, token: createUnsubscribeToken(USER_A) }));
        }
        const limited = await POST(unsubscribeRequest('POST', { userId: USER_A, token: createUnsubscribeToken(USER_A) }));
        expect(limited.status).toBe(429);

        const response = await POST(unsubscribeRequest('POST', { userId: USER_B, token: createUnsubscribeToken(USER_B) }));
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toContain('unsubscribed=true');
    });
});

describe('unsubscribe email flow', () => {
    it('uses the emailed tokenized link to unsubscribe and rejects a tampered link', async () => {
        const mockMailDelivery = vi.fn().mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', mockMailDelivery);
        process.env.RESEND_API_KEY = 'test-resend-key';

        const html = buildCredentialIssuedEmail(
            'Jane Doe',
            'Test University',
            'https://credentials.example/verify/1',
            USER_A,
        );
        expect(await sendEmail({ to: 'jane@example.edu', subject: 'Credential issued', html })).toBe(
            true,
        );
        expect(mockMailDelivery).toHaveBeenCalledOnce();

        const delivery = JSON.parse(
            String(mockMailDelivery.mock.calls[0]?.[1]?.body),
        ) as { html: string };
        const href = delivery.html.match(
            /<a href="([^"]*\/api\/account\/notifications\/unsubscribe\?[^"]+)">Manage your notification preferences<\/a>/,
        )?.[1];
        expect(href).toBeDefined();
        if (!href) throw new Error('Email did not contain an unsubscribe link');

        const unsubscribeUrl = new URL(href);
        expect(unsubscribeUrl.searchParams.get('userId')).toBe(USER_A);
        expect(unsubscribeUrl.searchParams.get('token')).toBeTruthy();

        const { GET, POST } = await import('../src/app/api/account/notifications/unsubscribe/route');
        const confirmation = await GET(emailLinkRequest('GET', unsubscribeUrl));
        expect(confirmation.status).toBe(200);
        expect(state.updateCalls).toHaveLength(0);

        const response = await POST(emailLinkRequest('POST', unsubscribeUrl));
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toContain('unsubscribed=true');
        expect(state.updateCalls).toHaveLength(1);
        expect(state.updateCalls[0]?.userId).toBe(USER_A);
        expect(state.updateCalls[0]?.prefs).toMatchObject({
            notification_preferences: {
                email_issued: false,
                email_revoked: false,
                email_verified: false,
            },
        });

        const tamperedUrl = new URL(unsubscribeUrl);
        tamperedUrl.searchParams.set(
            'token',
            `${tamperedUrl.searchParams.get('token')}tampered`,
        );
        const rejected = await POST(emailLinkRequest('POST', tamperedUrl));
        expect(rejected.status).toBe(401);
        expect(state.updateCalls).toHaveLength(1);
    });
});
