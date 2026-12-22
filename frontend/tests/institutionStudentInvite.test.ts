import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Student = {
    id: string;
    name: string;
    email: string;
    status: string;
    auth_user_id: string | null;
};

const institutionId = '33333333-3333-4333-a333-333333333333';
const studentId = '44444444-4444-4444-a444-444444444444';

const state: {
    student: Student;
    existingUsers: Array<{ id: string; email: string }>;
    listUsersError: string | null;
    createUserAlreadyExists: boolean;
} = {
    student: {
        id: studentId,
        name: 'Jane Student',
        email: 'student@example.edu',
        status: 'active',
        auth_user_id: null,
    },
    existingUsers: [],
    listUsersError: null,
    createUserAlreadyExists: false,
};

vi.mock('@supabase/supabase-js', () => ({
    createClient: vi.fn((_url: string, key: string) => {
        if (key === 'anon-key') {
            return {
                auth: {
                    getUser: vi.fn(async () => ({
                        data: { user: { id: 'institution-user-id' } },
                        error: null,
                    })),
                },
            };
        }

        return {
            auth: {
                admin: {
                    createUser: vi.fn(async ({ email }: { email: string }) => {
                        if (
                            state.createUserAlreadyExists ||
                            state.existingUsers.some(
                                (user) =>
                                    user.email.toLowerCase() === email.trim().toLowerCase(),
                            )
                        ) {
                            return {
                                data: null,
                                error: {
                                    message:
                                        'A user with this email address has already been registered',
                                },
                            };
                        }
                        return {
                            data: {
                                user: {
                                    id: 'new-student-user',
                                    email,
                                },
                            },
                            error: null,
                        };
                    }),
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
                    generateLink: vi.fn(async () => ({
                        data: {
                            properties: {
                                action_link:
                                    'https://example.supabase.co/auth/v1/verify?token=single-use-student',
                            },
                        },
                        error: null,
                    })),
                },
            },
            from: vi.fn((tableName: string) => ({
                select: vi.fn(() => {
                    const resolve = async () => {
                        if (tableName === 'institution_users') {
                            return {
                                data: {
                                    institution_id: institutionId,
                                    role: 'owner',
                                    status: 'active',
                                },
                                error: null,
                            };
                        }
                        if (tableName === 'students') {
                            return { data: state.student, error: null };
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
                update: vi.fn((updates: Record<string, unknown>) => ({
                    eq: vi.fn(() => ({
                        eq: vi.fn(async () => {
                            if (tableName === 'students') {
                                Object.assign(state.student, updates);
                            }
                            return { error: null };
                        }),
                    })),
                })),
                upsert: vi.fn(async () => ({ error: null })),
                insert: vi.fn(async () => ({ error: null })),
            })),
        };
    }),
}));

describe('POST /api/institution/students/[id]/invite', () => {
    beforeEach(() => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

        state.student = {
            id: studentId,
            name: 'Jane Student',
            email: 'student@example.edu',
            status: 'active',
            auth_user_id: null,
        };
        state.existingUsers = [];
        state.listUsersError = null;
        state.createUserAlreadyExists = false;
    });

    function inviteRequest() {
        return new NextRequest(
            `http://localhost:3000/api/institution/students/${studentId}/invite`,
            {
                method: 'POST',
                headers: new Headers({
                    authorization: 'Bearer valid-institution-token',
                }),
            },
        );
    }

    it('finds an existing student account beyond page 1 with a case-insensitive email match', async () => {
        state.existingUsers = [
            ...Array.from({ length: 1000 }, (_, index) => ({
                id: `filler-${index}`,
                email: `filler-${index}@example.com`,
            })),
            { id: 'student-user-existing', email: 'Student@Example.EDU' },
        ];

        const { POST } = await import(
            '../src/app/api/institution/students/[id]/invite/route'
        );

        const response = await POST(inviteRequest(), {
            params: Promise.resolve({ id: studentId }),
        });

        expect(response.status).toBe(200);
        const json = await response.json();
        expect(json.success).toBe(true);
        expect(json.email).toBe('student@example.edu');
        expect(state.student.auth_user_id).toBe('student-user-existing');
    });

    it('stops cleanly after the final page when the student account is missing', async () => {
        state.createUserAlreadyExists = true;
        state.existingUsers = [{ id: 'someone-else', email: 'someone@example.com' }];

        const { POST } = await import(
            '../src/app/api/institution/students/[id]/invite/route'
        );

        const response = await POST(inviteRequest(), {
            params: Promise.resolve({ id: studentId }),
        });

        expect(response.status).toBe(500);
        const json = await response.json();
        expect(json.success).toBe(false);
        expect(state.student.auth_user_id).toBeNull();
    });

    it('propagates listUsers errors instead of reporting the student as missing', async () => {
        state.createUserAlreadyExists = true;
        state.listUsersError = 'auth lookup failed';

        const { POST } = await import(
            '../src/app/api/institution/students/[id]/invite/route'
        );

        const response = await POST(inviteRequest(), {
            params: Promise.resolve({ id: studentId }),
        });

        expect(response.status).toBe(500);
        const json = await response.json();
        expect(json.success).toBe(false);
        expect(json.error).toContain('auth lookup failed');
        expect(json.error).not.toContain('Student not found');
        expect(state.student.auth_user_id).toBeNull();
    });
});
