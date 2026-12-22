import { runtimeConfig, serverRuntimeConfig } from './runtimeConfig';
import { captureException, recordMetric } from './debug';

const PINATA_API_BASE = 'https://api.pinata.cloud/pinning';
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_JSON_SIZE_BYTES = 1 * 1024 * 1024;
const ALLOWED_FILE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const IPFS_FETCH_TIMEOUT_MS = 8_000;
const MAX_IPFS_INTEGRITY_RESPONSE_BYTES = 1 * 1024 * 1024;

function requirePinataJwt(): string {
    const jwt = serverRuntimeConfig.ipfs.jwt;

    if (!jwt) {
        throw new Error(
            'Missing server-only PINATA_JWT environment variable. Set PINATA_JWT before using IPFS uploads.',
        );
    }

    if (process.env.NODE_ENV === 'production' && !jwt) {
        throw new Error('PINATA_JWT is required in production for IPFS uploads.');
    }

    return jwt;
}

function parsePinataCid(payload: unknown): string {
    if (!payload || typeof payload !== 'object' || !('IpfsHash' in payload)) {
        throw new Error('Unexpected Pinata response.');
    }

    const cid = (payload as { IpfsHash?: unknown }).IpfsHash;

    if (typeof cid !== 'string' || !cid.trim()) {
        throw new Error('Unexpected Pinata response.');
    }

    return cid.trim();
}

export function sanitizePinataFilename(name: string): string {
    // Order matters. Leading traversal segments are removed FIRST, while the
    // separators that delimit them are still present. Replacing separators
    // first would turn "../../../etc/passwd.png" into ".._.._.._etc_passwd.png",
    // and the later leading-dot strip only removes the first run — leaving
    // "_.._.._etc_passwd.png" with the traversal intent still legible.
    const sanitized = name
        // "../", "./", "..\", ".\" repeated any number of times.
        .replace(/^(?:\.{1,2}[/\\])+/, '')
        // Remaining separators collapse to "_", so no path structure survives.
        // eslint-disable-next-line no-control-regex -- matching control characters is the entire point: they are what enables CRLF injection into the multipart headers sent to Pinata.
        .replace(/[\r\n\t\x00-\x1f\x7f-\x9f"/\\]/g, '_')
        // Any dots still leading the name (e.g. a bare "..name") are dropped so
        // the result can never be a relative-path token or a hidden file.
        .replace(/^\.+/, '')
        .trim();

    return sanitized.slice(0, 255) || 'credential_file';
}

export function validatePinataFile(file: File): string | null {
    if (!ALLOWED_FILE_TYPES.has(file.type)) {
        return 'Invalid file type. Please upload PDF, JPG, or PNG files only.';
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
        return 'File size must be less than 10MB.';
    }

    return null;
}

export function validatePinataJson(content: unknown): string | null {
    if (content === null || content === undefined) {
        return 'JSON payload cannot be empty.';
    }

    if (typeof content !== 'object' || Array.isArray(content)) {
        return 'JSON payload must be an object.';
    }

    const serialized = JSON.stringify(content);

    if (!serialized || serialized.length === 0) {
        return 'JSON payload cannot be empty.';
    }

    if (Buffer.byteLength(serialized, 'utf8') > MAX_JSON_SIZE_BYTES) {
        return 'JSON payload must be less than 1MB.';
    }

    return null;
}

export async function pinFileToPinata(file: File): Promise<string> {
    const jwt = requirePinataJwt();
    const startedAt = Date.now();
    const safeFilename = sanitizePinataFilename(file.name);
    const formData = new FormData();
    formData.append('file', file, safeFilename);
    formData.append('pinataMetadata', JSON.stringify({ name: safeFilename }));
    formData.append('pinataOptions', JSON.stringify({ cidVersion: 1 }));

    const response = await fetch(`${PINATA_API_BASE}/pinFileToIPFS`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${jwt}`,
        },
        body: formData,
    });

    if (!response.ok) {
        const errorBody = await response.text();
        recordMetric('ipfs.pin_file.error', 1, { status: response.status });
        captureException(new Error(`Pinata file upload failed: ${response.status} ${errorBody}`), { context: 'pinFileToPinata' });
        throw new Error('Pinata file upload failed.');
    }

    recordMetric('ipfs.pin_file.latency_ms', Date.now() - startedAt, { status: response.status });
    return parsePinataCid(await response.json());
}

export async function pinJsonToPinata(content: unknown): Promise<string> {
    const jwt = requirePinataJwt();
    const startedAt = Date.now();

    const response = await fetch(`${PINATA_API_BASE}/pinJSONToIPFS`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
            pinataMetadata: { name: 'credential-metadata.json' },
            pinataOptions: { cidVersion: 1 },
            pinataContent: content,
        }),
    });

    if (!response.ok) {
        const errorBody = await response.text();
        recordMetric('ipfs.pin_json.error', 1, { status: response.status });
        captureException(new Error(`Pinata JSON upload failed: ${response.status} ${errorBody}`), { context: 'pinJsonToPinata' });
        throw new Error('Pinata JSON upload failed.');
    }

    recordMetric('ipfs.pin_json.latency_ms', Date.now() - startedAt, { status: response.status });
    return parsePinataCid(await response.json());
}

/**
 * Checks whether Pinata currently reports `cid` as pinned (issue #164).
 * Uses the longstanding `data/pinList` endpoint in the same v1 API family
 * as `pinFileToPinata`/`pinJsonToPinata`.
 */
export async function checkPinataPinStatus(cid: string): Promise<'pinned' | 'missing'> {
    const jwt = requirePinataJwt();

    const response = await fetch(
        `https://api.pinata.cloud/data/pinList?hashContains=${encodeURIComponent(cid)}&status=pinned`,
        { headers: { Authorization: `Bearer ${jwt}` } },
    );

    if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Pinata pin status check failed: ${response.status} ${errorBody}`);
    }

    const payload = (await response.json()) as { rows?: Array<{ ipfs_pin_hash?: string }> };
    const rows = payload.rows ?? [];

    return rows.some((row) => row.ipfs_pin_hash === cid) ? 'pinned' : 'missing';
}

// ─── Secondary pinning provider (IPFS Pinning Services API) ─────────────────
// https://ipfs.github.io/pinning-services-api-spec/ — implemented by
// Filebase, Crust Network, Temporal, self-hosted ipfs-cluster, and others.
// This is the second, independent provider issue #164 requires: losing
// Pinata alone must not make a credential's document unretrievable.

export type SecondaryPinStatus = 'queued' | 'pinning' | 'pinned' | 'failed';

export interface SecondaryPinResult {
    requestId: string;
    status: SecondaryPinStatus;
}

/** True once an operator has configured a spec-compliant secondary provider. */
export function isSecondaryPinningConfigured(): boolean {
    return Boolean(
        serverRuntimeConfig.pinning.secondaryEndpoint && serverRuntimeConfig.pinning.secondaryToken,
    );
}

function requireSecondaryPinningConfig(): { endpoint: string; token: string } {
    const { secondaryEndpoint, secondaryToken } = serverRuntimeConfig.pinning;

    if (!secondaryEndpoint || !secondaryToken) {
        throw new Error(
            'Secondary pinning provider is not configured. Set SECONDARY_PINNING_ENDPOINT and ' +
                'SECONDARY_PINNING_TOKEN — see docs/ops/pin-redundancy.md.',
        );
    }

    return { endpoint: secondaryEndpoint, token: secondaryToken };
}

function parseSecondaryPinResponse(payload: unknown): SecondaryPinResult {
    const record = (payload ?? {}) as { requestid?: unknown; status?: unknown };
    const validStatuses: SecondaryPinStatus[] = ['queued', 'pinning', 'pinned', 'failed'];
    const sta

/* … truncated 6709 chars — edit only what you need near the top … */
