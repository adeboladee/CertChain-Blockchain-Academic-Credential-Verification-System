/**
 * Pure helpers for an accessible modal focus trap (#291). Kept free of DOM
 * globals so they can be unit-tested without a browser.
 */
export interface FocusableLike {
  readonly tagName: string;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  getAttribute(name: string): string | null;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** True when an element can receive keyboard focus inside the drawer. */
export function isFocusable(el: FocusableLike): boolean {
  if (el.disabled || el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.getAttribute('tabindex') === '-1') return false;
  return FOCUSABLE.split(',').some((sel) => {
    const tag = sel.split('[')[0].toLowerCase();
    return el.tagName.toLowerCase() === tag;
  });
}

/** First and last focusable elements; the container itself is the fallback. */
export function focusBounds<T extends FocusableLike>(items: readonly T[]): { first: T | null; last: T | null } {
  const usable = items.filter(isFocusable);
  return { first: usable[0] ?? null, last: usable[usable.length - 1] ?? null };
}

/** Decide the next focus target for a Tab keypress inside the dialog. */
export function trappedTab<T>(
  key: string,
  shiftKey: boolean,
  active: T,
  first: T,
  last: T,
): T | 'prevent' | null {
  if (key !== 'Tab') return null;
  if (shiftKey && active === first) return last;
  if (!shiftKey && active === last) return first;
  return 'prevent';
}
