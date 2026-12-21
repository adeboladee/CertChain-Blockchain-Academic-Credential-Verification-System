# Trap and restore focus for the console mobile drawer (#291)

## Summary
Keyboard and screen-reader users could move focus behind the open mobile drawer.
The drawer now has dialog semantics, receives initial focus, traps Tab within
its controls, and restores focus to the trigger when closed.

## Changes
- `frontend/src/components/console/ConsoleShell.tsx`: added `role="dialog"`,
  `aria-modal="true"`, `aria-label="Navigation"` and `tabIndex={-1}` to the
  drawer; focus moves to the first control on open, Tab/Shift+Tab wrap at the
  bounds, focus outside is pulled back, Escape still closes, and the previously
  focused trigger is restored on close.
- `frontend/src/lib/focusTrap.ts` (new): pure focusable detection and Tab-wrap
  helpers.
- `frontend/tests/consoleDrawerFocusTrap.test.ts` (new): focusable detection and
  Tab wrapping at bounds.

## Acceptance criteria
- [x] Focus stays within the open drawer and returns to the trigger on close.
- [x] Escape still closes the drawer.

## Validation
Focused unit tests included; Playwright/a11y run not executed here (browser
harness and node_modules unavailable).

closes #291
