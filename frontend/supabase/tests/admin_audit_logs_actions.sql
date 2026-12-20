-- Run against a database after applying all migrations. The transaction is
-- rolled back so the fixture leaves no audit rows behind.
BEGIN;

INSERT INTO public.admin_audit_logs (action)
VALUES
    ('poc_handover'),
    ('generate_recovery_link'),
    ('generate_invite_link'),
    ('regenerate_invite_link'),
    ('deactivate_account'),
    ('update_institution'),
    ('create_institution'),
    ('accept_invite'),
    ('triage_self_signup'),
    ('create_student'),
    ('update_student'),
    ('deactivate_student'),
    ('reactivate_student'),
    ('bulk_import_students'),
    ('generate_student_invite'),
    ('claim_wallet_attempt'),
    ('claim_wallet_success'),
    ('link_institution_wallet');

ROLLBACK;
