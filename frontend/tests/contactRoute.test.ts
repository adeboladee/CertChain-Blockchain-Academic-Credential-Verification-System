import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '@/lib/rateLimit';

const { mockGetServiceRoleClient, mockInsert, mockCount } = vi.hoisted(() => ({
    mockGetServiceRoleClient: vi.fn(),
    mockInsert: vi.fn(),
    mockCount: vi.fn(),
}));

vi.mock('@/lib/serverAuth', () => ({
    getServiceRoleClient: mockGetServiceRoleClient,
}));

vi.mock('@/lib/debug', () => ({
    captureException: vi.fn(),
    structuredLog: vi.fn(),
}));

import { POST } from '../src/app/api/contact/route';

let requestNumber = 0;

function contactRequest(body: Record<string, unknown>) {
    requestNumber += 1;
    return new NextRequest('http://localhost/api/contact', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-forwarded-for': `198.51.100.${requestNumber}`,
        },
        body: JSON.stringify(body),
    });
}

function validBody(overrides: Record<string, unknown> = {}) {
    return {
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        message: 'Please help with my credential.',
        startedAt: Date.now() - 10_000,
        ...overrides,
    };
}

beforeEach(() => {
    process.env.VERIFICATION_LOG_HASH_SECRET = 'test-contact-secret';
    resetRateLimitStore();
    mockInsert.mockReset().mockResolvedValue({ error: null });
    mockCount.mockReset().mockResolvedValue({ count: 0, error: null });
    mockGetServiceRoleClient.mockClear().mockReturnValue({
        from: vi.fn((table: string) => {
            if (table !== 'contact_messages') {
                throw new Error(`unexpected table: ${table}`);
            }
            return {
                select: vi.fn(() => ({
                    eq: vi.fn(() => ({ gte: mockCount })),
                })),
                insert: mockInsert,
            };
        }),
    });
});

describe('POST /api/contact', () => {
    it('rejects overlong fields with field errors before inserting', async () => {
        const response = await POST(
            contactRequest(
                validBody({
                    name: 'n'.repeat(101),
                    email: `${'a'.repeat(250)}@x.com`,
                    message: 'm'.repeat(5001),
                }),
            ),
        );

        expect(response.status).toBe(400);
        const payload = await response.json();
        expect(payload.fieldErrors).toMatchObject({
            name: 'Name must be 100 characters or fewer.',
            email: 'Email must be 254 characters or fewer.',
            message: 'Message must be 5000 characters or fewer.',
        });
        expect(mockGetServiceRoleClient).not.toHaveBeenCalled();
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it('normalizes whitespace before storing a valid submission', async () => {
        const response = await POST(
            contactRequest(
                validBody({
                    name: '  Ada   Lovelace \n',
                    email: '  ADA@EXAMPLE.COM ',
                    message: '  Please   help.\r\n  I   need my credential.  ',
                }),
            ),
        );

        expect(response.status).toBe(200);
        expect(mockInsert).toHaveBeenCalledWith({
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            message: 'Please help.\nI need my credential.',
            ip_hash: expect.any(String),
            user_agent: null,
        });
    });

    it('returns success without inserting when the honeypot field is filled', async () => {
        const response = await POST(
            contactRequest(
                validBody({
                    company: 'Spam Co',
                }),
            ),
        );

        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload).toMatchObject({ ok: true });
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it('returns success without inserting when the form is submitted too quickly', async () => {
        const response = await POST(
            contactRequest(
                validBody({
                    startedAt: Date.now(),
                }),
            ),
        );

        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload).toMatchObject({ ok: true });
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it('returns 429 without inserting when the in-memory rate limit is exceeded', async () => {
        let lastResponse: Response | undefined;
        for (let i = 0; i < 20; i += 1) {
            lastResponse = await POST(contactRequest(validBody()));
            if (lastResponse.status === 429) {
                break;
            }
        }

        expect(lastResponse?.status).toBe(429);
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it('returns 429 without inserting when the DB flood count is exceeded', async () => {
        mockCount.mockResolvedValue({ count: 1000, error: null });

        const response = await POST(contactRequest(validBody()));

        expect(response.status).toBe(429);
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it('accepts a valid submission and inserts the normalized row', async () => {
        const response = await POST(
            contactRequest(
                validBody({
                    name: '  Grace   Hopper ',
                    email: '  GRACE@EXAMPLE.COM ',
                    message: '  Hello   there.  ',
                }),
            ),
        );

        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload).toMatchObject({ ok: true });
        expect(mockInsert).toHaveBeenCalledTimes(1);
        expect(mockInsert).toHaveBeenCalledWith({
            name: 'Grace Hopper',
            email: 'grace@example.com',
            message: 'Hello there.',
            ip_hash: expect.any(String),
            user_agent: null,
        });
    });
});
