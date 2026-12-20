interface CredentialInsertResult {
    error: { message: string } | null;
}

interface CredentialInsertQuery {
    upsert(
        values: Record<string, unknown>,
        options: { onConflict: string; ignoreDuplicates: true },
    ): PromiseLike<CredentialInsertResult>;
}

export interface CredentialInsertClient {
    from(table: 'credentials'): CredentialInsertQuery;
}

export async function insertCredentialIfMissing(
    client: CredentialInsertClient,
    credential: Record<string, unknown>,
): Promise<void> {
    const { error } = await client
        .from('credentials')
        .upsert(credential, { onConflict: 'token_id', ignoreDuplicates: true });

    if (error) throw error;
}
