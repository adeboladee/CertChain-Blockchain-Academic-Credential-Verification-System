import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { applyE2eState, createE2eState, installE2eRoutes, seedE2eState } from './e2e-support';

async function runAxe(page: Page) {
    // The app can still be settling (hydration / client-side redirect) right
    // after `goto` resolves. Injecting axe mid-navigation destroys the
    // execution context, so wait for the page to go quiet first.
    await page.waitForLoadState('domcontentloaded');
    await page.waitForLoadState('networkidle').catch(() => {});

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addStyleTag({
        content: `*, *::before, *::after { transition: none !important; animation-duration: 0s !important; opacity: 1 !important; transform: none !important; }`,
    });
    const axeModule = await import('axe-core');
    const axeSource = axeModule.source ?? axeModule.default.source;
    await page.addScriptTag({ content: axeSource });
    return page.evaluate(async () => {
        const axe = (window as unknown as Window & { axe: { run: (node: Element, options: unknown) => Promise<{ violations: Array<{ id: string; impact?: string; help: string }> }> } }).axe;
        return axe.run(document.documentElement, {
            runOnly: {
                type: 'tag',
                values: ['wcag2a', 'wcag2aa'],
            },
        });
    });
}

/** Audits one route and reports violations against that route by name. */
async function expectNoViolations(page: Page, path: string) {
    await page.goto(path);
    await expectCurrentStateClean(page, path);
}

/**
 * Audits the page as it is now, without navigating: for states reached by
 * interacting (an error shown, a dialog open, a wallet connected).
 */
async function expectCurrentStateClean(page: Page, label: string) {
    const results = await runAxe(page);
    expect(
        results.violations,
        `${label} violations: ${JSON.stringify(results.violations, null, 2)}`,
    ).toEqual([]);
}

/** Signed out, no wallet connected: the state `/claim` and recovery start in. */
function signedOutState(overrides: Parameters<typeof createE2eState>[0] = {}) {
    return createE2eState({
        session: null,
        role: 'unknown',
        walletAddress: null,
        institution: undefined,
        ...overrides,
    });
}

const studentWallet = 'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD';

/** A roster with one student of each kind the table renders differently. */
function rosterStudents() {
    const now = new Date().toISOString();
    return [
        {
            id: 'student-1',
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            studentRef: 'S-001',
            walletAddress: studentWallet,
            status: 'active',
            hasAccount: true,
            invitedAt: now,
            inviteAcceptedAt: now,
            claimedAt: null,
            deactivatedAt: null,
            createdAt: now,
        },
        {
            id: 'student-2',
            name: 'Grace Hopper',
            email: 'grace@example.com',
            studentRef: null,
            walletAddress: null,
            status: 'invited',
            hasAccount: false,
            invitedAt: now,
            inviteAcceptedAt: null,
            claimedAt: null,
            deactivatedAt: null,
            createdAt: now,
        },
    ];
}

function institutionState() {
    return createE2eState({
        role: 'institution',
        walletAddress: 'GAcrediaIssuerWallet0000000000000000000000000000001',
        authorizedIssuers: ['GAcrediaIssuerWallet0000000000000000000000000000001'],
        issuedCredentials: [
            {
                id: 'cred-1',
                token_id: '1',
                ipfs_hash: 'e2e-metadata-cid',
                blockchain_hash: 'e2e-tx-1',
                metadata: {
                    credentialData: {
                        studentName: 'Ada Lovelace',
                        degree: 'Bachelor of Science',
                        credentialType: 'diploma',
                        issueDate: '2024-01-01',
                    },
                },
                issued_at: new Date().toISOString(),
                revoked: false,
                issuer_wallet_address: 'GAcrediaIssuerWallet0000000000000000000000000000001',
                student_wallet_address: 'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD',
            },
        ],
    });
}

function adminState() {
    return createE2eState({
        role: 'admin',
        walletAddress: 'GAcrediaAdminWallet00000000000000000000000000000001',
        contractOwner: 'GAcrediaAdminWallet00000000000000000000000000000001',
        authorizedIssuers: [],
        session: {
            user: { id: 'admin-user-1', email: 'admin@acredia.test' },
            access_token: 'e2e-admin-token',
        },
    });
}

/**
 * The WCAG audit is split by area rather than run as one long test.
 *
 * Auditing eleven routes in a single test took ~37s of a 45s budget on a fast
 * developer machine, leaving almost no headroom — on CI's 2-core runner it
 * exceeded the timeout and failed as "Test timeout of 45000ms exceeded", which
 * reads like an accessibility failure but is purely a scheduling one.
 *
 * Splitting gives each group its own budget and, just as importantly, names the
 * failing area instead of reporting a single opaque timeout. Raising the global
 * timeout would have hidden the fragility rather than removed it.
 */
test.describe('WCAG 2.1 AA accessibility audit', () => {
    test('public pages', async ({ page }) => {
        await expectNoViolations(page, '/');
        await expectNoViolations(page, '/about');
        await expectNoViolations(page, '/auth/login');
        // Registration was removed (Issue #239); contact is where onboarding
        // starts now, so that is the page worth auditing.
        await expectNoViolations(page, '/contact');
    });

    test('institution console', async ({ page }) => {
        await seedE2eState(page, institutionState());
        await installE2eRoutes(page);

        await expectNoViolations(page, '/dashboard');
        // The former institution tabs are real routes now, so each one is
        // audited in its own right.
        await expectNoViolations(page, '/dashboard/issue');
        await expectNoViolations(page, '/dashboard/issued');
    });

    test('public verification surfaces', async ({ page }) => {
        await seedE2eState(page, institutionState());
        await installE2eRoutes(page);

        await expectNoViolations(page, '/verify?token=1');
        await expectNoViolations(page, '/credentials/1');
    });

    // Issue #316: the high-risk forms and their error states.
    test('wallet claim', async ({ page }) => {
        await seedE2eState(page, signedOutState());
        await page.route('**/api/claim/nonce', (route) =>
            route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({ success: false, error: 'Failed to start the claim' }),
            }),
        );

        // Disconnected: the Connect button and the explanation.
        await expectNoViolations(page, '/claim');

        // Connected: the email/password form and its requirement checklist.
        await page.getByRole('button', { name: 'Connect wallet' }).click();
        const submit = page.getByRole('button', { name: 'Sign and claim' });
        await expect(submit).toBeVisible();
        await expectCurrentStateClean(page, '/claim (connected)');

        // A failed claim: the inline error alert.
        await page.getByLabel('Email').fill('student@example.com');
        await page.getByLabel('Choose a password').fill('Claimed1234');
        await page.getByLabel('Confirm password').fill('Claimed1234');
        await submit.click();
        await expect(page.locator('form').getByRole('alert')).toHaveText('Failed to start the claim');
        await expectCurrentStateClean(page, '/claim (error)');
    });

    test('account recovery', async ({ page }) => {
        await seedE2eState(page, signedOutState());
        let recoverStatus = 200;
        await page.route('**/auth/v1/recover**', (route) =>
            route.fulfill({
                status: recoverStatus,
                contentType: 'application/json',
                body: JSON.stringify(
                    recoverStatus === 200 ? {} : { code: recoverStatus, msg: 'Rate limit exceeded' },
                ),
            }),
        );

        await expectNoViolations(page, '/auth/forgot-password');
        const email = page.getByLabel('Email');
        const send = page.locator('form').getByRole('button');

        // Sent: the confirmation status.
        await email.fill('student@example.com');
        await send.click();
        await expect(page.getByRole('status')).toBeVisible();
        await expectCurrentStateClean(page, '/auth/forgot-password (sent)');

        // Refused: the error alert.
        recoverStatus = 429;
        await page.reload();
        await page.getByLabel('Email').fill('student@example.com');
        await page.locator('form').getByRole('button').click();
        // Scoped to the form: Next's route announcer is also role="alert".
        await expect(page.locator('form').getByRole('alert')).toBeVisible();
        await expectCurrentStateClean(page, '/auth/forgot-password (error)');

        // No recovery session: the expired-link state.
        await expectNoViolations(page, '/auth/reset-password');
        await expect(page.getByRole('button', { name: 'Request new reset link' })).toBeVisible();
        await expectCurrentStateClean(page, '/auth/reset-password (expired link)');
    });

    test('password reset form', async ({ page }) => {
        // A recovery session is what the emailed link establishes.
        await seedE2eState(page, createE2eState({ role: 'student', institution: undefined }));

        await page.goto('/auth/reset-password');
        const newPassword = page.getByLabel('New password', { exact: true });
        await expect(newPassword).toBeVisible();
        await expectCurrentStateClean(page, '/auth/reset-password (form)');

        // Mismatched passwords: the inline validation alert.
        await newPassword.fill('Claimed1234');
        await page.getByLabel(/confirm/i).fill('Different1234');
        await page.locator('form').getByRole('button', { name: /password/i }).click();
        await expect(page.locator('form').getByRole('alert')).toHaveText('Passwords do not match.');
        await expectCurrentStateClean(page, '/auth/reset-password (mismatch)');
    });

    test('institution students and settings', async ({ page }) => {
        await seedE2eState(page, institutionState());
        await installE2eRoutes(page);
        await page.route('**/api/institution/students**', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, students: rosterStudents() }),
            }),
        );

        await page.goto('/dashboard/students');
        await expect(page.getByText('Grace Hopper')).toBeVisible();
        await expectCurrentStateClean(page, '/dashboard/students');

        await page.getByRole('button', { name: 'Add student' }).click();
        await expect(page.getByRole('dialog', { name: 'Add student' })).toBeVisible();
        await expectCurrentStateClean(page, '/dashboard/students (add dialog)');

        await page.goto('/dashboard/settings');
        await expect(page.getByRole('heading', { name: 'Delete my account' })).toBeVisible();
        await expectCurrentStateClean(page, '/dashboard/settings');

        // The irreversible-action confirmation is the riskiest control here.
        await page.getByRole('button', { name: 'Delete my account' }).click();
        await expect(page.getByLabel(/Type DELETE to confirm/)).toBeVisible();
        await expectCurrentStateClean(page, '/dashboard/settings (delete confirmation)');
    });

    test('admin console, including the wallet gate', async ({ page }) => {
        await seedE2eState(page, institutionState());
        await installE2eRoutes(page);

        // `applyE2eState` writes to sessionStorage, which throws
        // "Access is denied for this document" on the blank page a fresh
        // context starts on. Navigate first so there is a real origin to
        // write to — the original single-test version got this for free from
        // the preceding audits.
        await page.goto('/');

        // Switching roles has to overwrite the stored state — re-seeding would
        // be ignored and this audit would silently re-check /dashboard.
        const admin = adminState();
        await applyE2eState(page, admin);

        await page.goto('/admin');
        // Guards the role switch above: as an institution this page would
        // redirect to /dashboard and the audit below would pass without ever
        // seeing /admin.
        await expect(page.getByRole('navigation', { name: 'Admin navigation' })).toBeVisible();
        let results = await runAxe(page);
        expect(
            results.violations,
            `/admin violations: ${JSON.stringify(results.violations, null, 2)}`,
        ).toEqual([]);

        // The wallet gate is a distinct visual treatment (warning-toned,
        // centred), so it gets audited in its own right (ACREDIA-STELLAR#225).
        await applyE2eState(page, { ...admin, walletAddress: null });

        await page.goto('/admin');
        await expect(page.getByRole('heading', { name: 'Wallet connection required' })).toBeVisible();
        results = await runAxe(page);
        expect(
            results.violations,
            `/admin wallet gate violations: ${JSON.stringify(results.violations, null, 2)}`,
        ).toEqual([]);
    });
});
