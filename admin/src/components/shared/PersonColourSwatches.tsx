import { useRef, type CSSProperties, type KeyboardEvent } from 'react'
import { PERSON_COLOURS, type PersonColour } from '@nessie/schemas'

/**
 * The closed palette of people's colours as round swatches, one radio group:
 * a person's own colour, or a crew's. Each swatch paints from its
 * `--person-<name>` token.
 */
export const PersonColourSwatches = ({ ariaLabel, names, value, disabled, size = 32, onChange }: {
  ariaLabel: string
  /** Each colour's name, said to a screen reader. */
  names: Record<PersonColour, string>
  value: PersonColour | null
  disabled?: boolean
  size?: number
  onChange: (colour: PersonColour) => void
}) => {
  const refs = useRef(new Map<PersonColour, HTMLButtonElement>())
  const choose = (colour: PersonColour) => { if (colour !== value) onChange(colour) }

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
    <div
      aria-label={ariaLabel}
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
            aria-label={names[colour]}
            className="person-colour-swatch h-[var(--swatch-size)] w-[var(--swatch-size)] rounded-full transition-shadow"
            data-colour={colour}
            disabled={disabled}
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
            title={names[colour]}
            type="button"
          />
        )
      })}
    </div>
  )
}
