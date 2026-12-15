import '../channels/agent-cards.css'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionActionBody, ExecutorSessionRequest } from '@nessie/schemas'

import { Pill } from '../../primitives/Pill'
import { ChatCardShell } from '../../shared/ChatCardShell'
import type { TrackedSessionAction } from '../../../facades/executors/session-actions'
import { ExecutorSessionDelivery } from './ExecutorSessionDelivery'
import {
  answerRefusalKey, APPROVAL_KINDS, settledOutcomeKey, type LocalAnswer,
} from '../../../lib/executor-session-requests'

/** What every request card on one session's page knows about where it is. */
export type SessionRequestContext = {
  /** The person reading is the one the session acts as, and may answer. */
  canInteract: boolean
  computer: string
  executorId: string
  online: boolean
  /** The coding agent asking, in its everyday name: "Claude Code", "Codex". */
  program: string
  sessionId: string
  /** What this page has answered, so a settled card can say what was chosen. */
  answered: Readonly<Record<string, LocalAnswer>>
  onAnswered: (requestId: string, answer: LocalAnswer) => void
  /** Nessie refused an answer this page sent: it was never applied. */
  onRefused: (body: ExecutorSessionActionBody) => void
}

/** The house button look the agent cards use, so an answer reads like every other card's. */
export const requestButtonClass = (style: 'primary' | 'secondary'): string => [
  'inline-flex min-h-11 items-center justify-center rounded-md px-3 text-xs font-semibold md:min-h-8',
  'disabled:cursor-not-allowed disabled:opacity-50',
  style === 'primary'
    ? 'bg-[var(--accent)] text-[var(--on-accent)]'
    : 'border border-[color:var(--sep)] bg-[var(--overlay-weak)] text-[color:var(--tx2)]',
].join(' ')

const pillFor = (request: ExecutorSessionRequest, canInteract: boolean, delivery: 'sending' | 'sent' | null) => {
  if (request.status === 'answered') return { key: 'answered', tone: 'success' } as const
  if (request.status !== 'pending') return { key: request.status, tone: 'muted' } as const
  if (!request.answerable) return { key: 'elsewhere', tone: 'muted' } as const
  if (delivery) return { key: delivery, tone: 'info' } as const
  return canInteract ? { key: 'needsYou', tone: 'warning' } as const : { key: 'waiting', tone: 'info' } as const
}

/**
 * One request as a card in the conversation: what is asked and by whom, the
 * card's own body, and a footer that says who may answer — the owner gets the
 * buttons, a shared viewer reads, and a request held by the session's own
 * client says to answer it there. A settled card keeps only its title and
 * what happened.
 */
export const ExecutorSessionRequestFrame = ({ action, actions, children, context, request }: {
  /** The answer's own delivery, once one is on its way. */
  action: TrackedSessionAction
  /** The owner's answer controls; `disabled` while the computer is not answering. */
  actions: (disabled: boolean) => ReactNode
  children?: ReactNode
  context: SessionRequestContext
  request: ExecutorSessionRequest
}) => {
  const { t } = useTranslation('dev')
  const pending = request.status === 'pending'
  const params = {
    computer: context.computer, destination: request.destination ?? '', program: context.program,
    tool: request.tool ?? '',
  }
  const state = action.outcome?.state
  // Once an answer is on its way, or the computer took it, the buttons give
  // way to its delivery; a refusal or an unconfirmable answer brings them back
  // while the request still waits, because the computer answers each request
  // once and refuses a second answer.
  const answering = action.busy || action.unconfirmed || state === 'accepted'
  const pill = pillFor(request, context.canInteract, action.busy ? 'sending' : state === 'accepted' ? 'sent' : null)
  // A shared viewer is told once, under the conversation, that only the owner
  // answers; a card of theirs has nothing to add below its body.
  const quiet = pending && request.answerable && !context.canInteract
  return (
    <ChatCardShell className="dev-request-card" testId={`dev-request-${request.id}`}>
      <header className="agent-card-header" data-session-request-id={request.id}
        data-session-action-blocked={!pending || !request.answerable
          || !context.canInteract || !context.online || answering
          ? 'true' : 'false'}>
        <div className="min-w-0 flex-1">
          <div className="agent-card-title-row">
            <h3 className="agent-card-title" title={request.title}>{request.title}</h3>
            <Pill size="sm" tone={pill.tone}>{t(`request.pill.${pill.key}`)}</Pill>
          </div>
          {pending ? <p className="agent-card-subtitle">{t(`request.asks.${request.kind}`, params)}</p> : null}
        </div>
      </header>
      {pending && children ? <div className="agent-card-body">{children}</div> : null}
      {quiet ? null : <footer className={`agent-card-footer${pending ? '' : ' !mt-1'}`} data-testid="dev-request-footer">
        {!pending ? (
          <span className="text-xs text-[color:var(--tx2)]">
            {t(`request.settled.${settledOutcomeKey(request, context.answered[request.id])}`, params)}
          </span>
        ) : !request.answerable ? (
          <span className="text-xs text-[color:var(--tx2)]">
            {t(APPROVAL_KINDS.has(request.kind) ? 'request.elsewhere.approval' : 'request.elsewhere.answer', params)}
          </span>
        ) : answering ? null : (
          <>
            {actions(!context.online)}
            {context.online ? null : (
              <span className="text-xs text-[color:var(--tx2)]">{t('request.offline', params)}</span>
            )}
          </>
        )}
      </footer>}
      {action.submitted && (pending || action.refused) ? (
        <div className="mt-2.5 grid gap-2">
          <ExecutorSessionDelivery action={action}
            describe={(delivery) => t(`request.delivery.${delivery}`, params)}
            describeRefusal={(code) => t(`request.refusal.${answerRefusalKey(code)}`, params)} />
        </div>
      ) : null}
    </ChatCardShell>
  )
}
