import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/components/institution/credential-upload/CredentialUploadFormSections.tsx'), 'utf8');

describe('subject input accessible names (#295)', () => {
  it('connects every subject Label to its Input with a row-unique id', () => {
    for (const field of ['name', 'marks', 'max', 'grade']) {
      expect(source).toMatch(new RegExp(`htmlFor={\`subject-${field}-\\\${subject.id}\`}`));
      expect(source).toMatch(new RegExp(`id={\`subject-${field}-\\\${subject.id}\`}`));
    }
    // ids are derived from subject.id, so repeated rows cannot collide
    expect(source).not.toMatch(/htmlFor="subject-name"/);
  });
});
