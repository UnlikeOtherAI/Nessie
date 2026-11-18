import type { ReactNode } from 'react'
import { useId } from 'react'
import { SectionLabel } from '../primitives/SectionLabel'
import { TabBar } from '../primitives/TabBar'
import { renderFieldError } from './FormFieldError'

/**
 * Pick exactly one option, inside a form.
 *
 * Five hand-rolled versions existed: three byte-identical button rows copied
 * across the former integrations panels, a ring-selected button list in
 * `CreateSpaceDialog`, a solid-fill one in `VersionHistory`, radio cards in
 * the appearance panels, and a pair of primary/secondary buttons in
 * `ProjectSettingsPage`. Only the appearance panels used real radios, so the
 * rest were unreachable by keyboard as a group and announced as a row of
 * unrelated buttons.
 *
 * A compact inline choice delegates its visual and keyboard behaviour to
 * `TabBar` in `radiogroup` mode, so every segmented row in the app has one
 * sliding selection pill. Card choices remain real radios: their explanations
 * are the content of the choice, not a compact segment label.
 */

export type ChoiceOption<T extends string> = {
  /** What follows the label, explaining the option; only the `card` variant renders it. */
  description?: ReactNode
  disabled?: boolean
  /** Leading icon shown beside the label; only the `card` variant renders it. */
  icon?: ReactNode
  label: string
  /** Drawn at the end of the title line — a price tag; only the `card` variant renders it. */
  trailing?: ReactNode
  value: T
}

export type ChoiceVariant = 'card' | 'inline'

type ChoiceGroupProps<T extends string> = {
  className?: string
  /** Appears after an attempted submit; linked from the containing fieldset. */
  error?: string
  /** Names the group for assistive tech; also the visible legend unless hidden. */
  label: string
  /** Hides the legend visually while keeping it announced. */
  labelHidden?: boolean
  onChange: (value: T) => void
  options: ChoiceOption<T>[]
  value: T
  /**
   * `inline` — a row of compact chips, for a short list of one-word options.
   * `card` — stacked cards with descriptions, for a choice that needs
   * explaining.
   */
  variant?: ChoiceVariant
}

const cardClass = (selected: boolean, disabled: boolean): string =>
  [
    // `relative` holds the visually hidden radio inside its card: positioned against the page instead, a card
    // far down a scrolling screen made the whole document that much taller.
    'relative grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 rounded-md border p-3 text-left transition-colors',
    // The radio is visually hidden, so the card carries its focus ring.
    'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2',
    'has-[:focus-visible]:outline-[color:var(--accent)]',
    // An option that cannot be chosen reads as unavailable, and says why in its own description.
    disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
    selected
      ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
      : disabled ? 'border-[color:var(--sep)]' : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
  ].join(' ')

/**
 * The radio's own mark. Selection used to be border and tint alone, which is
 * weak in the grey themes and for a reader who does not see the colour. The
 * level cards draw the same mark.
 */
export const RadioMark = ({ className, selected }: { className?: string; selected: boolean }) => (
  <span
    aria-hidden="true"
    className={[
      className ?? 'mt-0.5',
      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
      selected ? 'border-[color:var(--accent)]' : 'border-[color:var(--border-strong)]',
    ].join(' ')}
  >
    {selected ? <span className="h-2 w-2 rounded-full bg-[color:var(--accent)]" /> : null}
  </span>
)

export const ChoiceGroup = <T extends string>({
  className,
  error,
  label,
  labelHidden = false,
  onChange,
  options,
  value,
  variant = 'inline',
}: ChoiceGroupProps<T>) => {
  const name = useId()

  return (
    <fieldset aria-describedby={error ? `choice-group-${name}-error` : undefined}
      aria-invalid={Boolean(error)} className={['border-0 p-0', className ?? ''].filter(Boolean).join(' ')}>
      <legend className={labelHidden ? 'sr-only' : 'mb-1.5'}>
        {labelHidden ? label : <SectionLabel as="span" size="sm">{label}</SectionLabel>}
      </legend>

      {variant === 'inline' ? (
        <TabBar
          ariaLabel={label}
          items={options.map((option) => ({
            disabled: option.disabled,
            label: option.label,
            value: option.value,
          }))}
          onChange={onChange}
          role="radiogroup"
          touchTarget
          value={value}
        />
      ) : (
        <div className="grid gap-2">
          {options.map((option) => {
            const selected = option.value === value

            return (
              <label className={cardClass(selected, option.disabled === true)} key={option.value}>
                {/*
                  * A real radio, visually hidden. It is what makes the group one
                  * arrow-key stop with one announced value, which every
                  * button-row version of this lost.
                  */}
                <input
                  checked={selected}
                  className="sr-only"
                  disabled={option.disabled}
                  name={name}
                  onChange={() => onChange(option.value)}
                  type="radio"
                  value={option.value}
                />
                <RadioMark selected={selected} />
                <span className="flex min-w-0 items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    {option.icon ? (
                      <span
                        className={[
                          'flex h-3.5 w-3.5 items-center justify-center',
                          selected ? 'text-[color:var(--accent)]' : 'text-[color:var(--tx3)]',
                        ].join(' ')}
                      >
                        {option.icon}
                      </span>
                    ) : null}
                    <span className="block text-sm font-semibold text-[color:var(--tx)]">
                      {option.label}
                    </span>
                  </span>
                  {option.trailing ? <span className="shrink-0">{option.trailing}</span> : null}
                </span>
                {option.description ? (
                  <span className="col-start-2 mt-0.5 block text-xs text-[color:var(--tx3)]">
                    {option.description}
                  </span>
                ) : null}
              </label>
            )
          })}
        </div>
      )}
      {renderFieldError(`choice-group-${name}`, error)}
    </fieldset>
  )
}
