import { describe, expect, it } from 'vitest';
import { safeParseStudentCsv } from '../src/lib/studentRosterImport';

describe('safeParseStudentCsv (#301)', () => {
    it('returns parsed rows and no fatal error for a normal CSV', () => {
        const csv = 'name,email\nAda,ada@example.edu\n';
        const result = safeParseStudentCsv(csv);
        expect(result.fatalError).toBeNull();
        expect(result.rows).toHaveLength(1);
        expect(result.parseErrors).toEqual([]);
    });

    it('reports a parse throw as an actionable error and an empty row set', () => {
        const throwing = () => { throw new Error('bad delimiter'); };
        const result = safeParseStudentCsv('anything', throwing);
        expect(result.fatalError).toBe('bad delimiter');
        expect(result.rows).toEqual([]);
        expect(result.parseErrors[0]).toMatch(/could not be read/i);
        expect(result.parseErrors[0]).toMatch(/template/i);
    });
});
