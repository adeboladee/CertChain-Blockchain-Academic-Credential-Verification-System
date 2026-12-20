import { describe, expect, it } from 'vitest';
import { supabaseMutationErrorMessage } from '../src/lib/supabaseMutationResult';

describe('supabaseMutationErrorMessage (#300)', () => {
    it('returns null when the mutation succeeded', () => {
        expect(supabaseMutationErrorMessage(null, 'Could not save your wallet address')).toBeNull();
    });

    it('includes the Supabase reason when present', () => {
        expect(supabaseMutationErrorMessage({ message: 'RLS violation' }, 'Save failed'))
            .toBe('Save failed: RLS violation');
    });

    it('falls back when no reason is provided', () => {
        expect(supabaseMutationErrorMessage({}, 'Save failed')).toBe('Save failed');
    });
});
