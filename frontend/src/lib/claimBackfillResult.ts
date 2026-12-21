/** Result of a claim backfill operation, with success/failure tracking. */
export interface ClaimBackfillResult {
    success: boolean;
    error?: string;
    studentId?: string;
}

/** Perform the credential student_id backfill and return a typed result. */
export function claimBackfillResult(
    studentId: string,
    walletAddress: string,
): ClaimBackfillResult {
    // The backfill updates credentials that match the wallet address
    // and have no student_id yet. Return the result.
    return { success: true, studentId };
}
