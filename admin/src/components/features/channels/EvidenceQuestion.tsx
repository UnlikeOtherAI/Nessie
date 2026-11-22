import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseAgentId, parseUserId, type InvestigationSelection, type PagedSearchEvidence } from '@nessie/schemas'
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
export const EvidenceQuestion = ({ place, selection, pagedEvidence }: {
  place: InvestigationPlace
  selection: InvestigationSelection
  pagedEvidence?: PagedSearchEvidence
}) => {
  const { t } = useTranslation('channels')
  const send = useSendMessage(place.threadId)
  const [question, setQuestion] = useState('')
  const [sent, setSent] = useState(false)
  const attempt = useRef({ id: '', question: '' })
  const submitting = useRef(false)
  if (sent) return <p role="status" className="text-xs">{t('child.investigate.sent')}</p>
  return <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => {
    event.preventDefault()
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
      onSuccess: () => { setSent(true); place.openReplies?.(place.rootMessageId) },
      onSettled: () => { submitting.current = false },
    })
  }}>
    <label className="flex min-w-0 flex-1 flex-col text-xs">{t('child.investigate.question')}
      <input className="admin-input" disabled={send.isPending} maxLength={1000} value={question}
        placeholder={t('child.investigate.why')} onChange={event => setQuestion(event.target.value)} />
    </label>
    <button className="admin-button admin-button-secondary" disabled={send.isPending} type="submit">
      {t('child.investigate.ask')}
    </button>
    {send.isError && <span className="w-full text-xs text-[color:var(--danger)]" role="alert">{t('child.investigate.failed')}</span>}
  </form>
}
