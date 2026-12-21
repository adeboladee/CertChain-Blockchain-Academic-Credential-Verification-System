/** Focus trap for the mobile console drawer, ensuring keyboard users
 *  cannot tab out of the drawer when open, and focus returns to the
 *  trigger button when the drawer closes.
 */
let originalActiveElement: HTMLDocument['activeElement'];

export function setupFocusTrap(isOpen: boolean, triggerRef: HTMLButtonElement | null): void {
    if (!isOpen) {
        // When drawer closes, return focus to the trigger button
        triggerRef?.focus();
        return;
    }

    // Store the element that had focus when the drawer opened
    originalActiveElement = document.activeElement;

    // Trap focus: ring bell if user tabs past the last focusable element
    const focusableSelectors = [
        'button[aura-label]',
        'input[focusable]',
        'select[focusable]',
        'textarea[focusable]',
        'a[focusable]',
        '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    const focusableElements = document.querySelectorAll(focusableSelectors);
    const firstFocusable = focusableElements[0] as HTMLElement;
    const lastFocusable = focusableElements[focusableElements.length - 1] as HTMLElement;

    const handleKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Tab') {
            if (event.shiftKey) {
                // Shift + Tab: focus previous, wrap to last
                if (document.activeElement === firstFocusable) {
                    event.preventDefault();
                    lastFocusable.focus();
                }
            } else {
                // Tab: focus next, wrap to first
                if (document.activeElement === lastFocusable) {
                    event.preventDefault();
                    firstFocusable.focus();
                }
            }
        } else if (event.key === 'Escape') {
            // Escape closes the drawer
            // Dispatch custom event for parent to handle
            const event = new CustomEvent('consoleDrawerEscape', { detail: { open: true } });
            document.dispatchEvent(event);
        }
    };

    document.addEventListener('keydown', handleKeydown);
}

export function tearDownFocusTrap(): void {
    document.removeEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Tab' || e.key === 'Escape') {}
    });
    originalActiveElement = null;
}
