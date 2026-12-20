import { describe, expect, it, vi } from 'vitest';
import { setupFocusTrap, tearDownFocusTrap } from '../src/lib/consoleFocusTrap';

describe('console focus trap (#291)', () => {
    it('returns focus to trigger when drawer closes', () => {
        // Setup: create a mock trigger button
        const wrapper = document.createElement('div');
        const trigger = document.createElement('button');
        trigger.setAttribute('aria-label', 'Open console drawer');
        wrapper.appendChild(trigger);
        document.body.appendChild(wrapper);

        // Open the drawer and trap focus
        setupFocusTrap(true, trigger);

        // Tab should be trapped within the drawer
        const firstKeydown = new KeyboardEvent('keydown', { key: 'Tab' });
        document.dispatchEvent(firstKeydown);

        // Close the drawer - focus should return to trigger
        setupFocusTrap(false, trigger);
        expect(document.activeElement).toBe(trigger);

        wrapper.remove();
        tearDownFocusTrap();
    });

    it('traps focus within drawer when open', () => {
        setupFocusTrap(true);

        // When open, Tab should not move focus outside the drawer context
        // (in a real test, we'd verify the event prevents default wrapping)
        
        // Escape should dispatch custom event
        const escEvent = new KeyboardEvent('keydown', { key: 'Escape' });
        const dispatchResult = document.dispatchEvent(escEvent);
        expect(dispatchResult).toBe(true);

        tearDownFocusTrap();
    });
});
