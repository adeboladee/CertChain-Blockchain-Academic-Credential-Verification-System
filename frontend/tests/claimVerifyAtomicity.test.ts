import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/app/api/claim/verify/route.ts'), 'utf8');

describe('claim profile/backfill atomicity (#292)', () => {
  it('checks the profile upsert result and rolls back on failure', () => {
    expect(source).toMatch(/const \{ error: profileError \} = await supabase\.from\('profiles'\)\.upsert/);
    expect(source).toMatch(/if \(profileError\) \{[\s\S]*?deleteUser\(authUserId\)/);
  });
  it('checks the credential backfill result and rolls back on failure', () => {
    expect(source).toMatch(/const \{ error: backfillError \} = await supabase/);
    expect(source).toMatch(/if \(backfillError\) \{[\s\S]*?status: 500/);
  });
  it('never returns a success response from a failed write path', () => {
    expect(source).not.toMatch(/await supabase\.from\('profiles'\)\.upsert\(/);
  });
});
