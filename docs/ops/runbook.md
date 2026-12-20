# Operations Runbook

On-call procedures and incident response for CertChain operators.

---

## Severity Levels

| Level | Description | Response time |
|---|---|---|
| P0 | All credential verification broken; contract unreachable | Immediate |
| P1 | Issuance broken for all institutions; auth down | < 1 hour |
| P2 | Single institution cannot issue; IPFS degraded | < 4 hours |
| P3 | Non-critical feature broken; UI only | Next business day |

---

## Common Incidents

### P0 — Contract unreachable

**Symptoms:** `/verify` returns errors; browser console shows Soroban RPC failures.

**Steps:**
1. Check Stellar network status: https://status.stellar.org
2. Check Soroban RPC health:
   ```bash
   curl -s https://soroban-testnet.stellar.org -X POST \
     -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"getHealth","params":{}}' | jq .
   ```
3. If the RPC is down, set a maintenance banner in the app (env var `NEXT_PUBLIC_MAINTENANCE_MODE=true` if wired up).
4. Wait for SDF to restore the RPC. Stellar testnet RPC outages are typically < 1 hour.
5. If persistent, consider the backup RPC endpoint in `.env.local` (`NEXT_PUBLIC_SOROBAN_RPC_URL`).

### P1 — Issuance broken

**Symptoms:** Institutions get errors on the issuance form; transactions failing.

**Steps:**
1. Check if the contract is paused: `make check-paused` (see `contracts/Makefile`).
2. If paused, check for a known incident. Only the contract owner can unpause:
   ```bash
   stellar contract invoke --id <CONTRACT_ID> --network testnet --source owner -- unpause
   ```
3. Check if the institution's wallet is still authorized:
   ```bash
   make check-issuer ISSUER=<WALLET_ADDRESS>
   ```
4. Check Supabase status: https://status.supabase.com
5. Check Vercel deployment logs for API route errors.

### P2 — IPFS degraded

**Symptoms:** Credential documents load slowly or time out; images missing.

**Steps:**
1. Check Pinata status: https://status.pinata.cloud
2. Verify a specific CID manually:
   ```bash
   curl -I https://gateway.pinata.cloud/ipfs/<CID>
   ```
3. If the primary gateway is down, switch to the public IPFS gateway temporarily by updating
   `NEXT_PUBLIC_PINATA_GATEWAY=https://ipfs.io` in the Vercel env and redeploying.
4. Run the pin keeper to verify redundancy:
   ```bash
   cd frontend && npm run worker:pin-keeper
   ```

### P0 — Database down

**Symptoms:** Login broken; dashboard shows no credentials; all API routes fail.

**Steps:**
1. Check Supabase project status at https://app.supabase.com → your project → Health.
2. If the project is paused (free tier pauses after 1 week of inactivity), click "Restore".
3. If genuinely down, check https://status.supabase.com for an incident.

---

## Regular Maintenance

### Indexer lag monitoring

`frontend/scripts/indexer.ts` emits a structured `indexer_lag_seconds` metric on
every poll, including the last indexed ledger, the network head and the lag in
ledgers and seconds. When the lag exceeds 24 hours it logs a single
`[ALERT] INDEXER LAG ALERT: last indexed ledger …` line (and a recovery line
once it clears). Configure the log alerting rule on that string, and include
the check in the weekly review below alongside the pin-keeper and TTL-keeper
checks.

### Verification mismatch monitoring

The `verification.mismatch` structured metric emits one event per mismatch
category. Its `context.category` is one of `issuer`, `student`, `hash`, `uri`,
`ipfs_integrity`, or `missing_on_chain`; it never includes a token, wallet,
student name, or other PII.

Example log-dashboard queries:

- Vercel Logs: `metric:"verification.mismatch" context.category:"issuer"`
- Count spikes by category: `metric:"verification.mismatch" | stats count() by context.category`
- Check integrity failures: `metric:"verification.mismatch" context.category:"ipfs_integrity"`

### Job queue backlog monitoring

Background work (email notifications from `frontend/scripts/emailWorker.ts`, pin
repair, indexing) is stored in `public.jobs` and claimed through `next_job(queue_name, worker_id)`.
A job's `name` is its queue (e.g. `send_email`); `status` is one of `pending`,
`processing`, `completed` or `failed`. Silent growth here means notifications or
maintenance are late without any user-visible error, so check it on every weekly review.

**Proposed thresholds** (tune after the first month of data):

| Signal | Warn | Page / act now |
|---|---|---|
| Ready backlog (`pending` with `run_at <= now()`) per queue | > 50 jobs | > 500 jobs, or growing for 3 checks in a row |
| Oldest ready job age | > 15 min | > 60 min |
| `processing` jobs locked longer than 15 min | any | any for > 1 hour (worker likely crashed) |
| `failed` jobs created in the last 24 h | > 5 | > 20 |

**Health query** (Supabase SQL editor, service role):

```sql
SELECT
  name,
  count(*) FILTER (WHERE status = 'pending' AND run_at <= now())        AS ready_backlog,
  extract(epoch FROM now() - min(run_at) FILTER (WHERE status = 'pending' AND run_at <= now()))::int
                                                                        AS oldest_ready_age_s,
  count(*) FILTER (WHERE status = 'processing')                         AS processing,
  count(*) FILTER (WHERE status = 'failed' AND updated_at > now() - interval '24 hours') AS failed_24h
FROM public.jobs
GROUP BY name;
```

**Diagnose stuck or failing jobs:**

1. Stuck `processing` jobs (claimed but never completed):
   ```sql
   SELECT id, name, locked_by, locked_at, attempts
   FROM public.jobs
   WHERE status = 'processing' AND locked_at < now() - interval '15 minutes';
   ```
   `locked_by` is `emailWorker@<host>:<pid>` for the email worker. Confirm in the worker's
   logs whether that process is still alive before touching the row.
2. Recent failures and their errors:
   ```sql
   SELECT id, name, attempts, max_attempts, left(error_log, 200) AS error, updated_at
   FROM public.jobs
   WHERE status = 'failed'
   ORDER BY updated_at DESC
   LIMIT 50;
   ```
   The email worker logs each failure as a structured `ERROR` entry with message
   `Job <id> failed` and `requestId` `emailWorker` in the Vercel/host logs.
3. Worker not running at all: `pending` rows keep growing and `processing` stays empty.
   Restart the email worker (`cd frontend && npm run email-worker`) and check its logs for
   `Error fetching jobs`.

**Actions:**

- **Retry a failed job** (after fixing the root cause, e.g. SMTP credentials):
  ```sql
  UPDATE public.jobs
  SET status = 'pending', attempts = 0, locked_at = NULL, locked_by = NULL,
      error_log = NULL, run_at = now(), updated_at = now()
  WHERE id = '<JOB_ID>' AND status = 'failed';
  ```
- **Release a stuck `processing` job** (only after confirming its worker is dead; emails may
  be sent twice if the original worker actually finished the send):
  ```sql
  UPDATE public.jobs
  SET status = 'pending', locked_at = NULL, locked_by = NULL, updated_at = now()
  WHERE id = '<JOB_ID>' AND status = 'processing';
  ```
  `next_job` only claims `pending` rows, so a `processing` row never retries on its own.
- **Backlog after an outage:** restart the worker and re-run the health query; the ready
  backlog should drain within a few poll cycles (the email worker polls every 5 s and claims
  one job per poll). If it does not drain, check for jobs with `attempts >= max_attempts`
  left in `pending` and mark them `failed` with a note in `error_log`.
- **Notify the POC** of any email job that ends `failed` (e.g. an invite or revocation
  notice) and send the recovery link from `docs/ops/email-configuration.md` if it is time-sensitive.

Linked dashboards: Vercel Logs / host logs filtered on `level:"ERROR" requestId:"emailWorker"`,
and the Supabase Table Editor filtered on `public.jobs` by `status`.

### Weekly
- [ ] Check job queue backlog — run the health query above and compare against the thresholds; investigate any `processing` row locked for more than 15 minutes
- [ ] Check pin keeper logs — ensure secondary pins are healthy
- [ ] Check TTL keeper logs — ensure no credentials are approaching expiry (see `docs/ops/ttl-keeper.md`)
- [ ] Check indexer lag metric — look for `indexer_lag_seconds` log lines and any `[ALERT] INDEXER LAG ALERT` entry; investigate the last indexed ledger reported by the alert
- [ ] Review Vercel function error rate in dashboard

### Monthly
- [ ] Rotate `CRON_SECRET` (see `SECRETS_ROTATION.md`)
- [ ] Review admin audit logs in Supabase
- [ ] Check Supabase database size vs plan limits

### Before each release
- [ ] Run `cd frontend && npm test` — all tests green
- [ ] Run `cd contracts && cargo test` — all tests green
- [ ] Deploy to testnet staging environment first
- [ ] Smoke test: issue one credential, verify it, revoke it via the script:
    ```bash
    cd frontend && npx tsx scripts/smoke-test.ts \
      --network testnet \
      --contract-id <TESTNET_CONTRACT_ID> \
      --issuer-secret-key <ISSUER_SECRET_KEY> \
      --student-address <STUDENT_ADDRESS> \
      --credential-hash <SHA256_HEX>
    ```
    The script exits non-zero on any failed step and records transaction hashes to
    `smoke-test-results-testnet.json` (see `frontend/scripts/smoke-test.ts`).

---

## Emergency Contract Pause

If a critical vulnerability is discovered, the contract owner can halt all state-changing
operations immediately:

```bash
stellar contract invoke \
  --id CARWFW27MJ3OJADAUAHI3TDFHIL62YMLVEKTUTMSNXOMH7JJTNZKC3DK \
  --network testnet \
  --source owner \
  -- pause
```

This allows read operations and verification to continue while minting and revocation are halted.
Unpause with `-- unpause` when safe.

---

## Escalation Contacts

| Role | Contact |
|---|---|
| On-call engineer | certchain.stellar@gmail.com |
| Stellar network issues | https://discord.gg/stellardev |
| Supabase support | https://app.supabase.com/support |
| Pinata support | https://app.pinata.cloud/support |
