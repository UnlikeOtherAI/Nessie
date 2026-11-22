import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSendMessage } from '../../../facades/messages/hooks'
import { readListedTasks, type TaskRecord } from '../../../facades/tasks/hooks'
import { sha256Hex } from '../../../lib/sha256-hex'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../../lib/team-content-context'

type Action = 'explain' | 'compare' | 'send'
export type TicketMessagePlace = {
  messageId?: string
  rootMessageId?: string
  threadId?: string
  projectedReceipt?: boolean
  readOnly?: boolean
}

/** Reuse the composer's retry contract. Only the explicit send or question creates a message. */
export const TicketReferenceAction = ({ action, tasks, place, refresh }: {
  action: Action; tasks: TaskRecord[]; place: TicketMessagePlace; refresh: () => void
}) => {
  const { t } = useTranslation('channels')
  const client = useApiClient()
  const context = useTeamContentContext()
  const send = useSendMessage(place.threadId)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [receipt, setReceipt] = useState<string>()
  const ids = tasks.map(task => task.id).sort()
  const references = ids.join(', ')
  // A new priority can warrant a fresh explanation. Submitting the same
  // shortlist after an unrelated ticket edit is still the same decision.
  const selection = JSON.stringify([action, action === 'send' ? ids : tasks.map(task => [task.id, task.updatedAt]).sort()])
  const canPost = !place.projectedReceipt && !place.readOnly && !!place.threadId && !!place.messageId && ids.length > 0
  const submit = async () => {
    if (busy.current || !canPost) return
    busy.current = true
    setPending(true)
    setFailed(false)
    try {
      const current = new Set((await readListedTasks(client, ids)).map(task => task.id))
      if (!ids.every(id => current.has(id))) {
        refresh()
        setFailed(true)
        return
      }
      if (!isCurrentTeamContent(context)) return
      const clientMessageId = `ticket:${sha256Hex(JSON.stringify([context.key, place.threadId, place.messageId, selection]))}`
      await send.mutateAsync({ clientMessageId, rootMessageId: place.rootMessageId,
        content: t(`ticketTriage.message.${action}`, { ids: references }) })
      setReceipt(selection)
    } catch {
      setFailed(true)
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  if (!canPost) return null
  return <div className="flex flex-wrap items-center gap-1">
    <button className="admin-button admin-button-secondary" disabled={pending || receipt === selection}
      type="button" onClick={() => void submit()}>
      {receipt === selection ? t('ticketTriage.sent') : t(`ticketTriage.action.${action}`)}
    </button>
    {failed && <span role="alert" className="text-xs">{t('ticketTriage.sendFailed')}</span>}
  </div>
}
