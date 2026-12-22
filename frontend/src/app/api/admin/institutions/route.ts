import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';
import { isValidStellarAddress } from '@/lib/contracts';
import {
    authErrorMessage,
    findUserByEmail,
    isExistingUserError,
} from '@/lib/auth/findUserByEmail';

export const dynamic = 'force-dynamic';

const ADMIN_INSTITUTIONS_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 60,
    prefix: 'admin-institutions',
} as const;

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

export interface AdminInstitution {
    id: string;
    name: string;
    email: string;
    walletAddress: string | null;
    verified: boolean;
    status: string;
    authorizationTxHash: string | null;
    createdAt: string | null;
    credentialCount: number;
    activeCredentialCount: number;
    /** invited -> active -> wallet_authorized, so half-finished onboarding is visible. */
    onboardingState: OnboardingState;
    invitedAt: string | null;
    inviteExpiresAt: string | null;
    inviteAcceptedAt: string | null;
}

export type OnboardingState = 'invited' | 'invite_expired' | 'active' | 'wallet_authorized';

/**
 * Derives how far an institution has progressed through onboarding.
 *
 * Wallet authorization is the last step and is proven by the on-chain
 * transaction hash — an institution is only "authorized" once the contract
 * owner has actually signed for it.
 */
export function deriveOnboardingState(institution: {
    authorization_tx_hash?: string | null;
    invite_accepted_at?: string | null;
    invite_expires_at?: string | null;
}): OnboardingState {
    if (institution.authorization_tx_hash) {
        return 'wallet_authorized';
    }

    if (institution.invite_accepted_at) {
        return 'active';
    }

    const expiresAt = institution.invite_expires_at
        ? new Date(institution.invite_expires_at).getTime()
        : null;

    if (expiresAt && Number.isFinite(expiresAt) && expiresAt < Date.now()) {
        return 'invite_expired';
    }

    return 'invited';
}

/**
 * Lists registered institutions for the admin console, paginated.
 *
 * Credential totals are aggregated in the database (grouped by institution_id)
 * and only for the institutions on the current page, so the response cost scales
 * with page size rather than total credential volume.
 */
export async function GET(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_INSTITUTIONS_RATE_LIMIT);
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

        const searchParams = request.nextUrl.searchParams;
        const rawLimit = Number.parseInt(searchParams.get('limit') ?? '', 10);
        const rawOffset = Number.parseInt(searchParams.get('offset') ?? '', 10);
        const limit = Number.isFinite(rawLimit) && rawLimit > 0
            ? Math.min(rawLimit, MAX_PAGE_SIZE)
            : DEFAULT_PAGE_SIZE;
        const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

        const { data: institutions, error: institutionsError, count: totalCount } = await supabase
            .from('institutions')
            .select(
                'id, name, email, wallet_address, verified, status, authorization_tx_hash, created_at, invited_at, invite_expires_at, invite_accepted_at',
                { count: 'exact' },
            )
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (institutionsError) {
            structuredLog('ERROR', 'Error fetching institutions', requestId, {
                error: institutionsError,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to load institutions' },
                { status: 500 },
            );
        }

        const pageInstitutions = institutions ?? [];
        const pageIds = pageInstitutions.map((institution) => institution.id);

        const totals = new Map<string, { total: number; active: number }>();

        if (pageIds.length > 0) {
            const { data: credentialCounts, error: credentialsError } = await supabase
                .from('credentials')
                .select('institution_id, revoked')
                .in('institution_id', pageIds);

            if (credentialsError) {
                structuredLog('ERROR', 'Error fetching credential counts', requestId, {
                    error: credentialsError,
                });
            }

            for (const credential of credentialCounts ?? []) {
                const key = credential.institution_id;
                if (!key) continue;
                const entry = totals.get(key) ?? { total: 0, active: 0 };
                entry.total += 1;
                if (!credential.revoked) {
                    entry.active += 1;
                }
                totals.set(key, entry);
            }
        }

        const payload: AdminInstitution[] = pageInstitutions.map((institution) => {
            const counts = totals.get(institution.id) ?? { total: 0, active: 0 };
            return {
                id: institution.id,
                name: institution.name,
                email: institution.email,
                walletAddress: institution.wallet_address ?? null,
                verified: Boolean(institution.verified),
                status: institution.status ?? 'pending',
                authorizationTxHash: institution.authorization_tx_hash ?? null,
                createdAt: institution.created_at ?? null,
                credentialCount: counts.total,
                activeCredentialCount: counts.active,
                onboardingState: deriveOnboardingState(institution),
                invitedAt: institution.invited_at ?? null,
                inviteExpiresAt: institution.invite_expires_at ?? null,
                inviteAcceptedAt: institution.invite_accepted_at ?? null,
            };
        });

        return NextResponse.json({
            success: true,
            institutions: payload,
            pagination: {
                limit,
                offset,
                total: totalCount ?? payload.length,
            },
        });
    } catch (error) {
        captureException(error, { context: 'adminInstitutions' });
        return NextResponse.json(
            { success: false, error: 'Failed to load institutions' },
            { status: 500 },
        );
    }
}

const ADMIN_CREATE_INSTITUTION_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 10,
    prefix: 'admin-create-institution',
} as const;

/**
 * Invite links are valid for a week — long enough for a POC who is on leave,
 * short enough that a leaked link does not stay useful.
 */
const INVITE_TTL_DAYS = 7;

const createInstitutionSchema = z.object({
    name: z.string().trim().min(2, 'Institution name must be at least 2 characters').max(200),
    pocName: z.string().trim().min(2, 'POC name must be at least 2 characters').max(100),
    pocEmail: z.string().trim().email('Invalid POC email address').max(254),
    walletAddress: z
        .string()
        .trim()
        .refine(isValidStellarAddress, 'Not a valid Stellar public key (expected G…)'),
    country: z.string().trim().max(100).optional(),
    accreditationRef: z.string().trim().max(200).optional(),
    internalNotes: z.string().trim().max(1000).optional(),
});

/**
 * Provisions a new institution from the admin console.
 *
 * Creates the institution row as `pending`, provisions the POC's auth user with
 * **no password**, links the two through `institution_users`, and returns a
 * single-use invite link the admin can copy. The POC sets their own password on
 * first use, so no Acredia staff member ever knows it.
 *
 * Deliberately does **not** authorize the wallet on-chain — that stays a
 * separate, owner-signed step in `/admin/authorize`.
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(
            request,
            ADMIN_CREATE_INSTITUTION_RATE_LIMIT,
        );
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

        const body = await request.json().catch(() => ({}));
        const parsed = createInstitutionSchema.safeParse(body);

        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Invalid request body', details: parsed.error.flatten() },
                { status: 400 },
            );
        }

        const { name, pocName, pocEmail, walletAddress, country, accreditationRef, internalNotes } =
            parsed.data;

        const supabase = getServiceRoleClient();

        const { data: institution, error: institutionError } = await supabase
            .from('institutions')
            .insert({
                name,
                email: pocEmail,
                wallet_address: walletAddress,
                status: 'pending',
                verified: false,
                country: country ?? null,
                accreditation_ref: accreditationRef ?? null,
                internal_notes: internalNotes ?? null,
                invited_at: new Date().toISOString(),
                invite_expires_at: new Date(
                    Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
                ).toISOString(),
            })
            .select('id')
            .single();

        if (institutionError || !institution) {
            structuredLog('ERROR', 'Error creating institution', requestId, {
                error: institutionError,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to create institution' },
                { status: 500 },
            );
        }

        const { data: inviteData, error: inviteError } = await supabase.auth.admin.generateLink({
            type: 'invite',
            email: pocEmail,
            options: {
                data: {
                    institution_id: institution.id,
                    full_name: pocName,
                    role: 'institution_admin',
                },
            },
        });

        let authUserId: string | null = null;
        let inviteLink: string | null = null;

        if (!inviteError && inviteData?.user) {
            authUserId = inviteData.user.id;
            inviteLink = inviteData.properties?.action_link ?? null;
        } else if (isExistingUserError(inviteError)) {
            const lookup = await findUserByEmail(supabase, pocEmail);

            if (lookup.error) {
                structuredLog('ERROR', 'Error looking up existing POC user', requestId, {
                    error: lookup.error,
                });
                return NextResponse.json(
                    {
                        success: false,
                        error: `Failed to generate invite link: ${authErrorMessage(lookup.error)}`,
                    },
                    { status: 500 },
                );
            }

            if (lookup.user) {
                authUserId = lookup.user.id;
                const { data: existingLinkData, error: existingLinkError } =
                    await supabase.auth.admin.generateLink({
                        type: 'recovery',
                        email: pocEmail,
                        options: {
                            data: {
                                institution_id: institution.id,
                                full_name: pocName,
                                role: 'institution_admin',
                            },
                        },
                    });

                if (existingLinkError || !existingLinkData?.properties?.action_link) {
                    structuredLog('ERROR', 'Error generating invite link for existing POC', requestId, {
                        error: existingLinkError,
                    });
                    return NextResponse.json(
                        {
                            success: false,
                            error: `Failed to generate invite link: ${authErrorMessage(existingLinkError)}`,
                        },
                        { status: 500 },
                    );
                }

                inviteLink = existingLinkData.properties.action_link;
            }
        }

        if (!authUserId) {
            structuredLog('ERROR', 'Error generating invite link', requestId, {
                error: inviteError,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to generate invite link' },
                { status: 500 },
            );
        }

        const { error: linkError } = await supabase.from('institution_users').insert({
            institution_id: institution.id,
            user_id: authUserId,
            role: 'institution_admin',
            full_name: pocName,
        });

        if (linkError) {
            structuredLog('ERROR', 'Error linking institution user', requestId, {
                error: linkError,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to link institution user' },
                { status: 500 },
            );
        }

        return NextResponse.json({
            success: true,
            institutionId: institution.id,
            inviteLink,
        });
    } catch (error) {
        captureException(error, { context: 'adminCreateInstitution' });
        return NextResponse.json(
            { success: false, error: 'Failed to create institution' },
            { status: 500 },
        );
    }
}
