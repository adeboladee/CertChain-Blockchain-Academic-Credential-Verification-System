-- Issue #314: the TTL keeper continues each run from a persisted keyset
-- cursor, but nothing created the table it reads and writes. Every run then
-- started from the beginning and only the first page of credentials was ever
-- bumped. This creates the single-row cursor table.

CREATE TABLE IF NOT EXISTS public.ttl_keeper_cursor (
    id TEXT PRIMARY KEY,
    -- Last credentials.token_id the keeper reached; NULL starts a new sweep.
    last_token_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ttl_keeper_cursor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin can view TTL keeper cursor" ON public.ttl_keeper_cursor;
CREATE POLICY "Admin can view TTL keeper cursor"
    ON public.ttl_keeper_cursor FOR SELECT
    USING (public.is_admin());

COMMENT ON TABLE public.ttl_keeper_cursor IS
    'Keyset cursor for the TTL keeper cron. Writes use the service-role client; '
    'admins can read sweep progress.';
