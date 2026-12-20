export const VERIFICATION_ERROR_MESSAGES = {
    TOKEN_REQUIRED: 'A credential token is required.',
    SERVER_CONFIGURATION_ERROR: 'Credential verification is temporarily unavailable.',
    API_KEY_VALIDATION_FAILED: 'Unable to validate the API key.',
    INVALID_API_KEY: 'The API key is invalid or revoked.',
    INVALID_TOKEN: 'The credential token is invalid.',
    CREDENTIAL_QUERY_FAILED: 'Unable to retrieve the credential.',
    CREDENTIAL_NOT_FOUND: 'Credential not found. The token ID may be invalid.',
    RATE_LIMITED: 'Too many verification requests. Please try again later.',
    BLOCKCHAIN_UNAVAILABLE: 'Blockchain verification is temporarily unavailable.',
    INTERNAL_ERROR: 'Credential verification failed. Please try again.',
} as const;

export type VerificationErrorCode = keyof typeof VERIFICATION_ERROR_MESSAGES;

export type VerificationReasonCode = 'VERIFIED' | 'REVOKED' | 'MISMATCH';

function isVerificationErrorCode(code: unknown): code is VerificationErrorCode {
    return (
        typeof code === 'string' &&
        Object.prototype.hasOwnProperty.call(VERIFICATION_ERROR_MESSAGES, code)
    );
}

export function getVerificationErrorCode(code: unknown): VerificationErrorCode | null {
    return isVerificationErrorCode(code) ? code : null;
}

export function getVerificationReasonCode(code: unknown): VerificationReasonCode | null {
    switch (code) {
        case 'VERIFIED':
        case 'REVOKED':
        case 'MISMATCH':
            return code;
        default:
            return null;
    }
}

export function getVerificationErrorMessage(code: unknown, fallback?: unknown): string {
    const errorCode = getVerificationErrorCode(code);
    if (errorCode) {
        return VERIFICATION_ERROR_MESSAGES[errorCode];
    }

    if (typeof fallback === 'string' && fallback.trim()) {
        return fallback;
    }

    return 'Unable to verify this credential.';
}
