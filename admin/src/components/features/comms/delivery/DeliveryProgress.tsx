import type { ReactNode } from 'react'

/**
 * How far a send to many people has got — a newsletter going out, an outreach
 * batch going out — shared so both say it the same way: one sentence with the
 * numbers, a thin bar under it, then whatever the send has to say about
 * itself (why it stopped, what failed, what happens next).
 */

/** How far something countable has got: a thin bar under the sentence that says the numbers. */
export const ProgressLine = ({ label, share }: { label: string; share: number }) => (
  <div
    aria-label={label}
    aria-valuemax={100}
    aria-valuemin={0}
    aria-valuenow={Math.round(share * 100)}
    className="h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]"
    role="progressbar"
  >
    <div className="h-full rounded-full bg-[color:var(--accent)]" style={{ width: `${Math.round(share * 100)}%` }} />
  </div>
)

/** What a send has settled so far. Rows not given count as none. */
export type DeliveryCounts = {
  failed: number
  recipients: number
  sent: number
  skipped?: number
  /** Handed to the provider with no answer back: settled, and never sent again. */
  unknown?: number
}

/** The share of the people a send goes to whose message has settled, one way or another. */
export const deliveryShare = (counts: DeliveryCounts): number => {
  const settled = counts.sent + counts.failed + (counts.unknown ?? 0) + (counts.skipped ?? 0)
  return counts.recipients > 0 ? Math.min(1, settled / counts.recipients) : 0
}

export const DeliveryProgress = ({ children, label, share }: {
  /** The send's own notices and lines, under the bar. */
  children?: ReactNode
  /** "Sent to 400 of 1,812": the sentence the bar illustrates. */
  label: string
  share: number
}) => (
  <div className="grid gap-4">
    <div className="grid gap-2" role="status">
      <p className="text-sm text-[color:var(--tx)]">{label}</p>
      <ProgressLine label={label} share={share} />
    </div>
    {children}
  </div>
)
