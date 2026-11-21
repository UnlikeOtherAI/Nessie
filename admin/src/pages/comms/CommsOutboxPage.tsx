import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'

import { CommsEndpointSignature } from '../../components/features/comms/CommsEndpointSignature'
import { OutboxScreen } from '../../components/features/comms/outbox/OutboxScreen'
import { emailMediaProblems } from '../../components/shared/email-composer/use-email-media-check'
import { useEmailComposerMedia } from '../../components/features/comms/useEmailComposerMedia'
import {
  nextOutboxItem, outboxCriteria, outboxDeliveryName, outboxItemPath, outboxPath, outboxSelectedSender,
  type OutboxItem, type OutboxRequest,
} from '../../components/features/comms/outbox/outbox-model'
import { useOutboxDrafts } from '../../components/features/comms/outbox/useOutboxDrafts'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import {
  useOutboxItem, useOutboxItems, useOutboxSummary, useRestoreOutboxItem, useScheduleOutboxItem,
  useSendBackOutboxItem, useSendOutboxItem, useSkipOutboxItem, useUnscheduleOutboxItem,
} from '../../facades/comms/outbox'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/** What a refused answer means for the person, in the Outbox's own words. */
const problemKey = (error: unknown): string => {
  if (!(error instanceof ApiClientError)) return 'problem.generic'
  const details = (error.details ?? {}) as { failure?: unknown; reason?: unknown }
  switch (error.code) {
    case 'OUTBOX_SEND_FAILED': return typeof details.failure === 'string' ? `failure.${details.failure}` : 'problem.generic'
    case 'OUTBOX_REVISION_CONFLICT': return 'problem.conflict'
    case 'OUTBOX_SENDER_UNAVAILABLE': return 'problem.sender'
    case 'OUTBOX_RECIPIENTS_INVALID': return 'message.invalidAddresses'
    case 'OUTBOX_NOT_AUTHORIZED': return 'problem.notAuthorized'
    case 'OUTBOX_SCHEDULE_IN_PAST': return 'schedule.past'
    case 'OUTBOX_SCHEDULE_TOO_FAR': return 'schedule.tooFar'
    case 'OUTBOX_SUBJECT_REQUIRED': return 'problem.subject'
    case 'OUTBOX_BODY_REQUIRED': return 'problem.body'
    case 'OUTBOX_BODY_TOO_LONG': return 'problem.tooLong'
    case 'OUTBOX_NOT_ANSWERABLE': return details.reason === 'conversation' ? 'problem.conversation' : 'problem.answered'
    default: return 'problem.generic'
  }
}

/** The requests the screen names: those in the list, and those with messages waiting. */
const requestsOf = (items: readonly OutboxItem[], waiting: readonly OutboxRequest[]): OutboxRequest[] => {
  const byId = new Map(waiting.map((request) => [request.id, request]))
  for (const item of items) {
    if (!byId.has(item.requestId)) {
      byId.set(item.requestId, { agentName: item.agent.name, id: item.requestId, title: item.requestTitle })
    }
  }
  return [...byId.values()]
}

/**
 * Clients › Outbox: one list beside the open message. Answering a message
 * opens the next in the same list and says what happened to the last one; a
 * refused answer stays on the message and says why.
 */
export const CommsOutboxPage = () => {
  const { t } = useTranslation('commsOutbox')
  const media = useEmailComposerMedia()
  const navigate = useOpenRoute()
  const { itemId } = useParams()
  const { search } = useLocation()
  const criteria = outboxCriteria(search)
  const list = useOutboxItems({ view: criteria.view, ...(criteria.request ? { request: criteria.request } : {}) })
  const summary = useOutboxSummary()
  const listed = list.data?.items ?? []
  const opened = useOutboxItem(itemId && !listed.some((item) => item.id === itemId) ? itemId : undefined)
  const send = useSendOutboxItem()
  const schedule = useScheduleOutboxItem()
  const unschedule = useUnscheduleOutboxItem()
  const skip = useSkipOutboxItem()
  const restore = useRestoreOutboxItem()
  const sendBack = useSendBackOutboxItem()
  const [justSent, setJustSent] = useState<{ forId: string; name: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; error: unknown } | null>(null)
  /** A refused save or answer stays on its message, saying why. */
  const refuse = (id: string, error: unknown) => {
    const key = problemKey(error)
    // Somebody else changed it: the draft gives way to their version, never merged over it.
    if (key === 'problem.conflict') drafts.forget(id)
    setProblem({ id, error })
  }
  const drafts = useOutboxDrafts(refuse)
  const items = [...listed, ...(opened.data && !listed.some((item) => item.id === opened.data.id)
    ? [opened.data] : [])].map(drafts.withDraft)
  const endpoints = useCommsEndpoints(items.some((item) => item.id === itemId && item.channel === 'email'))
  const senders = endpoints.data?.endpoints.filter((endpoint) => endpoint.provider === 'email' && endpoint.canReply)

  const advance = (id: string): OutboxItem | null => {
    const next = nextOutboxItem(items, criteria, id)
    void navigate(next ? outboxItemPath(next.id, criteria) : outboxPath(criteria))
    return next
  }
  /** One answer at a time per message; a refusal stays on it, saying why. */
  const answer = async (item: OutboxItem, run: (words: Awaited<ReturnType<typeof drafts.flush>>) => Promise<unknown>,
    after: () => void): Promise<boolean> => {
    setBusy(item.id)
    setProblem(null)
    try {
      await run(await drafts.flush(item))
      drafts.forget(item.id)
      after()
      return true
    } catch (error) {
      refuse(item.id, error)
      return false
    } finally {
      setBusy(null)
    }
  }
  return (
    <OutboxScreen
      actionsFor={(item) => ({
        onChange: (message) => drafts.change(item, message),
        onRestore: () => void answer(item, ({ revision }) => restore.mutateAsync({ expectedRevision: revision,
          id: item.id }), () => setJustSent(null)),
        onSchedule: (sendAt) => answer(item, ({ message, revision }) => schedule.mutateAsync({
          expectedRevision: revision, id: item.id, message, sendAt }), () => {
          setJustSent(null)
          advance(item.id)
        }),
        onSend: () => void answer(item, ({ message, revision }) => send.mutateAsync({ expectedRevision: revision,
          id: item.id, message }), () => {
          const next = advance(item.id)
          setJustSent(next ? { forId: next.id, name: outboxDeliveryName(item) } : null)
        }),
        onSendBack: (note, everyWaiting) => answer(item, ({ revision }) => sendBack.mutateAsync({ everyWaiting,
          expectedRevision: revision, id: item.id, note }), () => {
          setJustSent(null)
          if (everyWaiting) void navigate(outboxPath({ view: 'with_agent' }))
          else advance(item.id)
        }),
        onSkip: () => void answer(item, ({ revision }) => skip.mutateAsync({ expectedRevision: revision,
          id: item.id }), () => {
          setJustSent(null)
          advance(item.id)
        }),
        onUnschedule: () => void answer(item, ({ revision }) => unschedule.mutateAsync({ expectedRevision: revision,
          id: item.id }), () => {
          setJustSent(null)
          void navigate(outboxItemPath(item.id, { ...criteria, view: 'to_review' }))
        }),
      })}
      busyId={busy ?? undefined}
      criteria={criteria}
      items={items}
      justSent={justSent && justSent.forId === itemId ? justSent.name : undefined}
      loading={list.isPending}
      media={media}
      now={Date.now()}
      onBack={() => void navigate(outboxPath(criteria))}
      onClearRequest={() => void navigate(outboxPath({ view: criteria.view }))}
      problem={problem && problem.id === itemId && !emailMediaProblems(problem.error).length
        ? t(problemKey(problem.error)) : undefined}
      requests={requestsOf(items, summary.data?.requests ?? [])}
      selectedId={itemId}
      sendError={problem?.id === itemId ? problem?.error : undefined}
      senders={senders}
      // The person pressing Send signs the email, through the account's mailbox.
      signatureFor={(item) => item.channel === 'email' ? <CommsEndpointSignature
        address={outboxSelectedSender(item, senders)?.address ?? item.from}
        endpointId={item.message.senderEndpointId ?? item.endpointId} /> : null}
      totalCount={summary.data ? Object.values(summary.data.counts).reduce((sum, count) => sum + count, 0) : undefined}
      truncated={list.data?.truncated === true}
    />
  )
}
