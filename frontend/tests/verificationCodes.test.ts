import { describe, expect, it } from 'vitest';
import {
    getVerificationErrorCode,
    getVerificationErrorMessage,
    getVerificationReasonCode,
} from '../src/lib/verificationCodes';

describe('verification error messages', () => {
    it('maps known API codes without inspecting the server message', () => {
        expect(getVerificationErrorMessage('BLOCKCHAIN_UNAVAILABLE', 'raw server text')).toBe(
            'Blockchain verification is temporarily unavailable.',
        );
    });

    it('preserves fallback text for unknown codes', () => {
        expect(getVerificationErrorMessage('FUTURE_CODE', 'Server message')).toBe('Server message');
    });

    it('recognizes stable not-found and verification-result codes', () => {
        expect(getVerificationErrorCode('CREDENTIAL_NOT_FOUND')).toBe('CREDENTIAL_NOT_FOUND');
        expect(getVerificationReasonCode('MISMATCH')).toBe('MISMATCH');
        expect(getVerificationReasonCode('unknown')).toBeNull();
    });
});
