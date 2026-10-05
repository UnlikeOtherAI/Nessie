import {
  AGENT_CARD_OWN_ANSWER_MAX_CHARS,
  choiceAllowsOwnAnswer,
  choiceOptionLetter,
  type PresentedAgentCardBlock,
} from '@nessie/schemas'
import { useId, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'

export type AgentCardChoiceBlock = Extract<PresentedAgentCardBlock, { type: 'choice' }>

/** A person's answer to one choice: option values, their own words, or both. */
export type AgentCardChoiceAnswer = {
  /** The chosen option values; one at most for a single choice. */
  values: string[]
  ownAnswer: string
}

export const hasChoiceAnswer = (answer: AgentCardChoiceAnswer): boolean =>
  answer.values.length > 0 || answer.ownAnswer.trim().length > 0

/** Six short options with nothing under them read as a row of pills. */
const CHIP_LIMIT = 6
const CHIP_LABEL_LIMIT = 24

const drawsAsChips = (block: AgentCardChoiceBlock): boolean =>
  block.options.length <= CHIP_LIMIT
  && block.options.every((option) => !option.description && option.label.length <= CHIP_LABEL_LIMIT)

/**
 * What a settled card says a choice was answered with: the chosen options'
 * labels, then the person's own words in quotation marks. Empty when the
 * card closed without one.
 */
export const choiceAnswerText = (
  block: AgentCardChoiceBlock,
  answer: AgentCardChoiceAnswer,
): string => {
  const labels = answer.values.map(
    (value) => block.options.find((option) => option.value === value)?.label ?? value,
  )
  const own = answer.ownAnswer.trim()
  return [...labels, ...(own ? [`“${own}”`] : [])].join(', ')
}

/**
 * A question with listed answers.
 *
 * Two behaviours, decided by the card's structure and passed in as `quick`:
 * when the card's only field is one single choice, an option is a button that
 * answers the card; otherwise options are selections the card's own action
 * sends. Options are lettered by position so a person can also answer "B" in
 * the composer.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §1.
 */
export const AgentCardChoice = ({
  answer,
  block,
  disabled,
  onChange,
  onQuickAnswer,
  quick,
}: {
  answer: AgentCardChoiceAnswer
  block: AgentCardChoiceBlock
  disabled: boolean
  onChange: (answer: AgentCardChoiceAnswer) => void
  /** Present only for a quick-answer card. */
  onQuickAnswer?: (answer: AgentCardChoiceAnswer) => void
  quick: boolean
}) => {
  const { t } = useTranslation('channels')
  const hintId = useId()
  const single = block.mode === 'single'
  // A single choice in a form is a radio group: one tab stop, arrows move it.
  const roving = single && !quick
  const selectedIndex = block.options.findIndex((option) => answer.values.includes(option.value))
  const tabStop = selectedIndex === -1 ? 0 : selectedIndex

  const choose = (value: string): void => {
    if (quick) {
      onQuickAnswer?.({ ownAnswer: '', values: [value] })
      return
    }
    if (single) {
      // The options and the person's own words exclude each other.
      onChange({ ownAnswer: '', values: [value] })
      return
    }
    onChange({
      ...answer,
      values: answer.values.includes(value)
        ? answer.values.filter((chosen) => chosen !== value)
        : // Kept in the card's own order, whatever order they were ticked in.
          block.options.map((option) => option.value).filter(
            (candidate) => candidate === value || answer.values.includes(candidate),
          ),
    })
  }

  const onArrow = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight'
      ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = (index + step + block.options.length) % block.options.length
    const option = block.options[next]
    if (!option) return
    choose(option.value)
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')
    buttons?.[next]?.focus()
  }

  const ownAnswer = answer.ownAnswer
  const sendOwnAnswer = (): void => {
    if (ownAnswer.trim()) onQuickAnswer?.({ ownAnswer, values: [] })
  }

  return (
    <fieldset
      className="agent-card-choice"
      data-testid={`agent-card-choice-${block.key}`}
      disabled={disabled}
    >
      <legend className="agent-card-choice-label">{block.label}</legend>
      <p className="agent-card-choice-hint" id={hintId}>
        {t(single ? 'child.agentCard.chooseOne' : 'child.agentCard.chooseAny')}
      </p>
      <div
        aria-describedby={hintId}
        aria-label={block.label}
        className={`agent-card-choice-options${drawsAsChips(block) ? ' agent-card-choice-chips' : ''}`}
        role={roving ? 'radiogroup' : 'group'}
      >
        {block.options.map((option, index) => {
          const selected = answer.values.includes(option.value)
          return (
            <button
              aria-checked={quick ? undefined : selected}
              className="agent-card-choice-option"
              data-selected={selected ? 'true' : undefined}
              data-testid={`agent-card-choice-option-${block.key}-${option.value}`}
              key={option.value}
              onClick={(event) => {
                event.stopPropagation()
                choose(option.value)
              }}
              onKeyDown={roving ? (event) => onArrow(event, index) : undefined}
              role={quick ? undefined : single ? 'radio' : 'checkbox'}
              tabIndex={roving ? (index === tabStop ? 0 : -1) : undefined}
              type="button"
            >
              <span aria-hidden="true" className="agent-card-choice-key">{choiceOptionLetter(index)}</span>
              <span className="agent-card-choice-text">
                <span className="agent-card-choice-option-label">{option.label}</span>
                {option.description ? (
                  <span className="agent-card-choice-option-description">{option.description}</span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
      {choiceAllowsOwnAnswer(block) ? (
        <div className="agent-card-choice-own">
          <input
            aria-label={t('child.agentCard.ownAnswerLabel', { question: block.label })}
            className="agent-card-control"
            data-testid={`agent-card-choice-other-${block.key}`}
            maxLength={AGENT_CARD_OWN_ANSWER_MAX_CHARS}
            onChange={(event) => {
              const text = event.target.value
              // In a single choice, typing takes the answer away from the options.
              onChange({ ownAnswer: text, values: single && text ? [] : answer.values })
            }}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (quick && event.key === 'Enter') {
                event.preventDefault()
                sendOwnAnswer()
              }
            }}
            placeholder={t('child.agentCard.ownAnswerPlaceholder')}
            type="text"
            value={ownAnswer}
          />
          {quick ? (
            <button
              aria-label={t('child.agentCard.sendOwnAnswer')}
              className="agent-card-choice-send"
              data-testid={`agent-card-choice-send-${block.key}`}
              disabled={!ownAnswer.trim()}
              onClick={(event) => {
                event.stopPropagation()
                sendOwnAnswer()
              }}
              type="button"
            >
              <Icon name="arrowUp" size="sm" />
            </button>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  )
}
