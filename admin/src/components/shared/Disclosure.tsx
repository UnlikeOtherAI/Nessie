import type { ReactNode } from 'react'
import { Icon } from '../primitives/icons'

type DisclosureProps = {
  children: ReactNode
  /** What the fold holds, said in a few words: "More options". */
  label: ReactNode
  /** A short read-out beside the label while it is closed: "12 on". */
  summary?: ReactNode
  /** Controlled, for a page that opens it from elsewhere. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  'data-testid'?: string
}

/**
 * Options most people never change, one press away instead of always on the
 * page. A native `<details>`, so it opens with the keyboard and its content is
 * found by the browser's own search; the chevron and the row are the shared
 * look of everything that opens in place.
 */
export const Disclosure = ({ children, 'data-testid': testId, label, onOpenChange, open, summary }: DisclosureProps) => (
  <details
    className="settings-disclosure"
    data-testid={testId}
    onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
    open={open}
  >
    <summary className="settings-disclosure-summary">
      <span className="settings-disclosure-chevron" aria-hidden="true"><Icon name="chevronRight" size="sm" /></span>
      <span className="min-w-0 flex-1">{label}</span>
      {summary ? <span className="settings-disclosure-readout">{summary}</span> : null}
    </summary>
    <div className="settings-disclosure-body">{children}</div>
  </details>
)
