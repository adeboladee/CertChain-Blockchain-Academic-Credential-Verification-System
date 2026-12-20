import { describe, expect, it } from 'vitest';
import { focusBounds, isFocusable, trappedTab } from '../src/lib/focusTrap';

const el = (tagName: string, attrs: Record<string, string> = {}) => ({
  tagName,
  getAttribute: (n: string) => attrs[n] ?? null,
});

describe('console drawer focus trap (#291)', () => {
  it('identifies focusable controls and ignores disabled/hidden ones', () => {
    expect(isFocusable(el('A', { href: '/' }))).toBe(true);
    expect(isFocusable(el('BUTTON', { disabled: 'true' }))).toBe(false);
    expect(isFocusable(el('DIV', { tabindex: '-1' }))).toBe(false);
  });
  it('wraps Tab at the bounds', () => {
    const first = el('BUTTON'), last = el('A', { href: '/' }), mid = el('INPUT');
    const bounds = focusBounds([first, mid, last]);
    expect(bounds.first).toBe(first);
    expect(bounds.last).toBe(last);
    expect(trappedTab('Tab', true, first, first, last)).toBe(last);
    expect(trappedTab('Tab', false, last, first, last)).toBe(first);
    expect(trappedTab('Tab', false, mid, first, last)).toBe('prevent');
  });
});
