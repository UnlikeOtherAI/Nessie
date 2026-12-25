import { useState } from 'react'
import type { PersonColour } from '@nessie/schemas'

import { usePersonSettings, useSetPersonColour } from '../../../facades/person-settings/hooks'
import { PersonColourSwatches } from '../../shared/PersonColourSwatches'

export type PersonColourLabels = {
  ariaLabel: string
  /** Each colour's name, said to a screen reader. */
  names: Record<PersonColour, string>
  saveFailed: string
}

/**
 * The person's own colour, saved when a swatch is pressed. The one control, in
 * Settings › Profile and on the family's Me page, which only rename and resize
 * it (docs/standards/person-settings.md).
 */
export const PersonColourChoice = ({ labels, size = 32 }: { labels: PersonColourLabels; size?: number }) => {
  const current = usePersonSettings()
  const save = useSetPersonColour()
  const [pending, setPending] = useState<PersonColour | null>(null)
  const value = pending ?? current.colour

  const choose = (colour: PersonColour) => {
    setPending(colour)
    save.mutate(colour, { onSettled: () => setPending(null) })
  }

  return (
    <div className="person-colour-choice grid gap-2" data-person-colour={value ?? 'none'}>
      <PersonColourSwatches ariaLabel={labels.ariaLabel} disabled={current.isLoading} names={labels.names} onChange={choose} size={size}
        value={value} />
      {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{labels.saveFailed}</p> : null}
    </div>
  )
}
