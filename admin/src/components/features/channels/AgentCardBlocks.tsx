import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { AgentCardPortrait } from './AgentCardPortrait'
import { AgentCardSummaryBlock } from '../../shared/AgentCardSummaryBlock'
import { useId } from 'react'
import { fieldErrorAria, renderFieldError } from '../../shared/FormFieldError'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import {
  AgentCardChoice,
  choiceAnswerText,
  type AgentCardChoiceAnswer,
  type AgentCardChoiceBlock,
} from './AgentCardChoice'
import { AgentCardDiagramBlock } from './AgentCardDiagram'
import { AgentCardSecret } from './AgentCardSecret'

/**
 * The body of an agent card: one renderer for the whole closed block
 * vocabulary. A ticket, an email overview, an image with a caption and a form
 * are arrangements of these parts, which is what keeps "universal" from
 * meaning "a component per integration".
 */

const CardImage = ({ alt, attachmentId, caption }: {
  alt: string
  attachmentId: string
  caption?: string
}) => {
  const { token } = useAuthSession()
  // Attachment bytes need the session token and a same-origin blob: an
  // `<img src="/api/…">` fails on both counts.
  const objectUrl = useAuthedObjectUrlFromPath(
    `/api/attachments/${attachmentId}/thumbnail`,
    token,
  )
  return (
    <figure className="m-0">
      {objectUrl ? (
        <img
          alt={alt}
          className="max-h-64 w-auto rounded-[var(--radius-md)] border border-[color:var(--line)]"
          src={objectUrl}
        />
      ) : (
        <div
          className={[
            'flex h-24 items-center justify-center rounded-[var(--radius-md)]',
            'border border-[color:var(--line)] bg-[color:var(--panel-soft)]',
            'text-xs text-[color:var(--tx2)]',
          ].join(' ')}
        >
          {alt}
        </div>
      )}
      {caption ? (
        <figcaption className="mt-1 text-xs text-[color:var(--tx2)]">{caption}</figcaption>
      ) : null}
    </figure>
  )
}

/**
 * Agent-authored prose inside a card. A `text` block's body and the card's own
 * covering note are the same thing — the agent talking — so they render
 * through one component rather than two copies of the same markdown call.
 */
export const AgentCardProse = ({ className, markdown }: {
  className: string
  markdown: string
}) => (
  <div className={className}>
    {/* Card prose is agent-authored, not channel chat: it carries no @mention
        entities to resolve, so text nodes pass through unchanged. Remote
        images stay blocked by the default. */}
    <MessageMarkdown renderInlineText={(text) => text}>
      {markdown}
    </MessageMarkdown>
  </div>
)

/** A field's answer; a multiple choice holds its chosen option values. */
export type AgentCardFieldValue = string | number | boolean | string[]

/** One choice's answer, read out of the card's values and own answers. */
export const choiceAnswerOf = (
  block: AgentCardChoiceBlock,
  values: Record<string, AgentCardFieldValue>,
  ownAnswers: Record<string, string>,
): AgentCardChoiceAnswer => {
  const value = values[block.key]
  return {
    ownAnswer: ownAnswers[block.key] ?? '',
    values: Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [],
  }
}

/**
 * A short, preselected option set is clearer as the shared compact choice
 * strip. A blank required value and longer sets retain the native select: the
 * latter keeps its placeholder and is the more legible compact picker.
 */
const canUseChoiceStrip = (
  block: Extract<PresentedAgentCardBlock, { type: 'input' }>,
  value: AgentCardFieldValue | undefined,
): value is string =>
  block.input === 'select'
  && typeof value === 'string'
  && (block.options?.length ?? 0) > 1
  && (block.options?.length ?? 0) <= 4
  && (block.options ?? []).every((option) => option.label.length <= 18)
  && (block.options ?? []).some((option) => option.value === value)

/**
 * A settled card is a record of what was decided, not a form nobody can use.
 * Rendering its inputs as empty disabled controls says "nothing was chosen",
 * which is the opposite of what happened, so the answered values are shown
 * as plain label/value rows instead — and a secret as `provided`, never a value.
 */
const settledValueText = (
  block: Extract<PresentedAgentCardBlock, { type: 'input' | 'secret' }>,
  values: Record<string, AgentCardFieldValue>,
  providedSecretKeys: string[],
  secretWords: { notProvided: string; provided: string },
): string => {
  if (block.type === 'secret') {
    return providedSecretKeys.includes(block.key) ? secretWords.provided : secretWords.notProvided
  }
  const value = values[block.key]
  if (value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (block.input === 'select') {
    return block.options?.find((option) => option.value === String(value))?.label ?? String(value)
  }
  return String(value)
}

/**
 * Every block that shows something rather than asking for something.
 *
 * It is a component of its own because `details` renders the same vocabulary
 * one level down: without this the folded half would have been a second copy of
 * the text/fields/chips/link renderers, which is precisely the per-arrangement
 * duplication the one-renderer rule exists to prevent.
 */
const CardStaticBlock = ({ block, detailsOpen = false }: {
  block: Extract<PresentedAgentCardBlock, { type: 'text' | 'fields' | 'chips' | 'details' | 'image' | 'link' }>
  detailsOpen?: boolean
}) => {
  if (block.type === 'text' || block.type === 'fields' || block.type === 'chips') {
    return <AgentCardSummaryBlock block={block} renderText={(markdown) =>
      <AgentCardProse className="agent-card-text" markdown={markdown} />} />
  }
  if (block.type === 'details') {
    // Native <details>: the surface chooses whether wording is visible on load; it is keyboard- and screen-reader-
    // correct for free, it survives with JavaScript mid-hydration, and the
    // summary is findable by the browser's own in-page search when open.
    // stopPropagation because the whole card is a click target for the thread.
    return (
      <details className="agent-card-details" open={detailsOpen}>
        <summary onClick={(event) => event.stopPropagation()}>{block.summary}</summary>
        <div className="agent-card-details-body">
          {block.blocks.map((nested, nestedIndex) => (
            <CardStaticBlock block={nested} detailsOpen={detailsOpen} key={`${nested.type}-${nestedIndex}`} />
          ))}
        </div>
      </details>
    )
  }
  if (block.type === 'image') {
    return (
      <CardImage
        alt={block.alt}
        attachmentId={block.attachmentId}
        {...(block.caption === undefined ? {} : { caption: block.caption })}
      />
    )
  }
  // A path is a doorway inside this app — the sign-in card's "Open the
  // browser" — and goes through the router, so Back and the phone stack
  // treat it as a screen rather than a new tab on our own origin.
  if (block.href.startsWith('/')) {
    return (
      <Link
        className="agent-card-link"
        onClick={(event) => event.stopPropagation()}
        to={block.href}
      >
        {block.label}
      </Link>
    )
  }
  return (
    <a
      className="agent-card-link"
      href={block.href}
      onClick={(event) => event.stopPropagation()}
      rel="noopener noreferrer"
      target="_blank"
    >
      {block.label}
    </a>
  )
}

export const AgentCardBlocks = ({
  agentName,
  blocks,
  detailsOpen = false,
  disabled,
  fieldErrors = {},
  onChoiceChange,
  onQuickAnswer,
  onValueChange,
  ownAnswers,
  providedSecretKeys,
  quickChoiceKey,
  secrets,
  settled,
  onSecretChange,
  values,
}: {
  /** Who is asking, for the line that says the agent never sees a secret. */
  agentName: string
  blocks: PresentedAgentCardBlock[]
  /** Review surfaces reveal the complete wording before the person can approve it. */
  detailsOpen?: boolean
  disabled: boolean
  fieldErrors?: Record<string, string>
  onChoiceChange: (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer) => void
  /** Answers the card from an option press or a sent own answer. */
  onQuickAnswer: (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer) => void
  onSecretChange: (key: string, value: string) => void
  onValueChange: (key: string, value: AgentCardFieldValue) => void
  /** Key → the person's own words for a choice. */
  ownAnswers: Record<string, string>
  /** The one choice whose options answer the card; null for a form. */
  quickChoiceKey: string | null
  /** Keys of secrets that were supplied, for a settled card. */
  providedSecretKeys: string[]
  secrets: Record<string, string>
  /** The card reached a terminal state: show what was answered, not controls. */
  settled: boolean
  values: Record<string, AgentCardFieldValue>
}) => {
  const { t } = useTranslation('channels')
  const fieldPrefix = useId()
  return (
  <div className="agent-card-blocks">
    {blocks.map((block, index) => {
      if (block.type === 'diagram') {
        return <AgentCardDiagramBlock diagram={block} key={`diagram-${index}`} />
      }
      if (block.type === 'portrait') {
        return <AgentCardPortrait block={block} disabled={disabled} key="portrait" onChange={onValueChange}
          settled={settled} values={values} />
      }
      if (
        block.type === 'text'
        || block.type === 'fields'
        || block.type === 'chips'
        || block.type === 'details'
        || block.type === 'image'
        || block.type === 'link'
      ) {
        return <CardStaticBlock block={block} detailsOpen={detailsOpen} key={`${block.type}-${index}`} />
      }
      if (block.type === 'choice') {
        const answer = choiceAnswerOf(block, values, ownAnswers)
        if (settled) {
          // The question with what was answered under it. A question is too
          // long for the label column the other settled rows use.
          const answered = choiceAnswerText(block, answer)
          return (
            <div className="agent-card-choice-answer" key={block.key}>
              <span>{block.label}</span>
              {answered ? <span>{answered}</span> : null}
            </div>
          )
        }
        const quick = quickChoiceKey === block.key
        return (
          <AgentCardChoice
            answer={answer}
            block={block}
            disabled={disabled}
            key={block.key}
            onChange={(next) => onChoiceChange(block, next)}
            {...(quick ? { onQuickAnswer: (next: AgentCardChoiceAnswer) => onQuickAnswer(block, next) } : {})}
            quick={quick}
          />
        )
      }
      if (settled && (block.type === 'input' || block.type === 'secret')) {
        return (
          <div className="agent-card-value-row" key={block.key}>
            <span>{block.label}</span>
            <span>
              {settledValueText(block, values, providedSecretKeys, {
                notProvided: t('child.agentCard.secretNotProvided'),
                provided: t('child.agentCard.secretProvided'),
              })}
              {block.type === 'secret' && block.delivery === 'page' ? ` · ${block.destinationLabel}` : ''}
            </span>
          </div>
        )
      }
      if (block.type === 'secret') {
        return (
          <AgentCardSecret
            agentName={agentName}
            block={block}
            disabled={disabled}
            error={fieldErrors[block.key]}
            key={block.key}
            onChange={(value) => onSecretChange(block.key, value)}
            value={secrets[block.key] ?? ''}
          />
        )
      }

      const value = values[block.key]
      const fieldId = `${fieldPrefix}-${block.key}`
      const error = fieldErrors[block.key]
      const common = {
        ...fieldErrorAria(fieldId, error),
        'data-agent-card-field': block.key,
        id: fieldId,
        'aria-required': Boolean(block.required),
        disabled,
        onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
      }
      if (canUseChoiceStrip(block, value)) {
        return (
          <div className="agent-card-input-field" key={block.key}>
            <span>
              {block.label}
              {block.required ? ' *' : ''}
            </span>
            <div onClick={(event) => event.stopPropagation()}>
              <TabBar<string>
                ariaLabel={block.label}
                items={(block.options ?? []).map((option) => ({
                  disabled,
                  label: option.label,
                  value: option.value,
                }))}
                onChange={(nextValue) => onValueChange(block.key, nextValue)}
                role="radiogroup"
                size="sm"
                value={value}
              />
            </div>
          </div>
        )
      }
      return (
        <label className={`agent-card-input-field${block.input === 'checkbox' ? ' agent-card-checkbox-field' : ''}`} key={block.key}>
          <span>
            {block.label}
            {block.required ? ' *' : ''}
          </span>
          {block.input === 'textarea' ? (
            <textarea
              {...common}
              className="agent-card-control agent-card-textarea"
              onChange={(event) => onValueChange(block.key, event.target.value)}
              maxLength={block.maxLength ?? 500}
              placeholder={block.placeholder ?? ''}
              rows={3}
              value={String(value ?? '')}
            />
          ) : block.input === 'select' ? (
            <select
              {...common}
              className="agent-card-control admin-select"
              onChange={(event) => onValueChange(block.key, event.target.value)}
              value={String(value ?? '')}
            >
              <option value="">{t('child.agentCard.choose')}</option>
              {(block.options ?? []).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : block.input === 'checkbox' ? (
            <input
              {...common}
              checked={value === true}
              onChange={(event) => onValueChange(block.key, event.target.checked)}
              type="checkbox"
            />
          ) : (
            <input
              {...common}
              className="agent-card-control"
              onChange={(event) =>
                onValueChange(
                  block.key,
                  block.input === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value,
                )
              }
              {...(block.input === 'text' ? { maxLength: block.maxLength ?? 500 } : {})}
              placeholder={block.placeholder ?? ''}
              type={block.input === 'number' ? 'number' : block.input === 'date' ? 'date' : 'text'}
              value={String(value ?? '')}
            />
          )}
          {renderFieldError(fieldId, error)}
        </label>
      )
    })}
  </div>
  )
}
