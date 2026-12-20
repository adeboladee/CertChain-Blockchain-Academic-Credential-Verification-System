import { describe, expect, it, vi } from 'vitest';
import {
    createSingleFlightCache,
    DEFAULT_HEALTH_CACHE_TTL_MS,
    healthCacheTtlMs,
} from '../src/lib/healthCache';

describe('createSingleFlightCache (#313)', () => {
    it('does not cache a failed run, so the next call retries', async () => {
        const cache = createSingleFlightCache<number>();
        const load = vi
            .fn<() => Promise<number>>()
            .mockRejectedValueOnce(new Error('probe crashed'))
            .mockResolvedValueOnce(7);

        await expect(cache.get(load, 10_000)).rejects.toThrow('probe crashed');
        await expect(cache.get(load, 10_000)).resolves.toMatchObject({ value: 7, hit: false });
        await expect(cache.get(load, 10_000)).resolves.toMatchObject({ value: 7, hit: true });
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('drops the result of a run that was in flight when clear() was called', async () => {
        const cache = createSingleFlightCache<string>();
        let finish: (value: string) => void = () => {};
        const pending = cache.get(
            () => new Promise<string>((resolve) => (finish = resolve)),
            10_000,
        );
        cache.clear();
        finish('stale');
        await expect(pending).resolves.toMatchObject({ value: 'stale' });

        await expect(cache.get(async () => 'fresh', 10_000)).resolves.toMatchObject({
            value: 'fresh',
            hit: false,
        });
    });

    it('reports the age of a cached value', async () => {
        let now = 0;
        const cache = createSingleFlightCache<string>(() => now);
        await cache.get(async () => 'v', 10_000);
        now = 4_200;
        await expect(cache.get(async () => 'other', 10_000)).resolves.toEqual({
            value: 'v',
            hit: true,
            ageMs: 4_200,
        });
    });
});

describe('healthCacheTtlMs', () => {
    it('reads HEALTH_CACHE_TTL_MS and falls back on bad values', () => {
        const original = process.env.HEALTH_CACHE_TTL_MS;
        try {
            delete process.env.HEALTH_CACHE_TTL_MS;
            expect(healthCacheTtlMs()).toBe(DEFAULT_HEALTH_CACHE_TTL_MS);
            process.env.HEALTH_CACHE_TTL_MS = '2500';
            expect(healthCacheTtlMs()).toBe(2500);
            process.env.HEALTH_CACHE_TTL_MS = '0';
            expect(healthCacheTtlMs()).toBe(0);
            process.env.HEALTH_CACHE_TTL_MS = '-5';
            expect(healthCacheTtlMs()).toBe(DEFAULT_HEALTH_CACHE_TTL_MS);
            process.env.HEALTH_CACHE_TTL_MS = 'soon';
            expect(healthCacheTtlMs()).toBe(DEFAULT_HEALTH_CACHE_TTL_MS);
        } finally {
            if (original == null) delete process.env.HEALTH_CACHE_TTL_MS;
            else process.env.HEALTH_CACHE_TTL_MS = original;
        }
    });
});
