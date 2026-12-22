import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';

const institutionId = '55555555-5555-4555-a555-555555555555';

const state: {
    inviteError: string | null;
    existingUsers: Array<{ id: string; email: string }>;
    listUsersError: string | null;
    linkedUsers: Array<Record<string, unknown>>;
} = {
    inviteError: null,
    existingUsers: [],
    listUsersError: null,
    linkedUsers: [],
};

vi.mock('@supabase/supabase-js', () => ({
    createClient: vi.fn((_url: string, key: string) => {
        if (key === 'anon-key') {
            return {
                auth: {
                    getUser: vi.fn(async () => ({
                        data: { user: { id: 'admin-user-id' } },
                        error: null,
                    })),
                },
            };
        }

        return {
            auth: {
                admin: {
                    getUserById: vi.fn(async () => ({
                        data: { user: { id: 'admin-user-id', email: 'admin@example.com' } },
                        error: null,
                    })),
                    generateLink: vi.fn(
                        async ({ type, email }: { type: string; email: string }) => {
                            if (type === 'invite' && state.inviteError) {
                                return {
                                    data: null,
                                    error: { message: state.inviteError },
                                };
                            }
                            return {
                                data: {
                                    user: { id: 'created-poc-user', email },
                                    properties: {
                                        action_link: `https://example.supabase.co/auth/v1/verify?token=${type}-token`,
                                    },
                                },
                                error: null,
                            };
                        },
                    ),
                    listUsers: vi.fn(
                        async ({ page, perPage }: { page?: number; perPage?: number } = {}) => {
                            if (state.listUsersError) {
                                return {
                                    data: null,
                                    error: { message: state.listUsersError },
                                };
                            }
                            const currentPage = page ?? 1;
                            const pageSize = perPage ?? 50;
                            const start = (currentPage - 1) * pageSize;
                            return {
                                data: {
                                    users: state.existingUsers.slice(start, start + pageSize),
                                },
                                error: null,
                            };
                        },
                    ),
                },
            },
            from: vi.fn((tableName: string) => ({
                select: vi.fn(() => {
                    const resolve = async () => {
                        if (tableName === 'profiles') {
                            return { data: { role: 'admin' }, error: null };
                        }
                        return { data: null, error: null };
                    };
                    const chain: Record<string, unknown> = {
                        eq: vi.fn(() => chain),
                        order: vi.fn(() => chain),
                        limit: vi.fn(() => chain),
                        maybeSingle: vi.fn(resolve),
                        single: vi.fn(resolve),
                    };
                    return chain;
                }),
                insert: vi.fn((data: Record<string, unknown>) => {
                    if (tableName === 'institutions') {
                        return {
                            select: vi.fn(() => ({
                                single: vi.fn(async () => ({
                                    data: { id: institutionId },
                                    error: null,
                                })),
                            })),
                        };
                    }
                    if (tableName === 'institution_users') {
                        state.linkedUsers.push(data);
                    }
                    return Promise.resolve({ error: null });
                }),
            })),
        };
    }),
}));

describe('POST /api/admin/institutions existing-user lookup', () => {
    beforeEach(() => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
        process.env.ADMIN_EMAIL_ALLOWLIST = 'admin@example.com';

        state.inviteError = null;
        state.existingUsers = [];
        state.listUsersError = null;
        state.linkedUsers = [];
    });

    function onboardingRequest(email = 'poc@newuni.edu') {
        return new NextRequest('http://localhost:3000/api/admin/institutions', {
            method: 'POST',
            headers: new Headers({
                authorization: 'Bearer valid-admin-token',
                'content-type': 'application/json',
            }),
            body: JSON.stringify({
                name: 'New University',
                pocName: 'Dr. New POC',
                pocEmail: email,
                walletAddress: Keypair.random().publicKey(),
            }),
        });
    }

    it('finds an existing POC beyond page 1 and links it to the new institution', async () => {
        state.inviteError = 'A user with this email address has already been registered';
        state.existingUsers = [
            ...Array.from({ length: 1000 }, (_, index) => ({
                id: `filler-${index}`,
                email: `filler-${index}@example.com`,
            })),
            { id: 'existing-poc-user', email: 'POC@NewUni.EDU' },
        ];

        const { POST } = await import('../src/app/api/admin/institutions/route');

        const response = await POST(onboardingRequest());

        expect(response.status).toBe(200);
        const json = await response.json();
        expect(json.success).toBe(true);
        expect(json.institutionId).toBe(institutionId);
        expect(json.inviteLink).toContain('recovery-token');
        expect(state.linkedUsers).toHaveLength(1);
        expect(state.linkedUsers[0]).toMatchObject({
            institution_id: institutionId,
            user_id: 'existing-poc-user',
        });
    });

    it('propagates listUsers errors during onboarding lookup', async () => {
        state.inviteError = 'A user with this email address has already been registered';
        state.listUsersError = 'auth pagination failed';

        const { POST } = await import('../src/app/api/admin/institutions/route');

        const response = await POST(onboardingRequest());

        expect(response.status).toBe(500);
        const json = await response.json();
        expect(json.success).toBe(false);
        expect(json.error).toContain('auth pagination failed');
        expect(state.linkedUsers).toHaveLength(0);
    });

    it('stops cleanly after the final page when no existing POC matches', async () => {
        state.inviteError = 'A user with this email address has already been registered';
        state.existingUsers = [{ id: 'someone-else', email: 'someone@example.com' }];

        const { POST } = await import('../src/app/api/admin/institutions/route');

        const response = await POST(onboardingRequest());

        expect(response.status).toBe(500);
        const json = await response.json();
        expect(json.success).toBe(false);
        expect(state.linkedUsers).toHaveLength(0);
    });
});
