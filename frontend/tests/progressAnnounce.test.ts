import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { initProgressAnnounce, announceProgressStep } from '../src/lib/progressAnnounce';

describe('progress announce (#294)', () => {
    it('initializes aria-live region on mount', () => {
        const div = document.createElement('div');
        initProgressAnnounce(div);
        expect(div.querySelector('[role="status"]')).toBeInTheDocument();
    });

    it('announces progress step change', () => {
        const div = document.createElement('div');
        initProgressAnnounce(div);
        announceProgressStep('validate', true);
        expect(div.textContent).toContain('Complete: validate');
    });
});
