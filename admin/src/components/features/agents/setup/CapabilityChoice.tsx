import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentModelOption } from '../../../../lib/api-client'
import { Pill } from '../../../primitives/Pill'
import { CostMeter } from '../../model-tiers/CostMeter'
import { tierDescription, tierName } from '../../model-tiers/tier-copy'
import { modelOptionLabel } from '../designer/model-options'
import { STREAMING_HIGHLIGHT_CLASS } from '../designer/streaming-highlight'
import {
  estimateShape,
  hasAnyEstimate,
  selectedCapability,
  type CapabilityOption,
} from './capability-options'

type CapabilityChoiceProps = {
  choices: readonly CapabilityOption[]
  disabled?: boolean
  /** The Design Assistant is choosing a level right now. */
  highlighted?: boolean
  /** Names the group; the section's own heading is the visible one. */
  label: string
  /** Offered on the Custom card: where a model that is not a level is changed. */
  onOpenAdvanced?: () => void
  onSelect: (option: AgentModelOption) => void
  /** The amount of credits every estimate is stated for; null when none is. */
  referenceCredits: number | null
  /** The form's selection, which may be none of the levels. */
  selected: AgentModelOption | null
  /** The level the Design Assistant picked, marked even after another is chosen. */
  suggested?: Pick<AgentModelOption, 'model' | 'provider'> | null
}

const cardClass = (selected: boolean, disabled: boolean): string =>
  [
    'grid content-start gap-1.5 rounded-xl border p-3.5 text-left transition-colors',
    selected
      ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
      : 'border-[color:var(--sep)]',
    disabled ? 'cursor-default' : 'cursor-pointer',
    !selected && !disabled ? 'hover:bg-[color:var(--overlay-weak)]' : '',
    // The radio is visually hidden, so the card carries its focus ring.
    'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2',
    'has-[:focus-visible]:outline-[color:var(--accent)]',
  ].filter(Boolean).join(' ')

/** The radio's own mark: the selection has to read without relying on colour alone. */
const RadioMark = ({ selected }: { selected: boolean }) => (
  <span
    aria-hidden="true"
    className={[
      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
      selected ? 'border-[color:var(--accent)]' : 'border-[color:var(--border-strong)]',
    ].join(' ')}
  >
    {selected ? <span className="h-2 w-2 rounded-full bg-[color:var(--accent)]" /> : null}
  </span>
)

/**
 * "How capable should it be?" — the levels in force as cards, cheapest first.
 *
 * Each card says what the level is for, what a stated amount of credits buys
 * on it when the installation's operator has said, and — in small type, the
 * one thing a simple choice must never hide — the model it runs on. A
 * selection that is not a level (a person's own plan, a model picked in
 * Advanced) is shown as Custom rather than as nothing chosen.
 */
export const CapabilityChoice = ({
  choices,
  disabled = false,
  highlighted = false,
  label,
  onOpenAdvanced,
  onSelect,
  referenceCredits,
  selected,
  suggested = null,
}: CapabilityChoiceProps) => {
  const { i18n, t } = useTranslation('agentSetup')
  const { t: tiersT } = useTranslation('modelTiers')
  const name = useId()
  const current = selectedCapability(choices, selected)
  const custom = selected !== null && current === null
  const number = new Intl.NumberFormat(i18n.language)

  const estimateLine = (choice: CapabilityOption): string | null => {
    const shape = estimateShape(choice.tier.estimate)
    if (!shape || referenceCredits === null) return null
    const { replies, tasks } = choice.tier.estimate ?? { replies: null, tasks: null }
    return t(`capability.estimate.${shape}`, {
      credits: number.format(referenceCredits),
      replies: replies === null ? '' : t('capability.estimate.replyCount', { count: replies, formatted: number.format(replies) }),
      tasks: tasks === null ? '' : t('capability.estimate.taskCount', { count: tasks, formatted: number.format(tasks) }),
    })
  }

  return (
    <fieldset
      className={['grid gap-2 rounded-xl border-0 p-0', highlighted ? STREAMING_HIGHLIGHT_CLASS : ''].join(' ')}
      data-testid="agent-capability"
      disabled={disabled}
      // The Design Assistant's `set_model` reveal finds the model control by this id.
      id="agent-model"
    >
      <legend className="sr-only">{label}</legend>
      <div className="grid gap-2 md:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
        {choices.map((choice) => {
          const isSelected = current === choice
          const isSuggested = suggested !== null
            && suggested.provider === choice.option.provider && suggested.model === choice.option.model
          const estimate = estimateLine(choice)
          return (
            <label
              className={cardClass(isSelected, disabled)}
              data-testid={`agent-capability-level-${choice.tier.level}`}
              key={choice.tier.level}
            >
              <input
                checked={isSelected}
                className="sr-only"
                name={name}
                onChange={() => onSelect(choice.option)}
                type="radio"
                value={String(choice.tier.level)}
              />
              <span className="flex min-w-0 items-center gap-2">
                <RadioMark selected={isSelected} />
                <CostMeter level={choice.tier.level} />
                <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--tx)]">
                  {tierName(choice.tier, tiersT)}
                </span>
                {isSuggested ? (
                  <Pill className="ml-auto shrink-0" size="sm" tone="accent">{t('capability.suggested')}</Pill>
                ) : null}
              </span>
              <span className="text-xs leading-5 text-[color:var(--tx2)]">
                {tierDescription(choice.tier.level, tiersT)}
              </span>
              {estimate ? (
                <span className="text-xs font-medium leading-5 text-[color:var(--tx)]" data-testid="agent-capability-estimate">
                  {estimate}
                </span>
              ) : null}
              <span className="text-[10px] leading-4 text-[color:var(--tx3)]">
                {tiersT('runsOn', { model: choice.option.displayName, provider: choice.option.providerDisplayName })}
              </span>
            </label>
          )
        })}
        {custom && selected ? (
          <div className={cardClass(true, true)} data-testid="agent-capability-custom">
            <span className="flex min-w-0 items-center gap-2">
              <RadioMark selected />
              <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--tx)]">
                {t('capability.custom')}
              </span>
            </span>
            <span className="break-words text-xs leading-5 text-[color:var(--tx2)]">{modelOptionLabel(selected)}</span>
            <span className="text-xs leading-5 text-[color:var(--tx3)]">
              {t('capability.customHelp')}
              {onOpenAdvanced ? (
                <>
                  {' '}
                  <button
                    className="text-[color:var(--lnk)] hover:underline"
                    onClick={onOpenAdvanced}
                    type="button"
                  >
                    {t('capability.openAdvanced')}
                  </button>
                </>
              ) : null}
            </span>
          </div>
        ) : null}
      </div>
      {hasAnyEstimate(choices) && referenceCredits !== null ? (
        <p className="text-xs leading-5 text-[color:var(--tx3)]">{t('capability.estimateNote')}</p>
      ) : null}
    </fieldset>
  )
}
