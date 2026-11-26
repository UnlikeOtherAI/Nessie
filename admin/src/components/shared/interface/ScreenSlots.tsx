import { Fragment, type ReactNode } from 'react'

/** Keep platform controls mounted by semantic slot when a layout changes order. */
export function ScreenSlots<Slot extends string>({ layout, children }: {
  layout: readonly Slot[]
  children: Record<NoInfer<Slot>, ReactNode>
}) {
  return layout.map(slot => <Fragment key={slot}>{children[slot]}</Fragment>)
}
