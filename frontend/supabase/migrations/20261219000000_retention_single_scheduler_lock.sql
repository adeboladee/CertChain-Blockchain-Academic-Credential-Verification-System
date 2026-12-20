-- Issue #273: make the Vercel cron route the sole scheduled retention runner
-- and ensure concurrent/manual invocations cannot start duplicate purges.

BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
       AND EXISTS (
           SELECT 1
           FROM cron.job
           WHERE jobname = 'acredia-retention-purge'
       ) THEN
        PERFORM cron.unschedule('acredia-retention-purge');
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Could not remove pg_cron retention schedule: %', SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.run_retention_purge()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_run_id     uuid;
    v_started    timestamptz := clock_timestamp();
    v_logs       integer := 0;
    v_messages   integer := 0;
    v_duration   integer;
BEGIN
    IF NOT pg_try_advisory_xact_lock(73154, 273) THEN
        RAISE LOG 'Retention purge skipped: another invocation is already running';
        RETURN jsonb_build_object(
            'status', 'skipped',
            'reason', 'already_running'
        );
    END IF;

    INSERT INTO public.maintenance_runs (job) VALUES ('retention')
    RETURNING id INTO v_run_id;

    BEGIN
        v_logs     := public.purge_old_verification_logs();
        v_messages := public.purge_old_contact_messages();
    EXCEPTION WHEN OTHERS THEN
        UPDATE public.maintenance_runs
        SET status      = 'failed',
            finished_at = NOW(),
            duration_ms = (EXTRACT(EPOCH FROM (clock_timestamp() - v_started)) * 1000)::integer,
            error       = SQLERRM
        WHERE id = v_run_id;

        RETURN jsonb_build_object(
            'status', 'failed',
            'runId',  v_run_id,
            'error',  SQLERRM
        );
    END;

    v_duration := (EXTRACT(EPOCH FROM (clock_timestamp() - v_started)) * 1000)::integer;

    UPDATE public.maintenance_runs
    SET status       = 'succeeded',
        finished_at  = NOW(),
        duration_ms  = v_duration,
        rows_deleted = v_logs + v_messages,
        detail       = jsonb_build_object(
                           'verification_logs', v_logs,
                           'contact_messages',  v_messages
                       )
    WHERE id = v_run_id;

    RETURN jsonb_build_object(
        'status',            'succeeded',
        'runId',             v_run_id,
        'rowsDeleted',       v_logs + v_messages,
        'verificationLogs',  v_logs,
        'contactMessages',   v_messages,
        'durationMs',        v_duration
    );
END;
$$;

REVOKE ALL ON FUNCTION public.run_retention_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_retention_purge() TO service_role;

COMMIT;
