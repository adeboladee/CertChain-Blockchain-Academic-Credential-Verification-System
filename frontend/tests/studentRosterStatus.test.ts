import { describe, expect, it } from 'vitest';
import { getStatusChangeConfirmation } from '../src/lib/studentRosterStatus';

describe('getStatusChangeConfirmation (#302)', () => {
    it('names the student and explains the consequence for deactivation', () => {
        const copy = getStatusChangeConfirmation(true);
        expect(copy.title).toMatch(/deactivate/i);
        expect(copy.description('Ada Lovelace')).toContain('Ada Lovelace');
        expect(copy.description('Ada Lovelace')).toMatch(/lose roster access/i);
        expect(copy.description('Ada Lovelace')).toMatch(/reactivated/i);
    });

    it('describes reactivation without implying credentials are reissued', () => {
        const copy = getStatusChangeConfirmation(false);
        expect(copy.title).toMatch(/reactivate/i);
        expect(copy.description('Grace Hopper')).toMatch(/regain roster access/i);
        expect(copy.description('Grace Hopper')).toMatch(/no credentials are reissued/i);
    });
});
