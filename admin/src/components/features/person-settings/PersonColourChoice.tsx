import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { PERSON_COLOURS, type PersonColour } from '@nessie/schemas'

import { usePersonSettings, useSetPersonColour } from '../../../facades/person-settings/hooks'

export type PersonColourLabels = {
  ariaLabel: string
  /** Each colour's name, said to a screen reader. */
  names: Record<PersonColour, string>
  saveFailed: string
}

/**
 * The person's own colour: the closed palette as round swatches, one radio
 * group that saves when a swatch is pressed. The one control, in Settings ›
 * Profile and on the family's Me page, which only rename and resize it
 * (docs/standards/person-settings.md). Each swatch paints from its
 * `--person-<name>` token.
 */
export const PersonColourChoice = ({ labels, size = 32 }: { labels: PersonColourLabels; size?: number }) => {
  const current = usePersonSettings()
  const save = useSetPersonColour()
  const [pending, setPending] = useState<PersonColour | null>(null)
  const refs = useRef(new Map<PersonColour, HTMLButtonElement>())
  const value = pending ?? current.colour

  const choose = (colour: PersonColour) => {
    if (colour === value) return
    setPending(colour)
    save.mutate(colour, { onSettled: () => setPending(null) })
  }

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const index = Math.max(0, PERSON_COLOURS.indexOf(value ?? PERSON_COLOURS[0]))
    const next = PERSON_COLOURS[(index + step + PERSON_COLOURS.length) % PERSON_COLOURS.length]!
    refs.current.get(next)?.focus()
    choose(next)
  }

  return (
    <div className="person-colour-choice grid gap-2" data-person-colour={value ?? 'none'}>
      <div
        aria-label={labels.ariaLabel}
        className="person-colour-swatches flex flex-wrap gap-3"
        onKeyDown={move}
        role="radiogroup"
        // A surface may resize the swatches for its own layout through this variable.
        style={{ '--swatch-size': `${size}px` } as CSSProperties}
      >
        {PERSON_COLOURS.map((colour) => {
          const checked = value === colour
          const focusable = checked || (value === null && colour === PERSON_COLOURS[0])
          return (
            <button
              aria-checked={checked}
              aria-label={labels.names[colour]}
              className="person-colour-swatch h-[var(--swatch-size)] w-[var(--swatch-size)] rounded-full transition-shadow"
              data-colour={colour}
              disabled={current.isLoading}
              key={colour}
              onClick={() => choose(colour)}
              ref={(node) => { if (node) refs.current.set(colour, node); else refs.current.delete(colour) }}
              role="radio"
              style={{
                '--swatch': `var(--person-${colour})`,
                background: 'var(--swatch)',
                boxShadow: checked ? '0 0 0 3px var(--panel), 0 0 0 6px var(--swatch)' : undefined,
              } as CSSProperties}
              tabIndex={focusable ? 0 : -1}
              title={labels.names[colour]}
              type="button"
            />
          )
        })}
      </div>
      {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{labels.saveFailed}</p> : null}
    </div>
  )
}
