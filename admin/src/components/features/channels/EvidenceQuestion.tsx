import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { parseAgentId, parseUserId, searchReceiptExpiresAt, type InvestigationSelection, type PagedSearchEvidence } from '@nessie/schemas'
import { useSendMessage } from '../../../facades/messages/hooks'
import { newChannelConversationMessageId } from './channel-conversation-draft'

export interface InvestigationPlace {
  threadId: string
  messageId: string
  rootMessageId: string
  agentId?: string
  principalUserId?: string
  openReplies?: (id: string) => void
}

/** Mount for the selected item only. Opening or changing the selection never sends a message. */
export const EvidenceQuestion = ({ place, selection, searchPage, draft }: {
  place: InvestigationPlace
  selection: InvestigationSelection
  draft?: { value: string; set: (value: string) => void }
  searchPage?: {
    selected: PagedSearchEvidence
    current?: PagedSearchEvidence
    refresh: () => void
    refreshing: boolean
    refreshFailed: boolean
  }
}) => {
  const { t } = useTranslation('channels')
  const send = useSendMessage(place.threadId)
  const [localQuestion, setLocalQuestion] = useState('')
  const question = draft?.value ?? localQuestion
  const setQuestion = draft?.set ?? setLocalQuestion
  const pagedEvidence = searchPage?.current
  const receipt = pagedEvidence?.receipt
  const [expiredReceipt, setExpiredReceipt] = useState<string>()
  useEffect(() => {
    if (!receipt) return
    const delay = Math.max(0, searchReceiptExpiresAt(receipt) - Date.now())
    const timeout = setTimeout(() => setExpiredReceipt(receipt), delay)
    return () => clearTimeout(timeout)
  }, [receipt])
  const expired = !!receipt && (expiredReceipt === receipt || searchReceiptExpiresAt(receipt) <= Date.now())
  const missing = !!searchPage && !pagedEvidence
  const refreshed = !!pagedEvidence && pagedEvidence.receipt !== searchPage?.selected.receipt
  const changed = refreshed && JSON.stringify(pagedEvidence.result) !== JSON.stringify(searchPage?.selected.result)
  const [sent, setSent] = useState(false)
  const attempt = useRef({ id: '', question: '' })
  const submitting = useRef(false)
  if (sent) return <p role="status" className="text-xs">{t('child.investigate.sent')}</p>
  return <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => {
    event.preventDefault()
    if (missing || expired || searchPage?.refreshing) return
    // The tab may have slept past the timer since its last render.
    if (receipt && searchReceiptExpiresAt(receipt) <= Date.now()) { setExpiredReceipt(receipt); return }
    const content = question.trim() || t('child.investigate.why')
    if (submitting.current) return
    submitting.current = true
    if (attempt.current.question !== content)
      attempt.current = { id: newChannelConversationMessageId(), question: content }
    send.mutate({
      content, investigation: selection, rootMessageId: place.rootMessageId, clientMessageId: attempt.current.id,
      ...(pagedEvidence && { pagedEvidence }),
      ...(place.agentId ? { agentMentions: [{
        type: 'agent', agentId: parseAgentId(place.agentId), ...(place.principalUserId ? { principalUserId: parseUserId(place.principalUserId) } : {}),
      }] } : {}),
    }, {
      onSuccess: () => { setSent(true); setQuestion(''); place.openReplies?.(place.rootMessageId) },
      onError: error => {
        if (receipt && error instanceof ApiClientError && error.code === 'SEARCH_EVIDENCE_EXPIRED') setExpiredReceipt(receipt)
      },
      onSettled: () => { submitting.current = false },
    })
  }}>
    <label className="flex min-w-0 flex-1 flex-col text-xs">{t('child.investigate.question')}
      <input className="admin-input" disabled={send.isPending} maxLength={1000} value={question}
        placeholder={t('child.investigate.why')} onChange={event => setQuestion(event.target.value)} />
    </label>
    {missing ? <span role="status">{t('child.investigate.resultGone', { title: searchPage?.selected.result.title })}</span> : expired ? <>
      <span role="status">{t('child.investigate.refreshCost')}</span>
      <button className="admin-button admin-button-secondary" type="button" disabled={searchPage?.refreshing || send.isPending}
        onClick={searchPage?.refresh}>{t('child.investigate.refreshSearch')}</button>
    </> : <>
      {refreshed && <span role="status">{changed ? t('child.investigate.resultChanged') : t('child.investigate.resultConfirmed')}</span>}
      <button className="admin-button admin-button-secondary" disabled={send.isPending || searchPage?.refreshing} type="submit">
        {refreshed ? t('child.investigate.confirmAsk') : t('child.investigate.ask')}
      </button>
    </>}
    {expired && searchPage?.refreshFailed && <span role="alert">{t('child.investigate.refreshFailed')}</span>}
    {send.isError && !expired && !missing && !(send.error instanceof ApiClientError && send.error.code === 'SEARCH_EVIDENCE_EXPIRED')
      && <span className="w-full text-xs text-[color:var(--danger)]" role="alert">{t('child.investigate.failed')}</span>}
  </form>
}
