/** Copy text with explicit success/failure, usable in tests without a DOM. */
export interface ClipboardLike {
    writeText(text: string): Promise<void>;
}

export async function copyTextToClipboard(
    text: string,
    clipboard: ClipboardLike | undefined =
        typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
): Promise<{ ok: boolean; error?: string }> {
    if (!clipboard) {
        return { ok: false, error: 'Clipboard access is not available in this browser.' };
    }
    try {
        await clipboard.writeText(text);
        return { ok: true };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : 'Could not copy the link.',
        };
    }
}
