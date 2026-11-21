import { Icon } from './icons'

/** A centered play glyph over a poster. Its parent provides the link or control. */
export const PlayOverlay = ({ testId }: { testId?: string }) => (
  <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center" data-testid={testId}>
    <span className="grid size-10 place-items-center rounded-full bg-[var(--scrim-strong)] text-[var(--on-accent)]">
      <Icon filled name="play" size="lg" />
    </span>
  </span>
)
