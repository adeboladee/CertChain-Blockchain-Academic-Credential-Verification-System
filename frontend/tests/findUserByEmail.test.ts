import { describe, expect, it, vi } from 'vitest';
import {
    findUserByEmail,
    type AuthAdminLike,
    type AuthEmailUser,
} from '../src/lib/auth/findUserByEmail';

function mockAuth(pages: Record<number, AuthEmailUser[]>) {
    const listUsers = vi.fn(async ({ page }: { page: number; perPage: number }) => ({
        data: { users: pages[page] ?? [] },
        error: null,
    }));
    const supabase = { auth: { admin: { listUsers } } } as unknown as AuthAdminLike;
    return { supabase, listUsers };
}

describe('findUserByEmail', () => {
    it('finds a user on page 2 after exhausting page 1', async () => {
        const { supabase, listUsers } = mockAuth({
            1: [
                { id: 'user-1', email: 'first@example.com' },
                { id: 'user-2', email: 'second@example.com' },
            ],
            2: [
                { id: 'user-3', email: 'target@example.com' },
                { id: 'user-4', email: 'fourth@example.com' },
            ],
        });

        const result = await findUserByEmail(supabase, 'target@example.com', {
            perPage: 2,
        });

        expect(result).toEqual({
            user: { id: 'user-3', email: 'target@example.com' },
            error: null,
        });
        expect(listUsers).toHaveBeenNthCalledWith(1, { page: 1, perPage: 2 });
        expect(listUsers).toHaveBeenNthCalledWith(2, { page: 2, perPage: 2 });
    });

    it('matches case-insensitively after trimming the requested email', async () => {
        const { supabase } = mockAuth({
            1: [{ id: 'user-1', email: 'User@Example.com' }],
        });

        const result = await findUserByEmail(supabase, '  user@example.com  ', {
            perPage: 10,
        });

        expect(result.user?.id).toBe('user-1');
        expect(result.error).toBeNull();
    });

    it('stops cleanly after the final partial page when the user is missing', async () => {
        const { supabase, listUsers } = mockAuth({
            1: [
                { id: 'user-1', email: 'one@example.com' },
                { id: 'user-2', email: 'two@example.com' },
            ],
            2: [{ id: 'user-3', email: 'three@example.com' }],
        });

        const result = await findUserByEmail(supabase, 'missing@example.com', {
            perPage: 2,
        });

        expect(result).toEqual({ user: null, error: null });
        expect(listUsers).toHaveBeenCalledTimes(2);
    });

    it('propagates listUsers errors instead of reporting not found', async () => {
        const error = { message: 'auth service unavailable' };
        const listUsers = vi.fn(async () => ({ data: { users: [] }, error }));
        const supabase = { auth: { admin: { listUsers } } } as unknown as AuthAdminLike;

        const result = await findUserByEmail(supabase, 'user@example.com');

        expect(result).toEqual({ user: null, error });
        expect(listUsers).toHaveBeenCalledTimes(1);
    });

    it('stops at the maxPages safety cap', async () => {
        const listUsers = vi.fn(async ({ page, perPage }: { page: number; perPage: number }) => ({
            data: {
                users: Array.from({ length: perPage }, (_, index) => ({
                    id: `page-${page}-${index}`,
                    email: `page-${page}-${index}@example.com`,
                })),
            },
            error: null,
        }));
        const supabase = { auth: { admin: { listUsers } } } as unknown as AuthAdminLike;

        const result = await findUserByEmail(supabase, 'missing@example.com', {
            perPage: 2,
            maxPages: 3,
        });

        expect(result).toEqual({ user: null, error: null });
        expect(listUsers).toHaveBeenCalledTimes(3);
    });
});
