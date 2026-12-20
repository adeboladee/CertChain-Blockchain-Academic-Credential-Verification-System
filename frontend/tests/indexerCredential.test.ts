import { describe, expect, it, vi } from 'vitest';
import {
    insertCredentialIfMissing,
    type CredentialInsertClient,
} from '../scripts/indexerCredential';

describe('insertCredentialIfMissing', () => {
    it('does not overwrite enriched data when an issuance is replayed', async () => {
        const existing = {
            token_id: 'credential-1',
            metadata: { degree: 'Bachelor of Science' },
        };
        const upsert = vi.fn(
            async (
                credential: Record<string, unknown>,
                options: { ignoreDuplicates: true },
            ) => {
                if (!options.ignoreDuplicates) Object.assign(existing, credential);
                return { error: null };
            },
        );
        const client: CredentialInsertClient = {
            from: () => ({ upsert }),
        };

        await insertCredentialIfMissing(client, {
            token_id: 'credential-1',
            metadata: {},
        });

        expect(upsert).toHaveBeenCalledWith(
            { token_id: 'credential-1', metadata: {} },
            { onConflict: 'token_id', ignoreDuplicates: true },
        );
        expect(existing.metadata).toEqual({ degree: 'Bachelor of Science' });
    });

    it('inserts a credential when the issuance has not been indexed yet', async () => {
        const upsert = vi.fn(async () => ({ error: null }));
        const client: CredentialInsertClient = {
            from: () => ({ upsert }),
        };

        await insertCredentialIfMissing(client, { token_id: 'credential-2', metadata: {} });

        expect(upsert).toHaveBeenCalledOnce();
    });
});
