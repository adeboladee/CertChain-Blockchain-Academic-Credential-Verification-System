import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient } from '@/lib/serverAuth';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { captureException, recordMetric, structuredLog } from '@/lib/debug';

export const dynamic = 'force-dynamic';

/**
 * Deletes expired claim and wallet-login challenges. The five-minute
 * expiration is enforced by the verifiers; this scheduled purge removes only
 * rows whose expires_at has passed.
 */
export async function GET(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    const auth = authorizeCronRequest(request);
    if (!auth.ok) {
        structuredLog('WARN', 'Rejected cron invocation of auth nonce cleanup', requestId, {
            status: auth.status,
        });
        return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const cutoff = new Date().toISOString();

    try {
        const supabase = getServiceRoleClient();
        const { count, error } = await supabase
            .from('wallet_claim_nonces')
            .delete({ count: 'exact' })
            .lt('expires_at', cutoff);

        if (error) {
            throw new Error(error.message);
        }

        const deletedRows = count ?? 0;
        structuredLog('INFO', 'Expired auth nonces purged', requestId, { deletedRows, cutoff });
        await recordMetric('auth_nonce_cleanup.succeeded', 1, { requestId, deletedRows });

        return NextResponse.json({ success: true, deletedRows, cutoff });
    } catch (error) {
        structuredLog('ERROR', 'Auth nonce cleanup failed', requestId, { error: String(error) });
        await captureException(error, { requestId, context: 'GET /api/cron/auth-nonces' });
        await recordMetric('auth_nonce_cleanup.failed', 1, { requestId });
        return NextResponse.json(
            { success: false, error: 'Auth nonce cleanup could not be completed' },
            { status: 500 },
        );
    }
}
