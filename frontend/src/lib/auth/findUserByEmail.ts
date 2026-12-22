export interface AuthEmailUser {
    id: string;
    email?: string | null;
}

export interface AuthAdminLike {
    auth: {
        admin: {
            listUsers(options: { page: number; perPage: number }): PromiseLike<{
                data: { users: ReadonlyArray<AuthEmailUser> } | null;
                error: unknown;
            }>;
        };
    };
}

export interface FindUserByEmailOptions {
    perPage?: number;
    maxPages?: number;
}

export type FindUserByEmailResult =
    | { user: AuthEmailUser | null; error: null }
    | { user: null; error: unknown };

export const DEFAULT_USERS_PER_PAGE = 1000;
export const DEFAULT_MAX_PAGES = 100;

export function authErrorMessage(error: unknown, fallback = 'Unknown error'): string {
    if (error instanceof Error) {
        return error.message || fallback;
    }

    if (
        error &&
        typeof error === 'object' &&
        'message' in error &&
        typeof error.message === 'string' &&
        error.message
    ) {
        return error.message;
    }

    return fallback;
}

export function isExistingUserError(error: unknown): boolean {
    return authErrorMessage(error, '').toLowerCase().includes('already');
}

export async function findUserByEmail(
    supabase: AuthAdminLike,
    email: string,
    options: FindUserByEmailOptions = {},
): Promise<FindUserByEmailResult> {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
        return { user: null, error: null };
    }

    const perPage = Math.max(1, Math.floor(options.perPage ?? DEFAULT_USERS_PER_PAGE));
    const maxPages = Math.max(0, Math.floor(options.maxPages ?? DEFAULT_MAX_PAGES));

    for (let page = 1; page <= maxPages; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });

        if (error) {
            return { user: null, error };
        }

        const users = data?.users ?? [];
        const match = users.find(
            (user) => user.email?.trim().toLowerCase() === normalizedEmail,
        );

        if (match) {
            return { user: match, error: null };
        }

        if (users.length < perPage) {
            return { user: null, error: null };
        }
    }

    return { user: null, error: null };
}
