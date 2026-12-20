import { expect, test, type Page, type Request } from '@playwright/test';
import type { E2eWalletBehavior } from '@/lib/e2e';
import { createE2eState, seedE2eState } from './e2e-support';

/**
 * Wallet claim flow (`/claim`, Issue #315).
 *
 * The page proves wallet ownership by signing a server-issued nonce, so the
 * interesting cases are the ways that can fail: the wallet will not connect,
 * cannot sign messages, or the user declines; the server says the wallet is
 * already claimed or the challenge has expired or been used. The stand-in
 * wallet (`E2eState.wallet`) and the mocked `/api/claim/*` routes make each
 * path deterministic; no extension, ledger or database is involved.
 */

const studentWallet = 'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD';
const password = 'Claimed1234';

interface ClaimApi {
    nonceRequests: Array<Record<string, unknown>>;
    verifyRequests: Array<Record<string, unknown>>;
}

type Reply = { status: number; body: Record<string, unknown> };

const nonceOk = (n = 1): Reply => ({
    status: 200,
    body: { success: true, nonce: `e2e-nonce-${n}`, message: `Acredia wallet claim\nNonce: e2e-nonce-${n}` },
});
const verifyOk: Reply = { status: 200, body: { success: true } };

/**
 * Mock `/api/claim/nonce` and `/api/claim/verify`. Each reply list is used in
 * order, the last entry repeating, and every request body is recorded.
 */
async function mockClaimApi(
    page: Page,
    replies: { nonce?: Reply[]; verify?: Reply[] } = {},
): Promise<ClaimApi> {
    const api: ClaimApi = { nonceRequests: [], verifyRequests: [] };
    const nonceReplies = replies.nonce ?? [nonceOk()];
    const verifyReplies = replies.verify ?? [verifyOk];

    const respond = (list: Reply[], seen: number) => list[Math.min(seen, list.length - 1)];
    const body = (request: Request) => (request.postDataJSON() ?? {}) as Record<string, unknown>;

    await page.route('**/api/claim/nonce', async (route) => {
        const reply = respond(nonceReplies, api.nonceRequests.length);
        api.nonceRequests.push(body(route.request()));
        await route.fulfill({
            status: reply.status,
            contentType: 'application/json',
            body: JSON.stringify(reply.body),
        });
    });
    await page.route('**/api/claim/verify', async (route) => {
        const reply = respond(verifyReplies, api.verifyRequests.length);
        api.verifyRequests.push(body(route.request()));
        await route.fulfill({
            status: reply.status,
            contentType: 'application/json',
            body: JSON.stringify(reply.body),
        });
    });
    return api;
}

/** Open `/claim` signed out, with no wallet connected yet. */
async function openClaim(page: Page, wallet: E2eWalletBehavior = {}) {
    await seedE2eState(
        page,
        createE2eState({
            session: null,
            role: 'unknown',
            // Nothing to restore on load, so every test goes through Connect.
            walletAddress: null,
            institution: undefined,
            wallet: { connectAddress: studentWallet, ...wallet },
        }),
    );
    await page.goto('/claim');
    await expect(page.getByRole('heading', { name: 'Claim your credentials' })).toBeVisible();
}

async function connect(page: Page) {
    await page.getByRole('button', { name: 'Connect wallet' }).click();
}

async function fillDetails(page: Page, confirm = password) {
    await page.getByLabel('Email').fill('  student@example.com ');
    await page.getByLabel('Choose a password').fill(password);
    await page.getByLabel('Confirm password').fill(confirm);
}

/** The wallet card's status line (a toast repeats the same text). */
const walletStatus = (page: Page) => page.locator('p', { hasText: /^Connected with / });
const claimButton = (page: Page) => page.getByRole('button', { name: 'Sign and claim' });
const formAlert = (page: Page) => page.locator('form').getByRole('alert');

test.describe('wallet claim flow', () => {
    test('connects, signs the server nonce and creates the account', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page);

        await connect(page);
        await expect(walletStatus(page)).toHaveText('Connected with Freighter');
        await expect(page.getByText(studentWallet)).toBeVisible();

        await fillDetails(page);
        await claimButton(page).click();

        await expect(page.getByRole('status')).toContainText('Your account is ready');
        expect(api.nonceRequests).toEqual([{ walletAddress: studentWallet }]);
        expect(api.verifyRequests).toHaveLength(1);
        expect(api.verifyRequests[0]).toMatchObject({
            walletAddress: studentWallet,
            nonce: 'e2e-nonce-1',
            email: 'student@example.com',
            password,
        });
        // The signature is over the server's message, not one made up client-side.
        expect(typeof api.verifyRequests[0].signature).toBe('string');
        expect(api.verifyRequests[0].signature).not.toBe('');

        await page.getByRole('button', { name: 'Go to sign in' }).click();
        await expect(page).toHaveURL(/\/auth\/login$/);
    });

    test('a closed connect modal leaves the page disconnected without an error', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page, { connectError: 'rejected' });

        await connect(page);

        await expect(page.getByText('Request was canceled in the wallet.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeEnabled();
        await expect(page.getByText('Connect your wallet', { exact: true })).toBeVisible();
        await expect(page.locator('form')).toHaveCount(0);
        expect(api.nonceRequests).toHaveLength(0);
    });

    test('a wallet failure on connect is reported and can be retried', async ({ page }) => {
        await mockClaimApi(page);
        await openClaim(page, { connectError: 'error' });

        await connect(page);

        await expect(page.getByText('The wallet is locked. Unlock it and try again.')).toBeVisible();
        await expect(page.locator('form')).toHaveCount(0);

        // Unlocking the wallet and trying again works.
        await page.evaluate(() => {
            const state = window.__CERTCHAIN_E2E__;
            if (state?.wallet) delete state.wallet.connectError;
        });
        await connect(page);
        await expect(walletStatus(page)).toHaveText('Connected with Freighter');
        await expect(claimButton(page)).toBeVisible();
    });

    test('a wallet without message signing is stopped before the form', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page, { walletId: 'albedo' });

        await connect(page);

        const notice = page.getByRole('alert').filter({ hasText: 'cannot sign messages' });
        await expect(notice).toBeVisible();
        await expect(notice).toContainText('Albedo cannot sign messages');
        await expect(notice).toContainText('Freighter, xBull, Lobstr or Hana');
        await expect(page.locator('form')).toHaveCount(0);
        expect(api.nonceRequests).toHaveLength(0);
    });

    test('a wallet that refuses to sign at claim time explains the fix', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page, { signMessageError: 'unsupported' });

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toContainText(
            'Freighter cannot sign messages, which is how this page proves you own the wallet.',
        );
        expect(api.nonceRequests).toHaveLength(1);
        expect(api.verifyRequests).toHaveLength(0);
        await expect(claimButton(page)).toBeEnabled();
    });

    test('a declined signature is reported and nothing is submitted', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page, { signMessageError: 'rejected' });

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText('Wallet signature was declined.');
        expect(api.verifyRequests).toHaveLength(0);
        await expect(claimButton(page)).toBeEnabled();
        await expect(page.getByRole('status')).toHaveCount(0);
    });

    test('an already-claimed wallet points the student to sign in', async ({ page }) => {
        const message =
            'This wallet has already been claimed. Sign in, or reset your password if you have lost access.';
        const api = await mockClaimApi(page, {
            verify: [{ status: 409, body: { success: false, error: message } }],
        });
        await openClaim(page);

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText(message);
        expect(api.verifyRequests).toHaveLength(1);
        await expect(page.getByRole('status')).toHaveCount(0);
    });

    test('an expired challenge can be retried with a fresh nonce', async ({ page }) => {
        const api = await mockClaimApi(page, {
            nonce: [nonceOk(1), nonceOk(2)],
            verify: [
                {
                    status: 400,
                    body: { success: false, error: 'This challenge has expired. Start the claim again.' },
                },
                verifyOk,
            ],
        });
        await openClaim(page);

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();
        await expect(formAlert(page)).toHaveText('This challenge has expired. Start the claim again.');

        await claimButton(page).click();
        await expect(page.getByRole('status')).toContainText('Your account is ready');
        // The retry asked for a new challenge rather than replaying the old one.
        expect(api.nonceRequests).toHaveLength(2);
        expect(api.verifyRequests.map((request) => request.nonce)).toEqual([
            'e2e-nonce-1',
            'e2e-nonce-2',
        ]);
    });

    test('a used or invalid nonce is reported', async ({ page }) => {
        const api = await mockClaimApi(page, {
            verify: [
                { status: 409, body: { success: false, error: 'This challenge has already been used.' } },
            ],
        });
        await openClaim(page);

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText('This challenge has already been used.');
        expect(api.verifyRequests).toHaveLength(1);
    });

    test('a rejected signature falls back to the generic ownership error', async ({ page }) => {
        // The verify route deliberately answers 401 with no error detail for a
        // bad signature, so it cannot be used as an oracle.
        await mockClaimApi(page, { verify: [{ status: 401, body: { success: false } }] });
        await openClaim(page);

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText('We could not verify ownership of that wallet.');
    });

    test('a failure to start the claim is reported before the wallet is asked to sign', async ({ page }) => {
        const api = await mockClaimApi(page, {
            nonce: [{ status: 500, body: { success: false, error: 'Failed to start the claim' } }],
        });
        await openClaim(page);

        await connect(page);
        await fillDetails(page);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText('Failed to start the claim');
        expect(api.verifyRequests).toHaveLength(0);
    });

    test('mismatched passwords are caught before any request', async ({ page }) => {
        const api = await mockClaimApi(page);
        await openClaim(page);

        await connect(page);
        await fillDetails(page, `${password}x`);
        await claimButton(page).click();

        await expect(formAlert(page)).toHaveText('Passwords do not match.');
        expect(api.nonceRequests).toHaveLength(0);
    });
});
