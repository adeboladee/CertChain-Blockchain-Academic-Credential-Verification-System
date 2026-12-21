/** Turn a Supabase mutation error into a user-facing message, or null on success. */
export function supabaseMutationErrorMessage(
    error: { message?: string } | null | undefined,
    fallback: string,
): string | null {
    if (!error) return null;
    return error.message ? `${fallback}: ${error.message}` : fallback;
}
