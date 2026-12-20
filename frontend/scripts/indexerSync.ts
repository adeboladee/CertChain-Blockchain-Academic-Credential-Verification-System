/**
 * Replay-safe paging for the off-chain indexer (#338).
 *
 * Pure logic with no RPC or database access so it can be unit-tested. The
 * indexer persists the returned `lastCompleteLedger` as its cursor. Every
 * ledger up to and including that value has been fully processed, so a
 * restart or a failed event re-reads from `lastCompleteLedger + 1`. Event
 * handlers must be idempotent, because a replay can re-run events that
 * already succeeded.
 */

export interface EventPage<E> {
    events: E[];
    cursor?: string;
}

export interface SyncLedgerRangeOptions<E extends { ledger: number }> {
    /** First ledger of the range (inclusive). */
    startLedger: number;
    /** Last ledger of the range (inclusive). */
    endLedger: number;
    /** Hard cap on RPC pages per range, to stop runaway paging. */
    maxPages: number;
    /** Fetches one page. `cursor` is undefined for the first page, which starts at `startLedger`. */
    fetchPage: (cursor: string | undefined) => Promise<EventPage<E>>;
    /** Applies one event. Throwing marks the event as failed and holds the cursor below it. */
    handleEvent: (event: E) => Promise<void>;
}

export interface SyncLedgerRangeResult<E> {
    /** Highest ledger for which every event in [startLedger, lastCompleteLedger] succeeded. */
    lastCompleteLedger: number;
    /** Number of events whose handler succeeded in this run. */
    processed: number;
    /** Events whose handler threw. Their ledgers are replayed on the next run. */
    failedEvents: E[];
}

export async function syncLedgerRange<E extends { ledger: number }>(
    opts: SyncLedgerRangeOptions<E>,
): Promise<SyncLedgerRangeResult<E>> {
    const { startLedger, endLedger, maxPages, fetchPage, handleEvent } = opts;
    const failedEvents: E[] = [];
    let processed = 0;
    let pages = 0;
    let cursor: string | undefined;
    let reachedEnd = false;
    let cursorlessLastLedger: number | undefined;

    while (!reachedEnd) {
        if (pages >= maxPages) {
            throw new Error(
                `Pagination safety limit reached (${maxPages} pages) while syncing ledgers ${startLedger}–${endLedger}. Aborting to avoid infinite loop.`,
            );
        }

        const page = await fetchPage(cursor);
        pages++;
        const events = page.events ?? [];
        const nextCursor = page.cursor || undefined;

        if (events.length === 0) {
            // An empty page only continues if the cursor moved. Otherwise the
            // range is exhausted. Short pages are not treated as the end,
            // because the RPC may return fewer events than the requested limit.
            if (nextCursor && nextCursor !== cursor) {
                cursor = nextCursor;
                continue;
            }
            break;
        }

        if (nextCursor && nextCursor === cursor) {
            throw new Error(
                `RPC returned a repeated cursor while syncing ledgers ${startLedger}–${endLedger}; aborting to avoid replaying a page.`,
            );
        }

        for (const event of events) {
            // Events before the window were handled by an earlier run. Skipping
            // them here avoids repeated side effects from RPC oddities.
            if (event.ledger < startLedger) continue;
            // Events are ordered by ledger, so everything after this one is also out of range.
            if (event.ledger > endLedger) {
                reachedEnd = true;
                break;
            }
            try {
                await handleEvent(event);
                processed++;
            } catch {
                failedEvents.push(event);
            }
        }

        if (!nextCursor) {
            cursorlessLastLedger = events.reduce<number | undefined>((latest, event) => {
                if (event.ledger < startLedger || event.ledger > endLedger) return latest;
                return latest === undefined ? event.ledger : Math.max(latest, event.ledger);
            }, undefined);
            reachedEnd = true;
            continue;
        }

        cursor = nextCursor;
    }

    const firstFailedLedger = failedEvents.reduce<number | undefined>(
        (min, e) => (min === undefined || e.ledger < min ? e.ledger : min),
        undefined,
    );
    const lastCompleteLedger = firstFailedLedger === undefined
        ? cursorlessLastLedger ?? endLedger
        : Math.max(startLedger - 1, firstFailedLedger - 1);

    return { lastCompleteLedger, processed, failedEvents };
}
