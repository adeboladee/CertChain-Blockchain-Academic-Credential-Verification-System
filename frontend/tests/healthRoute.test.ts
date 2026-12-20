import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* ── Hoisted mocks ───────────────────────────────────────────────────────────── */

const {
    mockSimulateTransaction,
    mockScValToNative,
    mockRuntimeConfig,
} = vi.hoisted(() => ({
    mockSimulateTransaction: vi.fn(),
    mockScValToNative: vi.fn(),
    mockRuntimeConfig: {
        contracts: {
            CREDENTIAL_NFT: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4',
        },
        stellar: {
            sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
            networkPassphrase: 'Test SDF Network ; September 2015',
            networkName: 'testnet',
        },
        supabase: {
            url: 'https://example.supabase.co',
            anonKey: 'test-anon-key',
        },
        ipfs: {
            gatewayUrl: 'https://gateway.pinata.cloud',
        },
    },
}));

vi.mock('@stellar/stellar-sdk', () => {
    class MockServer {
        simulateTransaction = mockSimulateTransaction;
    }

    class MockContract {
        call = vi.fn(() => ({ type: 'invokeHostFunction' }));
    }

    class MockAccount {
        constructor(
            public accountId: string,
            public sequence: string,
        ) {}
    }

    class MockTransactionBuilder {
        addOperation() {
            return this;
        }
        setTimeout() {
            return this;
        }
        build() {
            return { built: true };
        }
    }

    return {
        rpc: { Server: MockServer },
        Contract: MockContract,
        Account: MockAccount,
        TransactionBuilder: MockTransactionBuilder,
        TimeoutInfinite: 0,
        scValToNative: mockScValToNative,
        xdr: {
            ScVal: {
                fromXDR: vi.fn((val: string) => ({ xdr: val })),
            },
        },
    };
});

vi.mock('@/lib/runtimeConfig', () => ({
    runtimeConfig: mockRuntimeConfig,
}));

import { GET } from '../src/app/api/health/route';
import { healthProbeCache } from '../src/lib/healthCache';

/* ── Helpers ─────────────────────────────────────────────────────────────────── */

function resetDefaultConfig() {
    mockRuntimeConfig.contracts.CREDENTIAL_NFT =
        'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
    mockRuntimeConfig.stellar.sorobanRpcUrl = 'https://soroban-testnet.stellar.org';
    mockRuntimeConfig.stellar.networkPassphrase = 'Test SDF Network ; September 2015';
    mockRuntimeConfig.stellar.networkName = 'testnet';
    mockRuntimeConfig.supabase.url = 'https://example.supabase.co';
    mockRuntimeConfig.supabase.anonKey = 'test-anon-key';
    mockRuntimeConfig.ipfs.gatewayUrl = 'https://gateway.pinata.cloud';
}

function mockHealthyProbes() {
    mockSimulateTransaction.mockResolvedValue({
        result: { retval: 'base64-scval' },
    });
    mockScValToNative.mockReturnValue({ name: 'CertChainNFT', version: '2.0.0' });

    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL) => {
            const url = String(input);
            if (url.includes('/rest/v1/')) {
                return new Response(null, { status: 200, statusText: 'OK' });
            }
            if (url.includes('/ipfs/')) {
                return new Response(null, { status: 200, statusText: 'OK' });
            }
            return new Response(null, { status: 404, statusText: 'Not Found' });
        }),
    );
}

/* ── Tests ───────────────────────────────────────────────────────────────────── */

describe('GET /api/health', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Each test probes afresh; caching has its own tests below.
        healthProbeCache.clear();
        resetDefaultConfig();
        mockHealthyProbes();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns 200 with status healthy when all dependencies are healthy', async () => {
        const response = await GET();

        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.status).toBe('healthy');
        expect(body.network).toBe('testnet');
        expect(body.contractId).toBe(mockRuntimeConfig.contracts.CREDENTIAL_NFT);
        expect(typeof body.timestamp).toBe('string');
        expect(body.dependencies.sorobanRpc).toMatchObject({
            status: 'healthy',
            detail: 'CertChainNFT @ 2.0.0',
        });
        expect(body.dependencies.supabase).toMatchObject({
            status: 'healthy',
            detail: 'HTTP 200',
        });
        expect(body.dependencies.ipfsGateway).toMatchObject({
            status: 'healthy',
            detail: 'HTTP 200',
        });
    });

    it('treats Supabase 404 as healthy and returns 200 when other probes are healthy', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: string | URL) => {
                const url = String(input);
                if (url.includes('/rest/v1/')) {
                    return new Response(null, { status: 404, statusText: 'Not Found' });
                }
                return new Response(null, { status: 200, statusText: 'OK' });
            }),
        );

        const response = await GET();

        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.status).toBe('healthy');
        expect(body.dependencies.supabase).toMatchObject({
            status: 'healthy',
            detail: 'HTTP 404',
        });
    });

    it('returns 207 with status degraded when one dependency is degraded', async () => {
        mockSimulateTransaction.mockResolvedValue({
            error: 'HostError: contract not found',
        });

        const response = await GET();

        expect(response.status).toBe(207);
        const body = await response.json();
        expect(body.status).toBe('degraded');
        expect(body.dependencies.sorobanRpc).toMatchObject({
            status: 'degraded',
            detail: 'Simulation error: HostError: contract not found',
        });
        expect(body.dependencies.supabase.status).toBe('healthy');
        expect(body.dependencies.ipfsGateway.status).toBe('healthy');
    });

    it('returns 207 with status degraded when one dependency is unreachable and others are healthy', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: string | URL) => {
                const url = String(input);
                if (url.includes('/ipfs/')) {
                    throw new Error('ECONNREFUSED');
                }
                return new Response(null, { status: 200, statusText: 'OK' });
            }),
        );

        const response = await GET();

        expect(response.status).toBe(207);
        const body = await response.json();
        expect(body.status).toBe('degraded');
        expect(body.dependencies.sorobanRpc.status).toBe('healthy');
        expect(body.dependencies.supabase.status).toBe('healthy');
        expect(body.dependencies.ipfsGateway).toMatchObject({
            status: 'unreachable',
            detail: 'ECONNREFUSED',
        });
    });

    it('returns 207 with status degraded when dependencies are unconfigured', async () => {
        mockRuntimeConfig.contracts.CREDENTIAL_NFT = '';
        mockRuntimeConfig.supabase.url = '';
        mockRuntimeConfig.ipfs.gatewayUrl = '';

        const response = await GET();

        expect(response.status).toBe(207);
        const body = await response.json();
        expect(body.status).toBe('degraded');
        expect(body.dependencies.sorobanRpc.status).toBe('degraded');
        expect(body.dependencies.supabase.status).toBe('degraded');
        expect(body.dependencies.ipfsGateway.status).toBe('degraded');
    });

    it('returns 503 with status unhealthy when all dependencies are unreachable', async () => {
        mockSimulateTransaction.mockRejectedValue(new Error('RPC unreachable'));
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new Error('Network down');
            }),
        );

        const response = await GET();

        expect(response.status).toBe(503);
        const body = await response.json();
        expect(body.status).toBe('unhealthy');
        expect(body.dependencies.sorobanRpc).toMatchObject({
            status: 'unreachable',
            detail: 'RPC unreachable',
        });
        expect(body.dependencies.supabase).toMatchObject({
            status: 'unreachable',
            detail: 'Network down',
        });
        expect(body.dependencies.ipfsGateway).toMatchObject({
            status: 'unreachable',
            detail: 'Network down',
        });
    });
    describe('probe cache (#313)', () => {
        afterEach(() => {
            delete process.env.HEALTH_CACHE_TTL_MS;
            vi.restoreAllMocks();
        });

        const probeRuns = () => mockSimulateTransaction.mock.calls.length;
        const outboundFetches = () => vi.mocked(fetch).mock.calls.length;

        it('serves repeat requests inside the TTL without probing again', async () => {
            const first = await GET();
            const firstBody = await first.json();
            expect(first.headers.get('X-Health-Cache')).toBe('MISS');
            expect(firstBody.cache).toEqual({ hit: false, ageSeconds: 0, ttlSeconds: 15 });

            for (let i = 0; i < 25; i++) {
                const again = await GET();
                expect(again.status).toBe(200);
                expect(again.headers.get('X-Health-Cache')).toBe('HIT');
                const body = await again.json();
                expect(body.cache.hit).toBe(true);
                // The probe time is reported, not the request time.
                expect(body.timestamp).toBe(firstBody.timestamp);
                expect(body.dependencies).toEqual(firstBody.dependencies);
            }

            expect(probeRuns()).toBe(1);
            expect(outboundFetches()).toBe(2); // Supabase + IPFS, once
        });

        it('shares one probe run between concurrent requests', async () => {
            let release: () => void = () => {};
            mockSimulateTransaction.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        release = () => resolve({ result: { retval: 'base64-scval' } });
                    }),
            );

            const pending = Array.from({ length: 20 }, () => GET());
            await vi.waitFor(() => expect(probeRuns()).toBe(1));
            release();
            const responses = await Promise.all(pending);

            expect(probeRuns()).toBe(1);
            expect(responses.map((r) => r.status)).toEqual(Array(20).fill(200));
            expect(responses.filter((r) => r.headers.get('X-Health-Cache') === 'MISS')).toHaveLength(1);
        });

        it('probes again once the TTL has passed', async () => {
            let now = 1_000_000;
            vi.spyOn(Date, 'now').mockImplementation(() => now);

            await GET();
            now += 14_999;
            const cached = await GET();
            expect(cached.headers.get('X-Health-Cache')).toBe('HIT');
            expect(cached.headers.get('Cache-Control')).toBe('public, max-age=1, s-maxage=1');
            expect(probeRuns()).toBe(1);

            now += 1;
            const fresh = await GET();
            expect(fresh.headers.get('X-Health-Cache')).toBe('MISS');
            expect(probeRuns()).toBe(2);
        });

        it('caches unhealthy results too, keeping their status code', async () => {
            mockSimulateTransaction.mockRejectedValue(new Error('RPC unreachable'));
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => {
                    throw new Error('Network down');
                }),
            );

            expect((await GET()).status).toBe(503);
            const again = await GET();
            expect(again.status).toBe(503);
            expect(again.headers.get('X-Health-Cache')).toBe('HIT');
            expect(probeRuns()).toBe(1);
        });

        it('lets shared caches store a fresh result for the TTL', async () => {
            const response = await GET();
            expect(response.headers.get('Cache-Control')).toBe('public, max-age=15, s-maxage=15');
        });

        it('honours HEALTH_CACHE_TTL_MS, and 0 turns caching off', async () => {
            process.env.HEALTH_CACHE_TTL_MS = '60000';
            const body = await (await GET()).json();
            expect(body.cache.ttlSeconds).toBe(60);

            healthProbeCache.clear();
            process.env.HEALTH_CACHE_TTL_MS = '0';
            const runsBefore = probeRuns();
            const uncached = await GET();
            await GET();
            expect(probeRuns() - runsBefore).toBe(2);
            expect(uncached.headers.get('Cache-Control')).toBe('no-store');
        });
    });
});
