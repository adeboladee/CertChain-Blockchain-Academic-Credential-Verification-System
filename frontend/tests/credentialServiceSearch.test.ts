import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockOr, mockFrom } = vi.hoisted(() => ({
    mockOr: vi.fn(),
    mockFrom: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
    supabase: {
        from: mockFrom,
    },
}));

vi.mock('@/lib/debug', () => ({
    debugLog: vi.fn(),
    captureException: vi.fn(),
    recordMetric: vi.fn(),
}));

import {
    buildPostgrestIlikePattern,
    getInstitutionCredentialsPaginated,
    getStudentCredentialsPaginated,
} from '@/lib/credentialService';

function makeSupabaseQuery() {
    const query: Record<string, unknown> = {};
    const chainable = ['select', 'eq', 'order', 'range', 'gte', 'lte'];
    for (const method of chainable) {
        query[method] = () => query;
    }
    query.or = (filter: string) => {
        mockOr(filter);
        return query;
    };
    query.then = (resolve: (value: unknown) => void) =>
        resolve({ data: [], error: null, count: 0 });
    return query;
}

describe('buildPostgrestIlikePattern', () => {
    it('wraps a plain search term in quoted wildcards', () => {
        expect(buildPostgrestIlikePattern('Alice')).toBe('"%Alice%"');
    });

    it('preserves commas and parentheses as literal characters inside quotes', () => {
        expect(buildPostgrestIlikePattern('Doe, Jane (PhD)')).toBe('"%Doe, Jane (PhD)%"');
    });

    it('escapes backslashes before double quotes', () => {
        expect(buildPostgrestIlikePattern('a\\b"c')).toBe('"%a\\\\b\\"c%"');
    });
});

describe('credentialService paginated search escaping', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFrom.mockReturnValue(makeSupabaseQuery());
    });

    it('escapes delimiter-heavy search input in getInstitutionCredentialsPaginated', async () => {
        await getInstitutionCredentialsPaginated(
            'inst-1',
            { page: 1, pageSize: 10 },
            { search: 'Alice,token_id.eq.x(test)\\"end' },
        );

        expect(mockOr).toHaveBeenCalledTimes(1);
        const filter = mockOr.mock.calls[0][0] as string;
        const expectedPattern = '"%Alice,token_id.eq.x(test)\\\\\\"end%"';
        expect(filter).toBe(
            `token_id.ilike.${expectedPattern},` +
                `metadata->credentialData->>studentName.ilike.${expectedPattern},` +
                `metadata->credentialData->>degree.ilike.${expectedPattern},` +
                `metadata->credentialData->>credentialType.ilike.${expectedPattern}`,
        );
    });

    it('escapes delimiter-heavy search input in getStudentCredentialsPaginated', async () => {
        await getStudentCredentialsPaginated(
            'student-1',
            { page: 1, pageSize: 10 },
            { search: 'BSc (Hons), CS\\2025' },
        );

        expect(mockOr).toHaveBeenCalledTimes(1);
        const filter = mockOr.mock.calls[0][0] as string;
        const expectedPattern = '"%BSc (Hons), CS\\\\2025%"';
        expect(filter).toBe(
            `metadata->credentialData->>institutionName.ilike.${expectedPattern},` +
                `metadata->credentialData->>credentialType.ilike.${expectedPattern},` +
                `metadata->credentialData->>degree.ilike.${expectedPattern},` +
                `token_id.ilike.${expectedPattern}`,
        );
    });

    it('skips or() when search is blank or whitespace', async () => {
        for (const search of ['', '   ']) {
            mockOr.mockClear();
            await getInstitutionCredentialsPaginated('inst-1', { page: 1, pageSize: 10 }, { search });
            await getStudentCredentialsPaginated('student-1', { page: 1, pageSize: 10 }, { search });
            expect(mockOr).not.toHaveBeenCalled();
        }
    });
});