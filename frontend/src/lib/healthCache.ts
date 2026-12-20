/**
 * Single-flight, time-bounded cache for the public health probes (Issue #313).
 *
 * `GET /api/health` is unauthenticated and each run makes three outbound
 * probes (Soroban RPC simulation, Supabase REST, IPFS gateway) with timeouts
 * of up to 8 s. Without a cache every request, from any caller, started a
 * fresh set, so the endpoint could be used to burn function time and to
 * hammer those dependencies.
 *
 * With it, a process runs the probes at most once per TTL window however many
 * requests arrive: concurrent requests during a run share that run, and
 * requests after it reuse the stored result until it expires.
 */

/** Default freshness window for a probe result. */
export const DEFAULT_HEALTH_CACHE_TTL_MS = 15_000;

/**
 * The TTL from `HEALTH_CACHE_TTL_MS`. `0` turns the cache off (every request
 * probes, the old behaviour); invalid values fall back to the default.
 */
export function healthCacheTtlMs(): number {
    const raw = process.env.HEALTH_CACHE_TTL_MS;
    if (raw == null || raw.trim() === '') return DEFAULT_HEALTH_CACHE_TTL_MS;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_HEALTH_CACHE_TTL_MS;
}

export interface CacheRead<T> {
    value: T;
    /** True when the value came from an earlier (or shared in-flight) run. */
    hit: boolean;
    /** How old the value is, in ms. */
    ageMs: number;
}

export interface SingleFlightCache<T> {
    /** Return a fresh-enough value, running `load` only when none is available. */
    get(load: () => Promise<T>, ttlMs: number): Promise<CacheRead<T>>;
    /** Forget the stored value. In-flight runs still settle for their callers. */
    clear(): void;
}

export function createSingleFlightCache<T>(
    now: () => number = () => Date.now(),
): SingleFlightCache<T> {
    let stored: { value: T; at: number } | null = null;
    let inFlight: Promise<{ value: T; at: number }> | null = null;
    let generation = 0;

    return {
        async get(load, ttlMs) {
            const t = now();
            if (stored && ttlMs > 0 && t - stored.at < ttlMs) {
                return { value: stored.value, hit: true, ageMs: t - stored.at };
            }

            if (inFlight) {
                const shared = await inFlight;
                return { value: shared.value, hit: true, ageMs: Math.max(0, now() - shared.at) };
            }

            const runGeneration = generation;
            const run = (async () => {
                const value = await load();
                return { value, at: now() };
            })();
            inFlight = run;
            try {
                const result = await run;
                // A clear() during the run means its result must not be kept.
                if (runGeneration === generation) stored = result;
                return { value: result.value, hit: false, ageMs: 0 };
            } finally {
                // A failed run is not cached: the next request tries again.
                if (inFlight === run) inFlight = null;
            }
        },
        clear() {
            stored = null;
            inFlight = null;
            generation++;
        },
    };
}

/** Process-wide cache used by `GET /api/health`. */
export interface HealthProbeResult {
    httpStatus: number;
    body: unknown;
}

export const healthProbeCache = createSingleFlightCache<HealthProbeResult>();
