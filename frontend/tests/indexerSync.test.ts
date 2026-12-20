import { describe, it, expect, vi } from 'vitest';
import { syncLedgerRange, type EventPage } from '../scripts/indexerSync';

type Ev = { ledger: number; id: string };

/** Builds a fake RPC that serves `events` in pages of `pageSize`, using `c:<index>` cursors. */
function fakeRpc(events: Ev[], pageSize: number) {
    const calls: (string | undefined)[] = [];
    const fetchPage = vi.fn(async (cursor: string | undefined): Promise<EventPage<Ev>> => {
        calls.push(cursor);
        const start = cursor ? Number(cursor.slice(2)) : 0;
        const slice = events.slice(start, start + pageSize);
        return { events: slice, cursor: `c:${start + slice.length}` };
    });
    return { fetchPage, calls };
}

describe('syncLedgerRange (#338)', () => {
    it('advances the cursor to endLedger when the range has no events', async () => {
        const rpc = fakeRpc([], 10);
        const result = await syncLedgerRange<Ev>({
            startLedger: 100,
            endLedger: 200,
            maxPages: 10,
            fetchPage: rpc.fetchPage,
            handleEvent: async () => {},
        });
        expect(result.lastCompleteLedger).toBe(200);
        expect(result.failedEvents).toEqual([]);
    });

    it('keeps paging across short pages and processes every event once', async () => {
        // pageSize 2 with 5 events: the RPC returns short pages mid-stream.
        const events: Ev[] = [1, 2, 3, 4, 5].map((ledger) => ({ ledger, id: `e${ledger}` }));
        const rpc = fakeRpc(events, 2);
        const seen: string[] = [];
        const result = await syncLedgerRange<Ev>({
            startLedger: 1,
            endLedger: 10,
            maxPages: 20,
            fetchPage: rpc.fetchPage,
            handleEvent: async (e) => {
                seen.push(e.id);
            },
        });
        expect(seen).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
        expect(result.processed).toBe(5);
        expect(result.lastCompleteLedger).toBe(10);
        // First page uses startLedger (cursor undefined); later pages use the cursor.
        expect(rpc.calls[0]).toBeUndefined();
        expect(rpc.calls[1]).toBe('c:2');
    });

    it('holds the cursor below a failed event so it is replayed next run', async () => {
        const events: Ev[] = [
            { ledger: 5, id: 'ok-a' },
            { ledger: 7, id: 'fail' },
            { ledger: 9, id: 'ok-b' },
        ];
        const rpc = fakeRpc(events, 10);
        const result = await syncLedgerRange<Ev>({
            startLedger: 1,
            endLedger: 20,
            maxPages: 10,
            fetchPage: rpc.fetchPage,
            handleEvent: async (e) => {
                if (e.id === 'fail') throw new Error('db down');
            },
        });
        expect(result.failedEvents.map((e) => e.id)).toEqual(['fail']);
        expect(result.processed).toBe(2);
        expect(result.lastCompleteLedger).toBe(6);
    });

    it('replays idempotently: re-running an overlapping range does not duplicate state', async () => {
        const events: Ev[] = [
            { ledger: 3, id: 'a' },
            { ledger: 4, id: 'b' },
            { ledger: 6, id: 'c' },
        ];
        const store = new Map<string, number>(); // side effect keyed by event id
        let failNext = true;
        const handleEvent = async (e: Ev) => {
            if (e.id === 'c' && failNext) {
                failNext = false;
                throw new Error('transient');
            }
            store.set(e.id, (store.get(e.id) ?? 0) + 1);
        };

        const first = await syncLedgerRange<Ev>({
            startLedger: 1, endLedger: 10, maxPages: 10,
            fetchPage: fakeRpc(events, 10).fetchPage,
            handleEvent,
        });
        expect(first.lastCompleteLedger).toBe(5);

        // Next run resumes at lastCompleteLedger + 1 and overlaps nothing it must not.
        const second = await syncLedgerRange<Ev>({
            startLedger: first.lastCompleteLedger + 1, endLedger: 10, maxPages: 10,
            fetchPage: fakeRpc(events.filter((e) => e.ledger >= 6), 10).fetchPage,
            handleEvent,
        });
        expect(second.failedEvents).toEqual([]);
        expect(second.lastCompleteLedger).toBe(10);
        expect(store.get('a')).toBe(1);
        expect(store.get('b')).toBe(1);
        expect(store.get('c')).toBe(1);
    });

    it('skips events beyond endLedger without processing them', async () => {
        const events: Ev[] = [
            { ledger: 5, id: 'in' },
            { ledger: 15, id: 'out' },
            { ledger: 16, id: 'out2' },
        ];
        const handled: string[] = [];
        const result = await syncLedgerRange<Ev>({
            startLedger: 1, endLedger: 10, maxPages: 10,
            fetchPage: fakeRpc(events, 10).fetchPage,
            handleEvent: async (e) => {
                handled.push(e.id);
            },
        });
        expect(handled).toEqual(['in']);
        expect(result.lastCompleteLedger).toBe(10);
    });

    it('skips events before startLedger to avoid repeated side effects', async () => {
        const events: Ev[] = [
            { ledger: 1, id: 'old' },
            { ledger: 12, id: 'new' },
        ];
        const handled: string[] = [];
        await syncLedgerRange<Ev>({
            startLedger: 10, endLedger: 20, maxPages: 10,
            fetchPage: fakeRpc(events, 10).fetchPage,
            handleEvent: async (e) => {
                handled.push(e.id);
            },
        });
        expect(handled).toEqual(['new']);
    });

    it('processes a cursorless final page once and checkpoints its last event ledger', async () => {
        const handleEvent = vi.fn(async () => {});
        const fetchPage = vi.fn(async () => ({
            events: [{ ledger: 7, id: 'final' }],
        }));
        const result = await syncLedgerRange<Ev>({
            startLedger: 1, endLedger: 10, maxPages: 10,
            fetchPage,
            handleEvent,
        });

        expect(fetchPage).toHaveBeenCalledTimes(1);
        expect(handleEvent).toHaveBeenCalledTimes(1);
        expect(result.processed).toBe(1);
        expect(result.lastCompleteLedger).toBe(7);
    });

    it('throws on a repeated cursor instead of replaying the same page', async () => {
        const handleEvent = vi.fn(async () => {});
        await expect(
            syncLedgerRange<Ev>({
                startLedger: 1, endLedger: 10, maxPages: 10,
                // Always returns the same non-empty page with the same cursor.
                fetchPage: async (cursor) => ({
                    events: [{ ledger: 2, id: 'x' }],
                    cursor: cursor ?? 'same',
                }),
                handleEvent,
            }),
        ).rejects.toThrow(/repeated cursor/);
        expect(handleEvent).toHaveBeenCalledTimes(1);
    });

    it('stops on an empty page whose cursor did not move', async () => {
        const fetchPage = vi.fn(async (): Promise<EventPage<Ev>> => ({ events: [], cursor: 'c:0' }));
        const result = await syncLedgerRange<Ev>({
            startLedger: 1, endLedger: 4, maxPages: 10,
            fetchPage,
            handleEvent: async () => {},
        });
        expect(fetchPage).toHaveBeenCalledTimes(1);
        expect(result.lastCompleteLedger).toBe(4);
    });

    it('bounds paging with maxPages and does not advance past an aborted run', async () => {
        // Each page has one event with a fresh cursor, so only the cap stops it.
        let n = 0;
        await expect(
            syncLedgerRange<Ev>({
                startLedger: 1, endLedger: 1000, maxPages: 3,
                fetchPage: async () => {
                    n++;
                    return { events: [{ ledger: 2, id: `e${n}` }], cursor: `c:${n}` };
                },
                handleEvent: async () => {},
            }),
        ).rejects.toThrow(/safety limit/);
        expect(n).toBe(3);
    });
});
