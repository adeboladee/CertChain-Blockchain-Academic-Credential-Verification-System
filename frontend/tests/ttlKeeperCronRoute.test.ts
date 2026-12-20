import { NextRequest } from 'next/server';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const contractCall = vi.fn((...args: unknown[]) => ({ operation: args }));
  const getLedgerEntries = vi.fn();
  const sign = vi.fn();

  class Contract {
    call(...args: unknown[]) {
      return contractCall(...args);
    }
    address() {
      return { toScAddress: () => ({}) };
    }
  }

  class TransactionBuilder {
    addOperation() {
      return this;
    }
    setTimeout() {
      return this;
    }
    build() {
      return { sign };
    }
  }

  class Server {
    getLedgerEntries(...args: unknown[]) {
      return getLedgerEntries(...args);
    }
    getAccount = vi.fn().mockResolvedValue({});
    simulateTransaction = vi.fn().mockResolvedValue({ result: {} });
    sendTransaction = vi.fn().mockResolvedValue({ status: 'PENDING', hash: 'tx-hash' });
    getTransaction = vi.fn().mockResolvedValue({ status: 'SUCCESS' });
  }

  return {
    contractCall,
    getLedgerEntries,
    sign,
    Contract,
    TransactionBuilder,
    Server,
    authorizeCronRequest: vi.fn(),
    getServiceRoleClient: vi.fn(),
    getRpcClient: vi.fn(() => ({ serverURL: new URL('http://localhost:8000') })),
    captureException: vi.fn(),
    structuredLog: vi.fn(),
    recordMetric: vi.fn(),
    fromSecret: vi.fn(() => ({ publicKey: () => 'GTESTKEEPER', sign })),
    nativeToScVal: vi.fn((value: unknown) => value),
  };
});

vi.mock('@stellar/stellar-sdk', () => ({
  rpc: {
    Server: mocks.Server,
    assembleTransaction: () => ({ build: () => ({ sign: mocks.sign }) }),
    Api: {
      isSimulationError: () => false,
      GetTransactionStatus: {
        SUCCESS: 'SUCCESS',
        NOT_FOUND: 'NOT_FOUND',
        FAILED: 'FAILED',
      },
    },
  },
  Contract: mocks.Contract,
  TransactionBuilder: mocks.TransactionBuilder,
  Networks: { TESTNET: 'Test SDF Network ; September 2015' },
  BASE_FEE: '100',
  Keypair: { fromSecret: mocks.fromSecret },
  nativeToScVal: mocks.nativeToScVal,
  xdr: {
    LedgerKey: {
      contractData: vi.fn((contractData: unknown) => ({ contractData })),
    },
    LedgerKeyContractData: class {
      constructor(public input: unknown) {}
    },
    ContractDataDurability: { persistent: { name: 'persistent', value: 1 } },
  },
}));

vi.mock('@/lib/serverAuth', () => ({
  getServiceRoleClient: mocks.getServiceRoleClient,
}));

vi.mock('@/lib/cronAuth', () => ({
  authorizeCronRequest: mocks.authorizeCronRequest,
}));

vi.mock('@/lib/debug', () => ({
  captureException: mocks.captureException,
  structuredLog: mocks.structuredLog,
  recordMetric: mocks.recordMetric,
}));

vi.mock('@/lib/contractReads', () => ({
  getRpcClient: mocks.getRpcClient,
}));

vi.mock('@/lib/runtimeConfig', () => ({
  getConfiguredContractId: () => 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
}));

const ORIGINAL_ENV = { ...process.env };

function makeRequest(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/cron/ttl-keeper', {
    method: 'GET',
    headers,
  });
}

type CredentialRow = { token_id: number | string; revoked: boolean };

interface FakeSupabaseOptions {
  /** Initial `ttl_keeper_cursor.last_token_id`. */
  cursor?: string | null;
  /** Error returned by the cursor read. */
  cursorReadError?: { message: string } | null;
  /** Error returned by every cursor upsert. */
  cursorWriteError?: { message: string } | null;
}

/**
 * In-memory Supabase client covering the queries the keeper makes: a keyset
 * page of `credentials` (`order`, `limit`, `gt`), `head` counts, and the
 * single-row `ttl_keeper_cursor` table, whose value persists across runs
 * like the real table. token_id is TEXT in the schema, so ordering and `gt`
 * compare strings, as Postgres does.
 */
function installSupabase(rows: CredentialRow[], options: FakeSupabaseOptions = {}) {
  const state = { cursor: options.cursor ?? null };
  const table = rows.map((row) => ({ ...row, token_id: String(row.token_id) }));
  const cursorWrites: Array<string | null> = [];
  const upsert = vi.fn(async (row: { last_token_id: string | null }) => {
    if (options.cursorWriteError) return { error: options.cursorWriteError };
    state.cursor = row.last_token_id;
    cursorWrites.push(row.last_token_id);
    return { error: null };
  });
  const maybeSingle = vi.fn(async () =>
    options.cursorReadError
      ? { data: null, error: options.cursorReadError }
      : { data: state.cursor == null ? null : { last_token_id: state.cursor }, error: null },
  );
  const runLogUpsert = vi.fn().mockResolvedValue({ error: null });

  function credentialsQuery(head: boolean) {
    let after: string | null = null;
    let limit = Number.POSITIVE_INFINITY;
    const run = () => {
      const matching = table
        .filter((row) => after == null || row.token_id > after)
        .sort((x, y) => (x.token_id < y.token_id ? -1 : x.token_id > y.token_id ? 1 : 0));
      return head
        ? { data: null, count: matching.length, error: null }
        : { data: matching.slice(0, limit), error: null };
    };
    const builder = {
      order: () => builder,
      limit: (n: number) => {
        limit = n;
        return builder;
      },
      gt: (_column: string, value: string) => {
        after = value;
        return builder;
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  const from = vi.fn((name: string) => {
    if (name === 'cron_run_log') {
      return { upsert: runLogUpsert };
    }
    if (name === 'ttl_keeper_cursor') {
      return {
        select: () => ({ eq: () => ({ maybeSingle }) }),
        upsert,
      };
    }
    return {
      select: (_columns: string, opts?: { head?: boolean }) => credentialsQuery(opts?.head === true),
    };
  });
  mocks.getServiceRoleClient.mockReturnValue({ from });
  return { from, upsert, runLogUpsert, state, cursorWrites };
}

function credentialRows(count: number, firstTokenId = 1): CredentialRow[] {
  return Array.from({ length: count }, (_, i) => ({ token_id: firstTokenId + i, revoked: false }));
}

async function runKeeper() {
  const { GET } = await import('@/app/api/cron/ttl-keeper/route');
  const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
  return { res, body: await res.json() };
}

/** Token IDs that reached bump_credential, in call order. */
function bumpedTokenIds(): string[] {
  return mocks.contractCall.mock.calls.map((call) => String(call[1]));
}

describe('TTL keeper cron route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    process.env.CRON_SECRET = 'test-secret';
    process.env.TTL_KEEPER_ACCOUNT_SECRET = 'STESTKEEPERSECRET';
    delete process.env.TTL_KEEPER_ACCOUNT_PUBLIC;
    mocks.authorizeCronRequest.mockReturnValue({ ok: true });
    mocks.getLedgerEntries.mockResolvedValue({
      entries: [{ liveUntilLedgerSeq: 100 }],
      latestLedger: 1000,
    });
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('keeps revoked credentials in the bump set and reports them in the summary', async () => {
    const { runLogUpsert } = installSupabase([
      { token_id: 1001, revoked: true },
      { token_id: 1002, revoked: false },
    ]);

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.summary).toMatchObject({
      status: 'succeeded',
      totalCredentials: 2,
      revokedTotal: 1,
      bumpAttempted: 2,
      bumpSucceeded: 2,
      bumpFailed: 0,
    });

    // Both rows, including the revoked one, reached bump_credential.
    expect(mocks.contractCall.mock.calls.map((call) => call[0])).toEqual([
      'bump_credential',
      'bump_credential',
    ]);
    expect(mocks.contractCall.mock.calls.map((call) => call[1])).toEqual([
      BigInt(1001),
      BigInt(1002),
    ]);

    // Each successful bump records its transaction hash in the summary and
    // in the structured run log.
    expect(body.summary.bumpedTransactions).toEqual([
      { tokenId: '1001', txHash: 'tx-hash' },
      { tokenId: '1002', txHash: 'tx-hash' },
    ]);
    expect(mocks.structuredLog).toHaveBeenCalledWith(
      'INFO',
      'TTL keeper run complete',
      expect.any(String),
      expect.objectContaining({
        bumpedTransactions: [
          { tokenId: '1001', txHash: 'tx-hash' },
          { tokenId: '1002', txHash: 'tx-hash' },
        ],
      }),
    );
    expect(runLogUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ job_name: 'ttl-keeper', status: 'succeeded' }),
      { onConflict: 'job_name,run_id' },
    );
  });

  it('is a no-op for credentials whose TTL is already above the threshold', async () => {
    const { runLogUpsert } = installSupabase([{ token_id: 1001, revoked: false }]);
    // Remaining TTL (~46 days of ledgers) is far above the ~6-month
    // PERSISTENT_THRESHOLD, so a second run after a successful bump skips
    // the on-chain call entirely.
    mocks.getLedgerEntries.mockResolvedValue({
      entries: [{ liveUntilLedgerSeq: 4_000_000 }],
      latestLedger: 1000,
    });

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.summary).toMatchObject({
      status: 'succeeded',
      totalCredentials: 1,
      bumpAttempted: 0,
      bumpSucceeded: 0,
      bumpSkipped: 1,
      bumpedTransactions: [],
    });
    expect(mocks.contractCall).not.toHaveBeenCalled();
    expect(runLogUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ job_name: 'ttl-keeper', status: 'succeeded' }),
      { onConflict: 'job_name,run_id' },
    );
  });

  it('records a missing keeper secret as a failed run', async () => {
    const { runLogUpsert } = installSupabase([]);
    delete process.env.TTL_KEEPER_ACCOUNT_SECRET;

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ success: false, status: 'failed' });
    expect(runLogUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        job_name: 'ttl-keeper',
        status: 'failed',
        summary: { error: 'TTL_KEEPER_ACCOUNT_SECRET not configured' },
      }),
      { onConflict: 'job_name,run_id' },
    );
  });

  it('surfaces a missing run-log table instead of returning a successful response', async () => {
    const { runLogUpsert } = installSupabase([]);
    runLogUpsert.mockResolvedValue({
      error: { message: 'relation "cron_run_log" does not exist' },
    });

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toMatchObject({
      success: false,
      error: 'Failed to record TTL keeper run',
      details: 'relation "cron_run_log" does not exist',
    });
  });

  it('marks a run failed when TTL reads fail for every credential', async () => {
    installSupabase([{ token_id: 1001, revoked: false }]);
    mocks.getLedgerEntries.mockRejectedValue(new Error('RPC unavailable'));

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest({ authorization: 'Bearer test-secret' }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toMatchObject({
      success: false,
      status: 'failed',
      summary: { ttlReadFailed: 1, bumpFailed: 0 },
      alert: true,
    });
  });

  describe('coverage across runs (#314)', () => {
    it('visits every credential of a >500 set exactly once per sweep and then wraps', async () => {
      const rows = credentialRows(1203);
      const supabase = installSupabase(rows);

      const seen: string[] = [];
      const summaries: Array<Record<string, unknown>> = [];
      for (let run = 0; run < 3; run++) {
        mocks.contractCall.mockClear();
        const { res, body } = await runKeeper();
        expect(res.status).toBe(200);
        summaries.push(body.summary);
        seen.push(...bumpedTokenIds());
      }

      expect(summaries.map((s) => s.processedThisRun)).toEqual([500, 500, 203]);
      expect(summaries.map((s) => s.remainingAfterRun)).toEqual([703, 203, 0]);
      expect(summaries.map((s) => s.totalInIndex)).toEqual([1203, 1203, 1203]);
      expect(summaries.map((s) => s.wrapped)).toEqual([false, false, true]);
      expect(summaries.every((s) => s.cursorHealthy === true && s.budgetExhausted === false)).toBe(true);
      // Each run starts where the previous one stopped.
      expect(summaries[1].cursorStart).toBe(summaries[0].cursorEnd);
      expect(summaries[2].cursorStart).toBe(summaries[1].cursorEnd);

      // Every credential exactly once, none skipped.
      expect(seen).toHaveLength(rows.length);
      expect(new Set(seen)).toEqual(new Set(rows.map((r) => String(r.token_id))));
      // The sweep wrapped: the cursor is cleared and the next run starts over.
      expect(supabase.state.cursor).toBeNull();
      mocks.contractCall.mockClear();
      const { body } = await runKeeper();
      expect(body.summary.cursorStart).toBeNull();
      expect(body.summary.processedThisRun).toBe(500);
    });

    it('wraps immediately when a full page ends exactly at the last credential', async () => {
      const supabase = installSupabase(credentialRows(500));
      const { body } = await runKeeper();
      expect(body.summary).toMatchObject({
        processedThisRun: 500,
        remainingAfterRun: 0,
        wrapped: true,
      });
      expect(supabase.cursorWrites).toEqual([null]);
    });

    it('honours TTL_KEEPER_BATCH_LIMIT for the page size', async () => {
      process.env.TTL_KEEPER_BATCH_LIMIT = '2';
      installSupabase(credentialRows(5));
      const { body } = await runKeeper();
      expect(body.summary).toMatchObject({
        processedThisRun: 2,
        remainingAfterRun: 3,
        totalInIndex: 5,
        wrapped: false,
      });
    });

    it('stops at the time budget, saves the cursor at the last credential reached and resumes there', async () => {
      process.env.TTL_KEEPER_TIME_BUDGET_MS = '1000';
      const supabase = installSupabase(credentialRows(4));
      // Each TTL read takes 600 ms of wall-clock time.
      let now = 1_000_000;
      const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => now);
      mocks.getLedgerEntries.mockImplementation(async () => {
        now += 600;
        return { entries: [{ liveUntilLedgerSeq: 100 }], latestLedger: 1000 };
      });

      try {
        const first = await runKeeper();
        expect(first.res.status).toBe(200);
        expect(first.body.summary).toMatchObject({
          processedThisRun: 2,
          deferredThisRun: 2,
          budgetExhausted: true,
          wrapped: false,
          cursorEnd: '2',
          remainingAfterRun: 2,
        });
        expect(bumpedTokenIds()).toEqual(['1', '2']);
        expect(supabase.state.cursor).toBe('2');

        mocks.contractCall.mockClear();
        const second = await runKeeper();
        expect(second.body.summary).toMatchObject({ cursorStart: '2', processedThisRun: 2 });
        expect(bumpedTokenIds()).toEqual(['3', '4']);
      } finally {
        dateNow.mockRestore();
      }
    });

    it('always makes progress even when the budget is smaller than one credential', async () => {
      process.env.TTL_KEEPER_TIME_BUDGET_MS = '1';
      let now = 0;
      const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => (now += 10));
      try {
        installSupabase(credentialRows(3));
        const { body } = await runKeeper();
        expect(body.summary.processedThisRun).toBe(1);
        expect(body.summary.budgetExhausted).toBe(true);
      } finally {
        dateNow.mockRestore();
      }
    });

    it('reports a cursor that cannot be saved instead of silently re-scanning the first page', async () => {
      installSupabase(credentialRows(600), {
        cursorWriteError: { message: 'relation "ttl_keeper_cursor" does not exist' },
      });
      const { res, body } = await runKeeper();
      expect(res.status).toBe(200);
      expect(body).toMatchObject({ status: 'partial', alert: true });
      expect(body.summary).toMatchObject({
        cursorHealthy: false,
        cursorError: 'relation "ttl_keeper_cursor" does not exist',
        processedThisRun: 500,
      });
      expect(mocks.structuredLog).toHaveBeenCalledWith(
        'ERROR',
        'TTL keeper: cursor could not be saved; the sweep will not advance',
        expect.any(String),
        expect.objectContaining({ cursorEnd: body.summary.cursorEnd }),
      );
    });

    it('reports a cursor that cannot be read', async () => {
      installSupabase(credentialRows(3), { cursorReadError: { message: 'permission denied' } });
      const { body } = await runKeeper();
      expect(body).toMatchObject({ status: 'partial', alert: true });
      expect(body.summary).toMatchObject({ cursorHealthy: false, cursorError: 'permission denied' });
    });

    it('orders token IDs as text, like the TEXT column, and still covers every row', async () => {
      process.env.TTL_KEEPER_BATCH_LIMIT = '2';
      installSupabase([
        { token_id: 9, revoked: false },
        { token_id: 10, revoked: false },
        { token_id: 100, revoked: false },
      ]);
      const seen: string[] = [];
      for (let run = 0; run < 2; run++) {
        mocks.contractCall.mockClear();
        await runKeeper();
        seen.push(...bumpedTokenIds());
      }
      expect(seen).toEqual(['10', '100', '9']);
    });
  });

  it('returns the auth failure from the cron guard', async () => {
    mocks.authorizeCronRequest.mockReturnValue({
      ok: false,
      status: 401,
      error: 'Unauthorized',
    });

    const { GET } = await import('@/app/api/cron/ttl-keeper/route');
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });
});
