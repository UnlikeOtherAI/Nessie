import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { Fragment, useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Pill } from '../../primitives/Pill'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { AgentCardChoice, hasChoiceAnswer, type AgentCardChoiceBlock, type AgentCardChoiceAnswer } from './AgentCardChoice'
import { AgentCardDiagramBlock } from './AgentCardDiagram'
import { AgentCardInput } from './AgentCardInput'
import { AgentCardPortrait } from './AgentCardPortrait'
import { AgentCardSecret } from './AgentCardSecret'
import { cardActionEvent, readCardAction, readChoiceChange } from './agent-card-events'
import { createAgentCardSurface, fieldKey, pickerChoice, type CardFrame, type AgentCardFieldValue } from './agent-card-surface'
import './agent-cards.css'

export { choiceAnswerOf, type AgentCardFieldValue } from './agent-card-surface'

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

type Host = {
  cardId: string
  frame: CardFrame
  bodyRef: RefObject<HTMLDivElement | null>
  brand: ReactNode
  signIn: ReactNode
  error: ReactNode
  review: ReactNode
  onPress: (key: string) => void
  onOpenComputer: () => void
  onOpenHistory?: () => void
}

export function AgentCardBlocks(props: {
  agentName: string
  blocks: PresentedAgentCardBlock[]
  visibleBlocks?: ReadonlySet<PresentedAgentCardBlock>
  detailsOpen?: boolean
  disabled: boolean
  fieldErrors?: Record<string, string>
  onChoiceChange: (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer) => void
  onQuickAnswer: (block: AgentCardChoiceBlock, answer: AgentCardChoiceAnswer) => void
  onSecretChange: (key: string, value: string) => void
  onValueChange: (key: string, value: AgentCardFieldValue) => void
  ownAnswers: Record<string, string>
  quickChoiceKey: string | null
  providedSecretKeys: string[]
  secrets: Record<string, string>
  settled: boolean
  values: Record<string, AgentCardFieldValue>
  host?: Host
}) {
  const { t } = useTranslation('channels')
  const instance = useId()
  const { blocks, disabled, settled, values, ownAnswers, providedSecretKeys, quickChoiceKey, host } = props
  const graph = createAgentCardSurface(host ? 'agent-card/' + host.cardId : 'card-preview/' + instance,
    { blocks, visibleBlocks: props.visibleBlocks, disabled, settled, values, ownAnswers,
      providedSecretKeys, quickChoiceKey },
    { provided: t('child.agentCard.secretProvided'), notProvided: t('child.agentCard.secretNotProvided') }, host?.frame)

  function render(id: string): ReactNode {
    const node = graph.nodes.get(id)
    if (!node) return null
    const appearance = node['@metadata']?.extensions.nessie_appearance
    switch (node.component) {
      case 'Card': return <ChatCardShell className="agent-card-message" testId="agent-card">{render(node.child)}</ChatCardShell>
      case 'Column':
      case 'Row':
      case 'List': {
        const children = node.children.map(child => <Fragment key={child}>{render(child)}</Fragment>)
        if (id === 'content') return children
        if (id === 'body') return <div className={appearance?.className} ref={host?.bodyRef}>{children}</div>
        const Tag = appearance?.tag ?? 'div'
        return <Tag className={appearance?.className}>{children}</Tag>
      }
      case 'Text': {
        if (appearance?.tone) return <Pill size="sm" tone={appearance.tone}>{node.text}</Pill>
        const Tag = appearance?.tag ?? 'span'
        return <Tag className={appearance?.className} role={appearance?.role}>{node.text}</Tag>
      }
      case 'Markdown': return <AgentCardProse className={appearance?.className ?? ''} markdown={node.markdown} />
      case 'ServiceMark': return host?.brand
      case 'BrowserSignIn': return host?.signIn
      case 'SubmissionError': return host?.error
      case 'ComputerReview': return host?.review
      case 'Disclosure': return <details className="agent-card-details" open={props.detailsOpen ?? false}>
        <summary onClick={event => event.stopPropagation()}>{node.summary}</summary>{render(node.child)}
      </details>
      case 'TeamDiagram': return <AgentCardDiagramBlock diagram={node.diagram} />
      case 'AttachmentImage': return <CardImage alt={node.alt} attachmentId={node.attachmentId} caption={node.caption} />
      case 'SecureCapture': return <AgentCardSecret agentName={props.agentName} block={node.field}
        disabled={disabled} error={props.fieldErrors?.[node.field.key]} value={props.secrets[node.field.key] ?? ''}
        onChange={value => { if (!disabled) props.onSecretChange(node.field.key, value) }} />
      case 'Portrait': return <AgentCardPortrait block={node.portrait} disabled={disabled} settled={settled}
        values={values} onChange={(key, value) => { if (!disabled && !settled) props.onValueChange(key, value) }} />
      case 'Button': {
        if (node.action.event.name === 'openLink') {
          const href = node.action.event.context.key
          return href.startsWith('/')
            ? <Link className="agent-card-link" onClick={event => event.stopPropagation()} to={href}>{render(node.child)}</Link>
            : <a className="agent-card-link" href={href} target="_blank" rel="noopener noreferrer"
                onClick={event => event.stopPropagation()}>{render(node.child)}</a>
        }
        return <button aria-label={appearance?.ariaLabel} className={appearance?.className}
          data-testid={appearance?.testId} disabled={appearance?.disabled}
          type="button" onClick={event => {
            event.stopPropagation()
            const command = readCardAction(graph, cardActionEvent(graph, node))
            if (command?.name === 'respond') host?.onPress(command.context.key)
            if (command?.name === 'openComputer') host?.onOpenComputer()
            if (command?.name === 'openHistory') host?.onOpenHistory?.()
          }}>{render(node.child)}</button>
      }
      case 'ChoicePicker':
      case 'TextField':
      case 'DateTimeInput':
      case 'CheckBox': {
        const field = node.component === 'ChoicePicker' ? pickerChoice(node) : undefined
        if (field && node.component === 'ChoicePicker') {
          const model = graph.surface.createSurface.dataModel
          const selected = model.fields[field.key]
          const change = (next: AgentCardChoiceAnswer, submit: boolean) => {
            const answer = readChoiceChange(graph, node, next)
            if (!answer) return
            if (!submit) props.onChoiceChange(field, answer)
            else if (hasChoiceAnswer(answer) && readCardAction(graph, cardActionEvent(graph, node))?.name === 'quickAnswer') {
              props.onQuickAnswer(field, answer)
            }
          }
          return <AgentCardChoice block={field} labelInTitle={appearance?.choice?.labelInTitle}
            answer={{ values: Array.isArray(selected) ? selected : [],
            ownAnswer: model.ownAnswers[field.key] ?? '' }} quick={!!appearance?.choice?.quickAnswer} disabled={disabled}
            onChange={next => change(next, false)} onQuickAnswer={next => change(next, true)} />
        }
        return <AgentCardInput graph={graph} node={node} error={props.fieldErrors?.[fieldKey(node)]}
          onChange={props.onValueChange} />
      }
    }
  }
  return <>{render('root')}</>
}
