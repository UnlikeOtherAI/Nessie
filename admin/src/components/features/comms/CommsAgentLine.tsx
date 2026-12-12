import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { faRobot } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { CLIENTS_AGENT_REPLY_CAPS, type CommsAutomationState, type CommsConversationDetail } from '@nessie/schemas'
import { useResolveApproval } from '../../../facades/approvals/hooks'
import { useCommsDraftApproval, useCommsMutation } from '../../../facades/comms/hooks'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { MailApprovalForm } from '../channels/MailApprovalForm'
import { presentedCommsAgentMode } from './agent-mode-policy'

const CommsMailDraftReview = ({ conversationId, onClose }: { conversationId: string; onClose: () => void }) => {
  const { t: tChannels } = useTranslation('channels')
  const client = useQueryClient()
  const draft = useCommsDraftApproval(conversationId)
  const resolve = useResolveApproval()
  const decide = (resolution: 'approved' | 'rejected') => {
    if (!draft.data) { if (resolution === 'rejected') onClose(); return }
    resolve.mutate({ id: draft.data.approvalId, resolution }, { onSuccess: () => {
      void client.invalidateQueries({ queryKey: customerCommsKeys.all })
      onClose()
    } })
  }
  return (
    <Dialog open onClose={onClose} title={tChannels('child.emailToSend')} size="lg">
      <MailApprovalForm draft={draft.data} loading={draft.isLoading} failed={draft.isError} showHeading={false}
        pending={resolve.isPending} error={resolve.isError ? formErrorMessage(resolve.error, tChannels('child.approvalGate.resolveError')) : null}
        onSend={() => decide('approved')} onCancel={() => decide('rejected')} />
    </Dialog>
  )
}

type Conversation = CommsConversationDetail['conversation']

/** The states in which a person may take the conversation from its agent. */
const TAKE_OVER_STATES: ReadonlySet<CommsAutomationState> = new Set([
  'on', 'working', 'awaiting_approval', 'paused_by_agent', 'paused_limit', 'paused_authority',
])
const RESUME_STATES: ReadonlySet<CommsAutomationState> = new Set([
  'paused_by_person', 'paused_by_agent', 'paused_limit', 'paused_authority',
])

/** True when the line shows Take over, which is the reader's Claim under this line's name. */
export const agentLineOffersTakeOver = (conversation: Conversation): boolean =>
  TAKE_OVER_STATES.has(conversation.automation.state)
  && conversation.permissions.canClaim && !conversation.assignedUserId

export const takeOverRefusalKey = (cause: unknown): string =>
  cause instanceof ApiClientError && cause.code === 'ASSIGNEE_LANGUAGE_REQUIRED'
    ? 'agentLine.languageRequired'
    : 'reader.actionError'

const activityPath = (endpointId: string, activity: NonNullable<Conversation['automation']['activity']>): string =>
  `/comms/accounts/${encodeURIComponent(endpointId)}/activity?thread=${encodeURIComponent(activity.threadId)}`

const buttonClass = 'admin-button admin-button-secondary admin-button-compact'

/**
 * One line under the reader's header saying what the channel's agent is doing
 * with this conversation, and the one or two things a person can do about it.
 * Absent while no agent answers; never between the last message and the
 * composer, where it would read as part of the conversation.
 */
export const CommsAgentLine = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('comms')
  const mutation = useCommsMutation(conversation.id)
  const [error, setError] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const { activity, agent, canResume, detail, mode, state } = conversation.automation
  if (state === 'off') return null

  const email = conversation.provider === 'email'
  const presentedMode = mode === null ? null : presentedCommsAgentMode(conversation.provider, mode)
  const name = agent?.name ?? t('agents.anAgent')
  const sentence = (() => {
    switch (state) {
      case 'on': return email
        ? presentedMode === 'on_request' ? t('agentLine.emailOnRequest', { agent: name })
          : t('agentLine.emailOnDraft', { agent: name })
        : presentedMode === 'draft' ? t('agentLine.onDraft', { agent: name }) : t('agentLine.on', { agent: name })
      case 'working': return email
        ? t('agentLine.emailWorking', { agent: name }) : t('agentLine.working', { agent: name })
      case 'awaiting_approval': return email
        ? t('agentLine.emailAwaitingApproval', { agent: name }) : t('agentLine.awaitingApproval', { agent: name })
      case 'paused_by_person': return email ? t('agentLine.emailPausedByPerson') : t('agentLine.pausedByPerson')
      case 'paused_by_agent': return detail
        ? t('agentLine.pausedByAgent', { agent: name, detail })
        : t('agentLine.pausedByAgentNoDetail', { agent: name })
      case 'paused_limit': return email ? t('agentLine.emailPausedLimit') : t('agentLine.pausedLimit')
      default: return email ? t('agentLine.emailPausedAuthority') : t('agentLine.pausedAuthority')
    }
  })()
  const sentenceTitle = state === 'paused_limit'
    ? email ? t('agentLine.emailLimitDetail') : t('agentLine.limitDetail', {
      perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
      perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
    })
    : sentence
  const takeOver = agentLineOffersTakeOver(conversation)
  const resume = RESUME_STATES.has(state) && canResume
  const review = state === 'awaiting_approval' && activity
  const emailReview = state === 'awaiting_approval' && conversation.provider === 'email'

  const run = async (action: () => Promise<unknown>, refusal: (cause: unknown) => string) => {
    setError('')
    try { await action() } catch (cause) { setError(refusal(cause)) }
  }
  const resumeRefusal = (cause: unknown) => {
    if (cause instanceof ApiClientError && cause.code === 'NO_RESPONDER') {
      return email ? t('agentLine.emailNoResponder') : t('agentLine.noResponder')
    }
    if (cause instanceof ApiClientError && cause.status === 409) return t('agentLine.changed')
    return t('reader.actionError')
  }

  return (
    <div className="mt-2 text-xs" data-automation-state={state} data-testid="agent-line">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={`flex min-w-0 flex-[1_1_12rem] items-center gap-1.5 ${state === 'paused_by_agent' || state === 'paused_authority'
            ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx2)]'}`}
        >
          <FontAwesomeIcon aria-hidden className="shrink-0 text-[10px]" icon={faRobot} />
          <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]" title={sentenceTitle}>{sentence}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {takeOver ? (
            <button
              className={buttonClass}
              disabled={mutation.claim.isPending}
              onClick={() => void run(() => mutation.claim.mutateAsync(conversation.revision),
                (cause) => t(takeOverRefusalKey(cause)))}
              type="button"
            >
              {t('agentLine.takeOver')}
            </button>
          ) : null}
          {resume ? (
            <button
              className={buttonClass}
              disabled={mutation.resume.isPending}
              onClick={() => void run(() => mutation.resume.mutateAsync(conversation.revision), resumeRefusal)}
              type="button"
            >
              {email ? t('agentLine.emailResume') : t('agentLine.resume')}
            </button>
          ) : null}
          {emailReview ? <button className={buttonClass} onClick={() => setReviewOpen(true)} type="button">
            {t('agentLine.review')}</button>
            : review ? <Link className={buttonClass} to={activityPath(conversation.endpointId, review)}>{t('agentLine.review')}</Link> : null}
          {email || state === 'paused_authority' ? (
            <Link className="text-[color:var(--lnk)] hover:underline" to={`/comms/accounts/${encodeURIComponent(conversation.endpointId)}`}>
              {t('agentLine.openChannel')}
            </Link>
          ) : null}
          {activity && !review ? (
            <Link className="text-[color:var(--lnk)] hover:underline" to={activityPath(conversation.endpointId, activity)}>
              {t('agentLine.activity')}
            </Link>
          ) : null}
        </span>
      </div>
      {error ? <p className="mt-1 text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      {emailReview && reviewOpen ? <CommsMailDraftReview key={conversation.id}
        conversationId={conversation.id} onClose={() => setReviewOpen(false)} /> : null}
    </div>
  )
}
