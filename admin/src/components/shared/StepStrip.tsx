import { Icon } from '../primitives/icons'

export type StepStripStep<Id extends string> = { id: Id; label: string }

/**
 * Where a person is in a connect dialog: every step in order, the ones behind
 * them ticked, the one they are on named. Shared by the dialogs that connect
 * something to Nessie, so the fourth step of adding a computer and the second
 * of connecting a program are read the same way
 * (docs/standards/setup-flows.md).
 */
export const StepStrip = <Id extends string>({ current, label, steps }: {
  current: Id
  /** What the steps add up to, for a screen reader. */
  label: string
  steps: ReadonlyArray<StepStripStep<Id>>
}) => {
  const index = steps.findIndex((step) => step.id === current)
  return (
    <ol aria-label={label} className="grid gap-1 text-xs" data-step-strip
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step, position) => {
        const state = position < index ? 'done' : position === index ? 'current' : 'later'
        const ring = state === 'current' ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
          : state === 'done' ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
            : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]'
        return (
          <li aria-current={state === 'current' ? 'step' : undefined}
            className="grid justify-items-center gap-1.5 text-center" key={step.id}>
            <span className={`flex h-7 w-7 items-center justify-center rounded-full font-semibold ${ring}`}>
              {state === 'done' ? <Icon name="check" size="sm" /> : position + 1}
            </span>
            {/* On a phone only the current step is named; the others do not fit beside each other. */}
            <span className={state === 'current'
              ? 'text-balance font-medium text-[color:var(--tx)]' : 'hidden text-balance text-[color:var(--tx3)] sm:block'}>
              {step.label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
