import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { QueryState } from '../../shared/QueryState'
import {
  useCommsAssignees,
  useCommsConversation,
  useCommsMutation,
} from '../../../facades/comms/hooks'
import { CommsConversationComposer } from './CommsConversationComposer'
import { CommsTimeline } from './CommsTimeline'
import { CustomerIdentityTile } from './CustomerIdentityTile'

/** The open conversation: its owner and state controls, timeline and composer. */
export const CommsReader = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const location = useLocation()
  const detail = useCommsConversation(id)
  const mutation = useCommsMutation(id)
  const assignees = useCommsAssignees(id, Boolean(detail.data?.conversation.permissions.canAssign))
  const conversation = detail.data?.conversation
  const [actionError, setActionError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setActionError('')
    try { await action() } catch { setActionError(t('reader.actionError')) }
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <QueryState
        errorLabel={t('reader.error')}
        loadingLabel={t('reader.loading')}
        query={detail}
      >
        {() => conversation ? (
          <>
            <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <CustomerIdentityTile
                    name={conversation.customerLabel || t('queue.unknownCustomer')}
                    seed={conversation.customerLabel}
                    size={36}
                  />
                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-semibold text-[color:var(--tx)]">
                      {conversation.customerLabel || t('queue.unknownCustomer')}
                    </h1>
                    <div className="truncate text-xs text-[color:var(--tx3)]">{conversation.topic}</div>
                  </div>
                </div>
                <span className="ml-auto text-xs text-[color:var(--tx3)]">{t(`states.${conversation.state}`)}</span>
                <Link
                  className="admin-button admin-button-secondary admin-button-compact"
                  to={`/comms/conversations/${encodeURIComponent(id)}/client${location.search}`}
                >
                  {t('reader.customerDetails')}
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {conversation.permissions.canClaim && !conversation.assignedUserId ? (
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
            </div>
            <CommsTimeline
              conversation={conversation}
              latestMessages={detail.data?.messages ?? []}
              nextMessagesCursor={detail.data?.nextMessagesCursor}
            />
            <CommsConversationComposer conversation={conversation} messages={detail.data?.messages ?? []} />
          </>
        ) : null}
      </QueryState>
    </section>
  )
}
