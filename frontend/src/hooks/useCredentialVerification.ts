import { useCallback, useEffect, useRef, useState } from 'react';
import { extractTokenFromQrPayload } from '@/lib/verification';
import { debugWarn } from '@/lib/debug';
import { classifyConnectivity, verificationFailureMessage } from '@/lib/offlineVerification';
import {
    getVerificationErrorCode,
    getVerificationErrorMessage,
    getVerificationReasonCode,
    type VerificationErrorCode,
    type VerificationReasonCode,
} from '@/lib/verificationCodes';

export interface CredentialData {
    token_id: string;
    ipfs_hash?: string | null;
    blockchain_hash?: string | null;
    on_chain_hash?: string | null;
    /**
     * The public verify route deliberately omits GPA, subject marks, and other
     * granular academic data — see `standardsExport.ts` for the privacy
     * rationale. Only what is listed here ever reaches this page.
     */
    metadata?: {
        credentialData?: {
            studentName?: string;
            credentialType?: string;
            degree?: string;
            major?: string;
            issueDate?: string;
            institutionName?: string;
        };
    };
    issued_at: string;
    revoked: boolean;
    revoked_at: string | null;
    revocation_source?: RevocationSource;
    student_wallet_address?: string | null;
    issuer_wallet_address?: string | null;
    institution: {
        name: string;
    } | null;
    issuer_authorized?: boolean;
    issuer_status?: 'active' | 'revoked';
}

export type IntegrityStatus = 'match' | 'mismatch' | 'unavailable';

export type RevocationSource = 'issuer' | 'platform' | null;

function normalizeRevocationSource(value: unknown): RevocationSource {
    return value === 'issuer' || value === 'platform' ? value : null;
}

/**
 * The `verification` half of the API response — the independent signals the
 * report presents separately from the credential's own facts.
 */
export interface VerificationDetail {
    verified: boolean;
    reasonCode: VerificationReasonCode;
    revoked: boolean;
    revocationSource: RevocationSource;
    onChainMatch: boolean;
    onChainFound: boolean;
}

export type ScanState =
    | 'idle'
    | 'requesting'
    | 'scanning'
    | 'success'
    | 'permission-denied'
    | 'no-camera'
    | 'invalid'
    | 'unsupported'
    | 'error';

export function useCredentialVerification(tokenId: string | null) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Html5Qrcode is dynamically imported; narrowing to its full API is impractical
    const scannerRef = useRef<any>(null);
    const [loading, setLoading] = useState(true);
    const [credential, setCredential] = useState<CredentialData | null>(null);
    const [checkedAt, setCheckedAt] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [errorCode, setErrorCode] = useState<VerificationErrorCode | null>(null);
    const [verificationStatus, setVerificationStatus] = useState<'valid' | 'invalid' | 'revoked' | null>(null);
    const [integrityStatus, setIntegrityStatus] = useState<IntegrityStatus | null>(null);
    const [verificationDetail, setVerificationDetail] = useState<VerificationDetail | null>(null);
    const [manualToken, setManualToken] = useState('');
    const [scanMode, setScanMode] = useState(false);
    const [scanState, setScanState] = useState<ScanState>('idle');
    const [scanMessage, setScanMessage] = useState('Scan the credential QR code to verify it instantly.');

    const stopScanner = useCallback(async () => {
        const scanner = scannerRef.current;
        if (!scanner) return;
        try {
            if (scanner.isScanning) await scanner.stop();
        } catch (err) {
            debugWarn('Unable to stop QR scanner:', err);
        }
        try {
            await scanner.clear();
        } catch (err) {
            debugWarn('Unable to clear QR scanner:', err);
        }
        scannerRef.current = null;
    }, []);

    useEffect(() => {
        return () => {
            void stopScanner();
        };
    }, [stopScanner]);

    useEffect(() => {
        if (!scanMode) {
            void stopScanner();
            setScanState('idle');
            setScanMessage('Scan the credential QR code to verify it instantly.');
        }
    }, [scanMode, stopScanner]);

    const verifyCredential = useCallback(async (token: string) => {
        let responseErrorCode: VerificationErrorCode | null = null;
        try {
            setLoading(true);
            setError(null);
            setErrorCode(null);
            const response = await fetch(`/api/verify/${encodeURIComponent(token)}`);
            const contentType = response.headers
                .get('content-type')
                ?.split(';', 1)[0]
                .trim()
                .toLowerCase();
            if (!contentType || (!contentType.endsWith('/json') && !contentType.endsWith('+json'))) {
                throw new Error('Credential verification is temporarily unavailable. Please try again.');
            }

            let payload: Awaited<ReturnType<typeof response.json>>;
            try {
                payload = await response.json();
            } catch {
                throw new Error('Credential verification is temporarily unavailable. Please try again.');
            }

            if (!response.ok || !payload?.success || !payload?.credential) {
                responseErrorCode = getVerificationErrorCode(payload?.code);
                setErrorCode(responseErrorCode);
                throw new Error(getVerificationErrorMessage(payload?.code, payload?.error));
            }

            const safe = payload.credential;
            const verification = payload.verification;
            const transformedData: CredentialData = {
                token_id: safe.tokenId,
                issued_at: safe.issuedAt,
                revoked: Boolean(safe.revoked),
                revoked_at: safe.revokedAt || null,
                revocation_source: normalizeRevocationSource(safe.revocationSource ?? verification?.revocationSource),
                institution: safe.institutionName ? { name: safe.institutionName } : null,
                issuer_authorized: verification?.issuerAuthorized,
                issuer_status: verification?.issuerStatus,
                // These identifiers are already on the wire and are what the
                // report's technical tier is built from; they used to be
                // dropped here, leaving that whole section permanently empty.
                student_wallet_address: safe.studentWallet ?? null,
                issuer_wallet_address: safe.institutionWallet ?? null,
                blockchain_hash: safe.blockchainHash ?? null,
                ipfs_hash: safe.ipfsHash ?? null,
                on_chain_hash: safe.onChainHash ?? null,
                metadata: {
                    credentialData: {
                        credentialType: safe.credentialType || undefined,
                        degree: safe.degree || undefined,
                        major: safe.major || undefined,
                        issueDate: safe.issueDate || undefined,
                        institutionName: safe.institutionName || undefined,
                    },
                },
            };

            const reasonCode =
                getVerificationReasonCode(verification?.reasonCode) ??
                (safe.revoked || verification?.revoked
                    ? 'REVOKED'
                    : verification?.verified === false
                      ? 'MISMATCH'
                      : 'VERIFIED');
            setCredential(transformedData);
            setCheckedAt(
                new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }),
            );
            setVerificationStatus(
                reasonCode === 'REVOKED'
                    ? 'revoked'
                    : reasonCode === 'MISMATCH'
                      ? 'invalid'
                      : 'valid',
            );
            setIntegrityStatus(verification?.integrity?.status ?? null);
            setVerificationDetail({
                verified: Boolean(verification?.verified),
                reasonCode,
                revoked: Boolean(verification?.revoked ?? safe.revoked),
                revocationSource: normalizeRevocationSource(verification?.revocationSource ?? safe.revocationSource),
                onChainMatch: Boolean(verification?.onChainMatch),
                onChainFound: Boolean(verification?.onChainFound),
            });
        } catch (err: unknown) {
            // #91: distinguish offline / low-bandwidth failures from a genuine
            // invalid credential. A failed fetch says nothing about validity.
            const connection = typeof navigator === 'undefined'
                ? 'online'
                : classifyConnectivity(
                    navigator.onLine,
                    (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType,
                );
            setError(
                responseErrorCode
                    ? getVerificationErrorMessage(responseErrorCode)
                    : verificationFailureMessage(err, connection),
            );
            setVerificationStatus(null);
            setIntegrityStatus(connection === 'online' ? null : 'unavailable');
            setVerificationDetail(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (tokenId) {
            void verifyCredential(tokenId);
        } else {
            setLoading(false);
        }
    }, [tokenId, verifyCredential]);

    const verifyToken = useCallback((token: string) => {
        const cleanedToken = token.trim();
        if (!cleanedToken) return;
        window.history.pushState({}, '', `/verify?token=${encodeURIComponent(cleanedToken)}`);
        void verifyCredential(cleanedToken);
    }, [verifyCredential]);

    const handleManualVerify = useCallback(() => {
        if (manualToken.trim()) {
            verifyToken(manualToken);
        }
    }, [manualToken, verifyToken]);

    const startScanner = useCallback(async () => {
        if (!scanMode) {
            setScanMode(true);
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            setScanState('unsupported');
            setScanMessage('This browser does not support camera scanning. Enter the token ID manually.');
            return;
        }

        setScanState('requesting');
        setScanMessage('Waiting for camera permission...');
        await stopScanner();

        try {
            const { Html5Qrcode } = await import('html5-qrcode');
            const cameras = await Html5Qrcode.getCameras();
            if (!cameras.length) {
                setScanState('no-camera');
                setScanMessage('No camera was found on this device. Enter the token ID manually.');
                return;
            }

            const readerElement = document.getElementById('credential-qr-reader');
            if (!readerElement) {
                setScanState('error');
                setScanMessage('The scanner could not be initialized. Please try again.');
                return;
            }

            const preferredCamera = cameras.find((camera) => /back|rear|environment/i.test(camera.label)) || cameras[0];
            const scanner = new Html5Qrcode('credential-qr-reader', false);
            scannerRef.current = scanner;
            setScanState('scanning');
            setScanMessage('Point your camera at the credential QR code.');

            await scanner.start(
                preferredCamera.id,
                {
                    fps: 10,
                    qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
                        const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
                        const qrboxSize = Math.floor(minEdge * 0.72);
                        return { width: qrboxSize, height: qrboxSize };
                    },
                    aspectRatio: 1,
                },
                async (decodedText: string) => {
                    const scannedToken = extractTokenFromQrPayload(decodedText);
                    if (!scannedToken) {
                        setScanState('invalid');
                        setScanMessage('This QR code does not contain a valid Acredia verification URL or token ID.');
                        return;
                    }
                    setScanState('success');
                    setScanMessage('QR code found. Loading the verification report...');
                    await stopScanner();
                    verifyToken(scannedToken);
                },
                () => undefined,
            );
        } catch (err: unknown) {
            const errorName = err instanceof Error ? err.name : '';
            const errorMessage = String(err instanceof Error ? err.message : err);
            if (errorName === 'NotAllowedError' || errorMessage.toLowerCase().includes('permission')) {
                setScanState('permission-denied');
                setScanMessage('Camera permission was denied. Allow camera access in your browser settings or enter the token ID manually.');
                return;
            }
            if (errorName === 'NotFoundError' || errorMessage.toLowerCase().includes('not found')) {
                setScanState('no-camera');
                setScanMessage('No camera was found on this device. Enter the token ID manually.');
                return;
            }
            setScanState('error');
            setScanMessage('The camera scanner could not start. Check browser permissions and try again.');
        }
    }, [scanMode, stopScanner, verifyToken]);

    return {
        loading,
        credential,
        checkedAt,
        error,
        errorCode,
        verificationStatus,
        integrityStatus,
        verificationDetail,
        manualToken,
        setManualToken,
        scanMode,
        setScanMode,
        scanState,
        setScanState,
        scanMessage,
        setScanMessage,
        handleManualVerify,
        startScanner,
        stopScanner,
        verifyToken,
        verifyCredential,
    };
}
