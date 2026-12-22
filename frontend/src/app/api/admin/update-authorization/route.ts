import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { verifyAdminAuthorizationTransaction } from '@/lib/adminAuthorizationVerification';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';
import { resolveInstitutionOwnerId } from '@/lib/institutionMembership';

export const dynamic = 'force-dynamic';

const ADMIN_UPDATE_AUTHORIZATION_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 60,
    prefix: 'admin-update-authorization',
} as const;

export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_UPDATE_AUTHORIZATION_RATE_LIMIT);
        if (rateLimitResponse) {
            return rateLimitResponse;
        }

        const adminCheck = await requireAdminRequest(request);
        if (!adminCheck.ok) {
            return NextResponse.json(
                { success: false, error: adminCheck.error },
                { status: adminCheck.status },
            );
        }

        const supabase = getServiceRoleClient();

        const body = await request.json().catch(() => null);
        if (body === null) {
            return NextResponse.json(
                { success: false, error: 'Invalid JSON body' },
                { status: 400 },
            );
        }

        const { walletAddress, transactionHash, rationale } = body;

        if (!walletAddress) {
            return NextResponse.json(
                { success: false, error: 'Wallet address is required' },
                { status: 400 },
            );
        }

        if (!transactionHash) {
            return NextResponse.json(
                { success: false, error: 'Authorization transaction hash is required' },
                { status: 400 },
            );
        }

        const verification = await verifyAdminAuthorizationTransaction(
            walletAddress,
            transactionHash,
        );
        if (!verification.ok) {
            return NextResponse.json(
                {
                    success: false,
                    error: verification.message,
                    code: verification.code,
                },
                { status: verification.status },
            );
        }

        // Find institution by wallet address and update/verify them
        const { data: institution, error: findError } = await supabase
            .from('institutions')
            .select('*')
            .eq('wallet_address', verification.walletAddress)
            .single();

        if (findError && findError.code !== 'PGRST116') {
            structuredLog('ERROR', 'Error finding institution', requestId, { error: findError });
            return NextResponse.json(
                { success: false, error: 'Failed to find institution' },
                { status: 500 },
            );
        }

        if (institution) {
            // Update existing institution to mark as verified and store transaction hash
            const updateData = {
                verified: true,
                status: 'verified',
                authorization_tx_hash: verification.transactionHash,
            };

            const { error: updateError } = await supabase
                .from('institutions')
                .update(updateData)
                .eq('id', institution.id);

            if (updateError) {
                structuredLog('ERROR', 'Error updating institution', requestId, { error: updateError });
                return NextResponse.json(
                    { success: false, error: 'Failed to update institution' },
                    { status: 500 },
                );
            }

            // Record the authorization update in the admin audit log. If the audit
            // write fails, roll back the institution update so we never leave an
            // untracked verification-state change.
            const { error: auditError } = await supabase.from('admin_audit_logs').insert({
                admin_id: adminCheck.userId,
                action: 'update_authorization',
                target_type: 'institution',
                target_id: institution.id,
                details: {
                    previous_state: {
                        verified: institution.verified,
                        status: institution.status,
                        authorization_tx_hash: institution.authorization_tx_hash,
                    },
                    new_state: {
                        verified: updateData.verified,
                        status: updateData.status,
                        authorization_tx_hash: updateData.authorization_tx_hash,
                    },
                    transaction_hash: verification.transactionHash,
                    rationale: typeof rationale === 'string' ? rationale : null,
                },
            });

            if (auditError) {
                structuredLog('ERROR', 'Error writing authorization audit log', requestId, { error: auditError });
                const { error: rollbackError } = await supabase
                    .from('institutions')
                    .update({
                        verified: institution.verified,
                        status: institution.status,
                        authorization_tx_hash: institution.authorization_tx_hash,
                    })
                    .eq('id', institution.id);

                if (rollbackError) {
                    structuredLog('ERROR', 'Error rolling back institution update after audit failure', requestId, { error: rollbackError });
                }

                return NextResponse.json(
                    { success: false, error: 'Failed to record authorization audit log' },
                    { status: 500 },
                );
            }

            // Enqueue verified notification to the institution's owner.
            const ownerId = await resolveInstitutionOwnerId(supabase, institution.id, institution.auth_user_id);

            const { data: userProfile } = ownerId
                ? await supabase.from('profiles').select('email').eq('id', ownerId).single()
                : { data: null };

            if (userProfile?.email) {
                await supabase.from('jobs').insert({
                    name: 'send_email',
                    payload: {
                        to: userProfile.email,
                        subject: 'Institution Verified',
                        type: 'verified',
                        userId: ownerId,
                        payload: {
                            institutionName: institution.name
                        }
                    }
                });
            }

            return NextResponse.json({
                success: true,
                message: 'Institution verified successfully',
                institution,
                transactionHash: verification.transactionHash,
            });
        }

        return NextResponse.json(
            {
                success: false,
                error: 'Institution not found for wallet address',
            },
            { status: 404 },
        );
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/update-authorization' });
        return NextResponse.json(
            {
                success: false,
                error: 'Failed to update authorization',
            },
            { status: 500 },
        );
    }
}
