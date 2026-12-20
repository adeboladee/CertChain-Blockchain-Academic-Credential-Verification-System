import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function readSql(...segments: string[]) {
    return readFileSync(join(process.cwd(), ...segments), 'utf8');
}

// The schema is consolidated into a single idempotent Supabase migration
// file; there is no separate database_schema.sql anymore (it was folded in).
const setup = readSql('supabase', 'migrations', '20260730000000_initial_schema.sql');

describe('database migration policy model', () => {
    it('keeps the consolidated schema free of permissive public policies', () => {
        expect(setup).not.toMatch(/CREATE POLICY\s+"Anyone can insert institutions"/i);
        expect(setup).not.toMatch(/CREATE POLICY\s+"Anyone can insert students"/i);
        expect(setup).not.toMatch(/CREATE POLICY\s+"Anyone can view verification logs"/i);
        expect(setup).not.toMatch(/CREATE POLICY\s+"Anyone can insert verification logs"/i);
        expect(setup).not.toMatch(/CREATE POLICY\s+"Public can count institutions"/i);
        expect(setup).not.toMatch(/CREATE POLICY\s+"Public can count students"/i);
        expect(setup).not.toMatch(
            /CREATE POLICY\s+"Public can view credentials for verification"/i,
        );

        const truthyChecks = setup.match(/WITH\s+CHECK\s*\(\s*true\s*\)/gi) ?? [];
        expect(truthyChecks.length).toBe(0);
        expect(setup).toContain('DROP POLICY IF EXISTS "Anyone can insert verification logs"');
        expect(setup).toContain('CREATE POLICY "Admin can insert verification logs"');
    });

    it('keeps signup mirror triggers in the canonical schema path', () => {
        expect(setup).toContain('CREATE OR REPLACE FUNCTION public.handle_new_user()');
        expect(setup).toContain('CREATE OR REPLACE FUNCTION public.handle_new_student_user()');
        expect(setup).toContain('CREATE OR REPLACE FUNCTION public.handle_new_institution_user()');
        expect(setup).toContain('CREATE TRIGGER on_auth_user_created_student');
        expect(setup).toContain('CREATE TRIGGER on_auth_user_created_institution');
        expect(setup).toContain('SECURITY DEFINER SET search_path = public');
    });

    it('defines the production RLS policy set', () => {
        expect(setup).toContain(
            'DROP POLICY IF EXISTS "Public can view credentials for verification"',
        );
        expect(setup).toContain('DROP POLICY IF EXISTS "Public can count institutions"');
        expect(setup).toContain('CREATE POLICY "Institutions can insert own data"');
        expect(setup).toContain('CREATE POLICY "Admin can view all credentials"');
        expect(setup).toContain('CREATE OR REPLACE FUNCTION public.is_admin()');
    });

    it('is safe to re-run (idempotent guards present)', () => {
        expect(setup).toContain('CREATE TABLE IF NOT EXISTS public.profiles');
        expect(setup).toContain('CREATE TABLE IF NOT EXISTS public.credentials');
        expect(setup).toMatch(/DROP TRIGGER IF EXISTS on_auth_user_created\b/);
        expect(setup).toContain('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    });

    it('stores credential hash schema metadata', () => {
        expect(setup).toContain('metadata_schema_version INTEGER NOT NULL DEFAULT 1');
        expect(setup).toContain(
            "hash_algorithm          TEXT NOT NULL DEFAULT 'sha256:canonical-json:v1'",
        );
    });

    it('indexes privacy-safe verification audit aggregates', () => {
        expect(setup).toContain('idx_verification_logs_created_at');
        expect(setup).toContain('idx_verification_logs_result_type');
        expect(setup).toContain("verification_result->>'result_type'");
    });

    it('stamps legacy credential rows before enforcing hash metadata requirements', () => {
        expect(setup).toContain("WHEN hash_algorithm = 'sha256:canonical-json:v1' THEN 1");
        expect(setup).toContain('ELSE 0');
        expect(setup).toContain("WHEN metadata_schema_version = 0 THEN 'sha256:json-stringify'");
        expect(setup).toContain('ALTER COLUMN metadata_schema_version SET NOT NULL');
        expect(setup).toContain('ALTER COLUMN hash_algorithm SET NOT NULL');
    });

    it('defines POC handover, admin audit logs, and institution multi-user tables', () => {
        const handoverMigration = readSql(
            'supabase',
            'migrations',
            '20260806000000_poc_handover_and_audit.sql',
        );

        expect(handoverMigration).toContain('CREATE TABLE IF NOT EXISTS public.admin_audit_logs');
        expect(handoverMigration).toContain('CREATE TABLE IF NOT EXISTS public.institution_users');
        expect(handoverMigration).toContain('ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true');
        expect(handoverMigration).toContain('CREATE POLICY "Admin can view admin audit logs"');
        expect(handoverMigration).toContain('CREATE POLICY "Institution members can view colleagues"');
    });

    it('keeps every supported admin audit action accepted by the latest constraint and SQL insert test', () => {
        const actions = [
            'poc_handover',
            'generate_recovery_link',
            'generate_invite_link',
            'regenerate_invite_link',
            'deactivate_account',
            'update_institution',
            'create_institution',
            'accept_invite',
            'triage_self_signup',
            'create_student',
            'update_student',
            'deactivate_student',
            'reactivate_student',
            'bulk_import_students',
            'generate_student_invite',
            'claim_wallet_attempt',
            'claim_wallet_success',
            'link_institution_wallet',
        ];
        const migration = readSql(
            'supabase',
            'migrations',
            '20261218000000_admin_audit_action_vocabulary.sql',
        );
        const sqlInsertTest = readSql('supabase', 'tests', 'admin_audit_logs_actions.sql');
        const allowedActions = migration.match(
            /ADD CONSTRAINT admin_audit_logs_action_check CHECK \(\s*action IN \(([\s\S]*?)\)\s*\)/,
        )?.[1];
        const constraintActions = [...(allowedActions ?? '').matchAll(/'([^']+)'/g)]
            .map(([, action]) => action)
            .sort();
        const insertedActions = [...sqlInsertTest.matchAll(/^\s*\('([^']+)'\)[,;]?$/gm)]
            .map(([, action]) => action)
            .sort();

        expect(allowedActions).toBeDefined();
        expect(constraintActions).toEqual([...actions].sort());
        expect(insertedActions).toEqual([...actions].sort());
    });

    it('defines the TTL keeper run-log contract consumed by cron and admin stats', () => {
        const migration = readSql(
            'supabase',
            'migrations',
            '20261126000000_ttl_keeper_run_log.sql',
        );

        expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.cron_run_log');
        expect(migration).toContain('job_name TEXT NOT NULL');
        expect(migration).toContain('run_id UUID NOT NULL');
        expect(migration).toContain("status IN ('succeeded', 'partial', 'failed')");
        expect(migration).toContain('summary JSONB NOT NULL');
        expect(migration).toContain('completed_at TIMESTAMPTZ NOT NULL');
        expect(migration).toContain('PRIMARY KEY (job_name, run_id)');
        expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
        expect(migration).toContain('USING (public.is_admin())');
    });
});

