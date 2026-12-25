import { useState } from 'react'
import type { CalendarVisibility } from '@nessie/schemas'

import { TabBar } from '../../primitives/TabBar'
import { useCalendarVisibility, useSetCalendarVisibility } from '../../../facades/team-calendar/hooks'

export type CalendarVisibilityLabels = {
  ariaLabel: string
  guests: string
  everything: string
  busy: string
  nothing: string
  /** One sentence per choice saying what the others see. */
  help: Record<CalendarVisibility, string>
  saveFailed: string
}

/** From the most shown to the least. */
export const CHOICES: readonly CalendarVisibility[] = ['guests', 'everything', 'busy', 'nothing']

/**
 * What the people in the person's team see of their connected calendar: the
 * one control, in Settings, on the family Calendar and in the family's Setup,
 * which only rename it. It saves when it is pressed and is always the
 * person's own (personal level, never locked by anyone else).
 *
 * A `suggestion` names a choice and says so in one line while the person has
 * not chosen yet; it never selects or saves anything by itself, so the stored
 * default stays until they press.
 */
export const CalendarVisibilityChoice = ({ labels, suggestion }: {
  labels: CalendarVisibilityLabels
  suggestion?: { value: CalendarVisibility; label: string }
}) => {
  const current = useCalendarVisibility()
  const save = useSetCalendarVisibility()
  const [pending, setPending] = useState<CalendarVisibility | null>(null)
  const value = pending ?? current.value
  return (
    <div className="grid gap-2" data-calendar-visibility={value}
      data-calendar-suggested={suggestion && !current.chosen ? suggestion.value : undefined}>
      <TabBar
        ariaLabel={labels.ariaLabel}
        fullWidth
        items={CHOICES.map((choice) => ({
          disabled: current.isLoading,
          label: labels[choice],
          value: choice,
        }))}
        onChange={(next) => {
          setPending(next)
          save.mutate(next, { onSettled: () => setPending(null) })
        }}
        role="radiogroup"
        value={value}
      />
      {suggestion && !current.chosen && pending === null ? (
        <p className="text-sm font-semibold leading-6 text-[color:var(--accent)]">{suggestion.label}</p>
      ) : null}
      <p className="text-sm leading-6 text-[color:var(--tx2)]">{labels.help[value]}</p>
      {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{labels.saveFailed}</p> : null}
    </div>
  )
}
