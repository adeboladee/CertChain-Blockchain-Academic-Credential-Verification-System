-- Seed data for local development. These confirmed users are local-only;
-- Supabase's auth trigger creates their required profile rows.
INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
     'authenticated', 'authenticated', 'admin@acredia.io', '', NOW(),
     '{"provider":"email","providers":["email"]}', '{"name":"Acredia Admin","role":"student"}', NOW(), NOW()),
    ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
     'authenticated', 'authenticated', 'tech@university.edu', '', NOW(),
     '{"provider":"email","providers":["email"]}', '{"name":"Tech University","role":"institution"}', NOW(), NOW()),
    ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
     'authenticated', 'authenticated', 'student@example.com', '', NOW(),
     '{"provider":"email","providers":["email"]}', '{"name":"Alice Student","role":"student"}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles
SET role = 'admin', full_name = 'Acredia Admin'
WHERE id = '00000000-0000-0000-0000-000000000001';

INSERT INTO public.institutions (id, auth_user_id, name, email, wallet_address, verified, status)
VALUES
    ('10000000-0000-0000-0000-000000000001',
     '00000000-0000-0000-0000-000000000002',
     'Tech University',
     'tech@university.edu',
     'GD4CT6FQBUTCG7A3X3QAYXZSZLLJYPMKJNIBD7UCTLKV7MX4XK66OIHU',
     true,
     'verified')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.institution_users (institution_id, auth_user_id, role, status, is_active)
VALUES (
    '10000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002',
    'owner',
    'active',
    true
)
ON CONFLICT (institution_id, auth_user_id) DO NOTHING;

INSERT INTO public.students (
    id, auth_user_id, name, email, wallet_address, institution_id, status, provisioning_origin
)
VALUES
    ('20000000-0000-0000-0000-000000000001',
     '00000000-0000-0000-0000-000000000003',
     'Alice Student',
     'student@example.com',
     'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD',
     '10000000-0000-0000-0000-000000000001',
     'active',
     'institution')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.credentials (
    token_id, 
    student_id, 
    student_wallet_address, 
    institution_id, 
    issuer_wallet_address, 
    ipfs_hash, 
    blockchain_hash, 
    metadata, 
    revoked
) VALUES (
    '1',
    '20000000-0000-0000-0000-000000000001',
    'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD',
    '10000000-0000-0000-0000-000000000001',
    'GD4CT6FQBUTCG7A3X3QAYXZSZLLJYPMKJNIBD7UCTLKV7MX4XK66OIHU',
    'QmDummyHash12345',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    '{"degree": "Bachelor of Science", "major": "Computer Science"}',
    false
) ON CONFLICT (token_id) DO NOTHING;

INSERT INTO public.api_keys (
    id,
    institution_id,
    name,
    key_prefix,
    key_hash,
    revoked
) VALUES (
    '30000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    'Demo API Key',
    'sk_acredia_demo...',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', -- dummy hash
    false
) ON CONFLICT (id) DO NOTHING;

-- Seed indexer state
INSERT INTO public.indexer_state (id, last_ledger)
VALUES ('main', 0)
ON CONFLICT (id) DO NOTHING;
