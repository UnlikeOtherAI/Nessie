import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsConversationDetail } from '@nessie/schemas'
import { useCommsAssignees, useCommsEndpoints, useCommsMutation } from '../../../facades/comms/hooks'
import { CommsAgentLine, agentLineOffersTakeOver } from './CommsAgentLine'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { ProviderMark } from './ProviderMark'
import { customerName, providerName } from './provider-names'

type Conversation = CommsConversationDetail['conversation']

/**
 * The top of an open conversation: who the customer is, where they wrote from,
 * what state it is in, and the actions that decide who answers.
 */
export const CommsReaderHeader = ({ conversation }: { conversation: Conversation }) => {
  const { t } = useTranslation('comms')
  const location = useLocation()
  const mutation = useCommsMutation(conversation.id)
  const assignees = useCommsAssignees(conversation.id, conversation.permissions.canAssign)
  const endpoints = useCommsEndpoints()
  const [actionError, setActionError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setActionError('')
    try { await action() } catch { setActionError(t('reader.actionError')) }
  }
  const name = customerName(t, conversation.provider, conversation.customerLabel)
  const channel = endpoints.data?.endpoints.find((endpoint) => endpoint.id === conversation.endpointId)?.label
    ?? t('queue.accountUnavailable')
  const via = t('reader.via', { provider: providerName(t, conversation.provider), channel })
  const topic = conversation.topic.trim() && conversation.topic.trim() !== name ? conversation.topic.trim() : null
  // The agent line's Take over is this claim; offering it twice would be two
  // doors to one room.
  const claimOnLine = agentLineOffersTakeOver(conversation)

  return (
    <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
          <CustomerIdentityTile name={name} size={36} />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[color:var(--tx)]">{name}</h1>
            <div className="flex min-w-0 items-center gap-1 text-xs text-[color:var(--tx3)]">
              <ProviderMark decorative provider={conversation.provider} size={12} />
              <span className="truncate" data-testid="reader-via" title={topic ? `${via} · ${topic}` : via}>
                {via}{topic ? ` · ${topic}` : ''}
              </span>
            </div>
          </div>
        </div>
        <span className="ml-auto shrink-0 text-xs text-[color:var(--tx3)]">{t(`states.${conversation.state}`)}</span>
        <Link
          className="admin-button admin-button-secondary admin-button-compact"
          to={`/comms/conversations/${encodeURIComponent(conversation.id)}/client${location.search}`}
        >
          {t('reader.customerDetails')}
        </Link>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
        {conversation.permissions.canClaim && !conversation.assignedUserId && !claimOnLine ? (
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => void run(() => mutation.claim.mutateAsync(conversation.revision))} type="button">
            {t('reader.claim')}
          </button>
        ) : null}
        {conversation.permissions.canAssign ? (
          <select
            aria-label={t('reader.assignee')}
            className="admin-input max-w-[170px]"
            disabled={mutation.update.isPending || assignees.isLoading}
            onChange={(event) => void run(() => mutation.update.mutateAsync({
              assignedUserId: event.target.value || null,
              expectedRevision: conversation.revision,
            }))}
            value={conversation.assignedUserId ?? ''}
          >
            <option value="">{t('reader.unassigned')}</option>
            {(assignees.data?.assignees ?? []).map((person) => (
              <option key={person.id} value={person.id}>{person.displayName}</option>
            ))}
          </select>
        ) : null}
        {conversation.permissions.canUpdateState && !conversation.oldestNeedsReplyAt && (
          conversation.state === 'needs_reply' || conversation.state === 'waiting_on_customer'
        ) ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={mutation.update.isPending}
            onClick={() => void run(() => mutation.update.mutateAsync({
              expectedRevision: conversation.revision,
              state: 'resolved',
            }))}
            type="button"
          >
            {t('reader.resolve')}
          </button>
        ) : null}
      </div>
      {actionError ? <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">{actionError}</p> : null}
      <CommsAgentLine conversation={conversation} />
    </div>
  )
}
