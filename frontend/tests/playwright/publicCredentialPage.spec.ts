import { expect, test, type Page } from '@playwright/test';
import { createE2eState, installE2eRoutes, seedE2eState } from './e2e-support';

const studentWallet = 'GBSVJNVIAGQEAK3WAAVGXSMT7BMLI4SHAJWKKMRCMJIYG7XESR4ANDZD';
const issuerWallet = 'GAcrediaIssuerWallet0000000000000000000000000000001';

test('renders public credential showcase page with verify CTA, QR, LinkedIn, and export buttons', async ({ page }) => {
    const state = createE2eState({
        role: 'student',
        walletAddress: studentWallet,
        issuedCredentials: [
            {
                id: 'cred-1',
                token_id: '1',
                ipfs_hash: 'e2e-metadata-cid',
                blockchain_hash: 'e2e-tx-1',
                metadata: {
                    credentialData: {
                        studentName: 'Ada Lovelace',
                        degree: 'Bachelor of Science in Computer Science',
                        credentialType: 'diploma',
                        issueDate: '2024-01-01',
                    },
                },
                issued_at: new Date().toISOString(),
                revoked: false,
                issuer_wallet_address: issuerWallet,
                student_wallet_address: studentWallet,
            },
        ],
    });

    await seedE2eState(page, state);
    await installE2eRoutes(page);

    await page.goto('/credentials/1');
    await expect(page.getByRole('heading', { name: 'Verified Academic Credential' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bachelor of Science in Computer Science' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Verify Credential' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'QR Code' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add to LinkedIn' })).toBeVisible();
    await expect(
        page.getByRole('button', { name: 'Download Verifiable Credential (.json)' }),
    ).toBeVisible();
});

// Issue #317: exercise the actions, not just their visibility.

function credentialState() {
    return createE2eState({
        role: 'student',
        walletAddress: studentWallet,
        issuedCredentials: [
            {
                id: 'cred-1',
                token_id: '1',
                ipfs_hash: 'e2e-metadata-cid',
                blockchain_hash: 'e2e-tx-1',
                metadata: {
                    credentialData: {
                        studentName: 'Ada Lovelace',
                        degree: 'Bachelor of Science in Computer Science',
                        credentialType: 'diploma',
                        issueDate: '2024-01-01',
                    },
                },
                issued_at: new Date().toISOString(),
                revoked: false,
                issuer_wallet_address: issuerWallet,
                student_wallet_address: studentWallet,
            },
        ],
    });
}

/** Record clipboard writes instead of touching the real clipboard. */
async function stubClipboard(page: Page) {
    await page.addInitScript(() => {
        const writes: string[] = [];
        (window as unknown as { __clipboardWrites: string[] }).__clipboardWrites = writes;
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (text: string) => {
                    writes.push(text);
                },
            },
        });
    });
}

const clipboardWrites = (page: Page) =>
    page.evaluate(() => (window as unknown as { __clipboardWrites: string[] }).__clipboardWrites);

async function openCredential(page: Page) {
    await seedE2eState(page, credentialState());
    await installE2eRoutes(page);
    await stubClipboard(page);
    await page.goto('/credentials/1');
    await expect(page.getByRole('heading', { name: 'Verified Academic Credential' })).toBeVisible();
}

test.describe('public credential interactions', () => {
    test('the verify CTA opens the verifier for this token', async ({ page }) => {
        await openCredential(page);
        await page.getByRole('link', { name: 'Verify Credential' }).click();
        await expect(page).toHaveURL(/\/verify\?token=1$/);
    });

    test('LinkedIn opens a prefilled certification form in a new tab', async ({ page }) => {
        await openCredential(page);
        const link = page.getByRole('link', { name: 'Add to LinkedIn' });
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', /noopener/);
        const url = new URL((await link.getAttribute('href')) ?? '');
        expect(url.hostname).toContain('linkedin.com');
        expect(url.searchParams.get('name')).toBe('Bachelor of Science in Computer Science');
        expect(url.searchParams.get('certId')).toBe('1');
        expect(url.searchParams.get('certUrl')).toMatch(/\/credentials\/1$/);
    });

    test('copy share link writes the page URL and confirms', async ({ page }) => {
        await openCredential(page);
        await page.getByRole('button', { name: 'Copy Share Link' }).click();
        await expect(page.getByRole('button', { name: 'Copied Link!' })).toBeVisible();
        const writes = await clipboardWrites(page);
        expect(writes).toHaveLength(1);
        expect(writes[0]).toMatch(/\/credentials\/1$/);
        // The confirmation resets so the button can be used again.
        await expect(page.getByRole('button', { name: 'Copy Share Link' })).toBeVisible({ timeout: 5000 });
    });

    test('the QR dialog shows the code and copies the verification link', async ({ page }) => {
        await openCredential(page);
        await page.getByRole('button', { name: 'QR Code' }).click();
        const dialog = page.getByRole('dialog', { name: 'Share Credential' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByLabel('QR code for verifying credential token 1')).toBeVisible();

        await dialog.getByRole('button', { name: 'Copy verification link' }).click();
        await expect(dialog.getByRole('button', { name: 'Verification link copied' })).toBeVisible();
        expect((await clipboardWrites(page)).at(-1)).toContain('1');

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    });

    test('exports a Verifiable Credential JSON for this token', async ({ page }) => {
        await openCredential(page);
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'Download Verifiable Credential (.json)' }).click(),
        ]);
        expect(download.suggestedFilename()).toBe('credential-1-verifiable-credential.json');
        const path = await download.path();
        const { readFileSync } = await import('node:fs');
        const vc = JSON.parse(readFileSync(path, 'utf8'));
        expect(JSON.stringify(vc)).toContain('Bachelor of Science in Computer Science');
        await expect(
            page.getByRole('button', { name: 'Download Verifiable Credential (.json)' }),
        ).toBeEnabled();
    });

    test('a failed export tells the user and re-enables the button', async ({ page }) => {
        // Make building the download fail inside the export's try block.
        await page.addInitScript(() => {
            URL.createObjectURL = () => {
                throw new Error('blob URLs unavailable');
            };
        });
        await openCredential(page);
        const dialogMessage = page.waitForEvent('dialog').then(async (dialog) => {
            const message = dialog.message();
            await dialog.dismiss();
            return message;
        });
        await page.getByRole('button', { name: 'Download Verifiable Credential (.json)' }).click();
        expect(await dialogMessage).toBe(
            'Failed to build the Verifiable Credential export. Please try again.',
        );
        await expect(
            page.getByRole('button', { name: 'Download Verifiable Credential (.json)' }),
        ).toBeEnabled();
    });

    test('an unknown token shows the not-found state instead of actions', async ({ page }) => {
        await seedE2eState(page, credentialState());
        await installE2eRoutes(page);
        await page.goto('/credentials/999');
        await expect(page.getByText(/could not be found|not found/i).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'QR Code' })).toHaveCount(0);
    });
});
