/** Announces progress step changes for screen readers via aria-live region. */
let liveRegion: HTMLDivElement | null = null;

export function initProgressAnnounce(parent: Element): void {
    if (liveRegion) return;
    liveRegion = document.createElement('div');
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    liveRegion.setAttribute('aria-atomic', 'true');
    liveRegion.className = 'sr-only';
    parent.appendChild(liveRegion);
}

export function announceProgressStep(stepKey: string | null, isComplete: boolean): void {
    if (!liveRegion) return;
    const label = isComplete ? `Complete: ${stepKey}` : `In progress: ${stepKey}`;
    liveRegion.textContent = label;
}

/** Called by the form when progressStep changes. */
export function useProgressAnnounce(form: {
    progressStep: string | undefined;
    setProgressStep: React.Dispatch<React.SetStateAction<string | undefined>>;
    initProgressAnnounce: (parent: Element) => void;
}): void {
    // Initialize once when the form mounts
    useEffect(() => {
        initProgressAnnounce(form.progressStep ? document.body : document.documentElement);
    }, [form.progressStep]);

    // Announce when step changes
    useEffect(() => {
        if (form.progressStep) {
            const step = form.progressSteps.find((s) => s.key === form.progressStep);
            announceProgressStep(step?.label, /* isComplete */ true);
        }
    }, [form.progressStep]);
}
