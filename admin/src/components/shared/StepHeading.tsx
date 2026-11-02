import type { ReactNode } from 'react'

/**
 * What one step of a dialog asks, and the one sentence that goes with it.
 * Shared by the flows that walk a person through steps in a single dialog, so
 * a step reads the same wherever it is.
 */
export const StepHeading = ({ text, title }: { text?: ReactNode; title: string }) => (
  <div className="grid gap-1">
    <h3 className="text-base font-semibold text-[color:var(--tx)]">{title}</h3>
    {text ? <p className="text-sm text-[color:var(--tx2)]">{text}</p> : null}
  </div>
)
