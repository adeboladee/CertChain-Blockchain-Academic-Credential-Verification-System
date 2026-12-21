import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VerifyEntry } from '../src/components/verify/VerifyEntry';

function renderEntry(scanState: 'idle' | 'requesting' | 'success' | 'permission-denied') {
    return renderToStaticMarkup(
        <VerifyEntry
            manualToken=""
            setManualToken={() => undefined}
            onVerify={() => undefined}
            scanMode
            setScanMode={() => undefined}
            scanState={scanState}
            scanMessage="Scanner feedback"
            startScanner={() => undefined}
        />,
    );
}

describe('VerifyEntry scanner announcements', () => {
    it('announces scan failures assertively', () => {
        const html = renderEntry('permission-denied');

        expect(html).toContain('role="alert"');
        expect(html).toContain('aria-live="assertive"');
    });

    it.each(['idle', 'requesting', 'success'] as const)(
        'keeps %s feedback polite',
        (scanState) => {
            const html = renderEntry(scanState);

            expect(html).toContain('role="status"');
            expect(html).toContain('aria-live="polite"');
        },
    );
});
