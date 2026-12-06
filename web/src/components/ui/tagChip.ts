/** Session tag pill (list filters, tag picker): compact outline, filled when selected. 32px capsule (`.capsule`, --cap-h 2rem), 44px hit area. Put the text in <FitText kind="label" lines={1}>. */
export function tagChipClass(selected: boolean): string {
    return `capsule relative inline-flex max-w-full shrink-0 items-center border text-footnote transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] ${selected
        ? 'border-[var(--social-primary)] bg-[var(--social-primary)] font-semibold text-[var(--social-primary-fg)]'
        : 'border-[var(--social-border)] text-[var(--social-fg)] hover:bg-[var(--social-hover)]'}`
}
