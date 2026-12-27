import '../../components/features/comms/comms.css'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'

import { ComposerSignature } from '../../components/features/email-signatures/ComposerSignature'
import { OutboxScreen } from '../../components/features/comms/outbox/OutboxScreen'
import { emailMediaProblems } from '../../components/shared/email-composer/use-email-media-check'
import { useEmailComposerMedia } from '../../components/features/comms/useEmailComposerMedia'
import {
  nextOutboxItem, outboxCriteria, outboxDeliveryName, outboxItemPath, outboxPath, outboxSelectedSender,
  type OutboxItem, type OutboxRequest, type OutboxView,
} from '../../facades/comms/outbox-model'
import { useOutboxDrafts } from '../../components/features/comms/outbox/useOutboxDrafts'
import {
  useMarkOutboxItemSeen, useOutboxEmailSenders, useOutboxItem, useOutboxItems, useOutboxSummary,
  useRestoreOutboxItem, useScheduleOutboxItem, useSendAllOutboxItems, useSendBackOutboxItem,
  useSendOutboxItem, useSkipOutboxItem, useUnscheduleOutboxItem,
} from '../../facades/comms/outbox'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { commsReadAccessDenied } from '../../facades/comms/refresh'
import { salesStageText } from '../../facades/comms/sales-stage-text'

const ROW_EXIT_MS = 220

/** What a refused answer means for the person, in the Outbox's own words. */
const problemKey = (error: unknown): string => {
  if (error instanceof Error && error.message === 'OUTBOX_REVISION_CONFLICT') return 'problem.conflict'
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
    if (item.requestId && item.requestTitle && item.agent && !byId.has(item.requestId)) {
      byId.set(item.requestId, { agentName: item.agent.name, id: item.requestId, title: item.requestTitle })
    }
  }
  return [...byId.values()]
}

/**
 * Clients › Outbox: one list beside the open message. Opening a message marks
 * it seen without reloading the list; answering or swiping a row animates just
 * that row out smoothly.
 */
export const CommsOutboxPage = () => {
  const { t } = useTranslation('commsOutbox')
  const media = useEmailComposerMedia()
  const navigate = useOpenRoute()
  const { itemId } = useParams()
  const { search } = useLocation()
  const criteria = outboxCriteria(search)
  const list = useOutboxItems({ ...(criteria.mine ? { mine: true } : {}),
    ...(!criteria.allStatuses ? { view: criteria.view } : {}),
    ...(criteria.lifecycle ? { lifecycle: criteria.lifecycle } : {}),
    ...(criteria.delivery ? { delivery: criteria.delivery } : {}),
    ...(criteria.unsent ? { unsent: true } : {}),
    ...(criteria.request ? { request: criteria.request } : {}) })
  const summary = useOutboxSummary(true, criteria.mine)
  const visibleSummary = commsReadAccessDenied(summary) ? undefined : summary.data
  const selectedStage = visibleSummary?.lifecycle?.find(stage => stage.key === criteria.lifecycle)
  const opened = useOutboxItem(itemId)
  const listed = commsReadAccessDenied(list) ? [] : list.data?.items ?? []
  const send = useSendOutboxItem()
  const schedule = useScheduleOutboxItem()
  const unschedule = useUnscheduleOutboxItem()
  const skip = useSkipOutboxItem()
  const restore = useRestoreOutboxItem()
  const sendBack = useSendBackOutboxItem()
  const markSeen = useMarkOutboxItemSeen()
  const sendAll = useSendAllOutboxItems()
  const [justSent, setJustSent] = useState<{ forId: string; name: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; error: unknown } | null>(null)
  const [queueNotice, setQueueNotice] = useState<{ tone: 'info' | 'danger' | 'success'; text: string } | null>(null)
  const [exitingIds, setExitingIds] = useState<ReadonlySet<string>>(() => new Set())
  const seenSent = useRef<Set<string>>(new Set())

  const refuse = (id: string, error: unknown) => {
    setProblem({ id, error })
  }
  const drafts = useOutboxDrafts(itemId, refuse)
  const detailDenied = commsReadAccessDenied(opened) || commsReadAccessDenied(list)
  const exact = !detailDenied && !opened.isError && opened.data?.id === itemId ? opened.data : undefined
  const items = listed.filter(item => !detailDenied || item.id !== itemId)
    .map(item => drafts.withDraft(exact && item.id === exact.id && exact.revision >= item.revision ? exact : item))
  const selected = exact && drafts.withDraft(exact)
  const local = exact && drafts.conflict(exact)
  const senders = useOutboxEmailSenders(selected?.channel === 'email').data?.senders

  // Mark an opened message seen once per (itemId, contentVersion) without triggering a list reload.
  useEffect(() => {
    if (!exact || exact.seen) return
    const key = `${exact.id}:${exact.contentVersion ?? 1}`
    if (seenSent.current.has(key)) return
    seenSent.current.add(key)
    markSeen.mutate(exact.id)
  }, [exact, markSeen])

  const animateRowOut = async (id: string, run: () => Promise<unknown>) => {
    setExitingIds((prev) => new Set(prev).add(id))
    await new Promise((resolve) => window.setTimeout(resolve, ROW_EXIT_MS))
    try {
      await run()
    } finally {
      setExitingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const advance = (id: string): OutboxItem | null => {
    const next = nextOutboxItem(items, criteria, id)
    void navigate(next ? outboxItemPath(next.id, criteria) : outboxPath(criteria))
    return next
  }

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

  const handleQuickSkip = (item: OutboxItem) => {
    setBusy(item.id)
    setQueueNotice(null)
    void animateRowOut(item.id, () =>
      skip.mutateAsync({ expectedRevision: item.revision, id: item.id }),
    ).catch((error: unknown) => {
      setQueueNotice({ tone: 'danger', text: t(problemKey(error)) })
    }).finally(() => setBusy(null))
  }

  const handleQuickSend = (item: OutboxItem) => {
    setBusy(item.id)
    setQueueNotice(null)
    void animateRowOut(item.id, () =>
      send.mutateAsync({ expectedRevision: item.revision, id: item.id, message: item.message }),
    ).catch((error: unknown) => {
      setQueueNotice({ tone: 'danger', text: t(problemKey(error)) })
    }).finally(() => setBusy(null))
  }

  const handleSendAll = async () => {
    if (criteria.view !== 'to_review' && criteria.view !== 'scheduled') return
    setQueueNotice(null)
    try {
      const result = await sendAll.mutateAsync({
        view: criteria.view,
        ...(criteria.mine ? { mine: true } : {}),
        ...(criteria.request ? { request: criteria.request } : {}),
        ...(criteria.lifecycle ? { lifecycle: criteria.lifecycle } : {}),
        ...(criteria.unsent ? { unsent: true } : {}),
      })
      if (result.queued > 0) {
        setQueueNotice({
          tone: 'success',
          text: result.skipped > 0
            ? t('sendAll.startedWithSkipped', { queued: result.queued, skipped: result.skipped })
            : t('sendAll.started', { count: result.queued }),
        })
      } else {
        setQueueNotice({ tone: 'info', text: t('sendAll.noneQueued') })
      }
    } catch (error) {
      setQueueNotice({ tone: 'danger', text: t(problemKey(error)) })
    }
  }

  const handleSelectView = (view: OutboxView | null) => {
    if (view === null) {
      void navigate(outboxPath({ ...criteria, allStatuses: true, view: 'to_review', delivery: undefined }))
      return
    }
    void navigate(outboxPath({
      ...criteria,
      allStatuses: false,
      view,
      delivery: view === 'sent' ? criteria.delivery : undefined,
    }))
  }

  return (
    <OutboxScreen
      actionsFor={(item) => ({
        ...(local && exact ? { conflict: {
          message: local,
          discard: () => { drafts.forget(item.id); setProblem(null) },
          reapply: drafts.canReapply(exact) ? () => { drafts.reapply(exact); setProblem(null) } : undefined,
        } } : {}),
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
          if (everyWaiting) void navigate(outboxPath({ ...criteria, view: 'with_agent' }))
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
      counts={visibleSummary?.counts}
      criteria={criteria}
      exitingIds={exitingIds}
      items={items}
      justSent={justSent && justSent.forId === itemId ? justSent.name : undefined}
      loading={list.isPending && !list.data}
      media={media}
      nextPage={list.hasNextPage && !commsReadAccessDenied(list)
        ? { busy: list.isFetching, open: () => { void list.fetchNextPage() } } : undefined}
      now={Date.now()}
      onBack={() => void navigate(outboxPath(criteria))}
      onChangeDelivery={(delivery) => void navigate(outboxPath({ ...criteria, delivery }))}
      onChangeRequest={(request) => void navigate(outboxPath({ ...criteria, request }))}
      onClearAllFilters={() => void navigate(outboxPath({
        view: criteria.view,
        ...(criteria.unsent ? { unsent: true, allStatuses: criteria.allStatuses } : {}),
      }))}
      onClearLifecycle={() => void navigate(outboxPath({ ...criteria, lifecycle: undefined, allStatuses: false }))}
      onClearUnsent={() => void navigate(outboxPath({ ...criteria, unsent: false, allStatuses: false }))}
      onListRetry={list.isError ? () => { void list.refetch() } : undefined}
      onQuickSend={handleQuickSend}
      onQuickSkip={handleQuickSkip}
      onSelectView={handleSelectView}
      onSendAll={handleSendAll}
      onToggleMine={() => void navigate(outboxPath({ ...criteria, mine: !criteria.mine }))}
      problem={problem && problem.id === itemId && !emailMediaProblems(problem.error).length
        ? t(problemKey(problem.error)) : undefined}
      queueNotice={queueNotice}
      readerStatus={itemId && !selected ? (opened.isError ? <div>
        <p role="alert">{t('history.itemFailed')}</p>
        <button className="admin-button admin-button-secondary" onClick={() => void opened.refetch()} type="button">
          {t('history.retry')}
        </button>
      </div> : <p role="status">{t('history.loading')}</p>) : undefined}
      requests={requestsOf(items, visibleSummary?.requests ?? [])}
      selectedId={itemId}
      selectedItem={selected}
      sendAllBusy={sendAll.isPending}
      sendError={problem?.id === itemId ? problem?.error : undefined}
      senders={senders}
      signatureFor={(item) => item.channel === 'email' ? <ComposerSignature
        address={outboxSelectedSender(item, senders)?.address ?? item.from}
        accountId={outboxSelectedSender(item, senders)?.signatureAccountId ?? null} /> : null}
      stageLabel={selectedStage ? salesStageText(t, selectedStage, 'label') : undefined}
      totalCount={visibleSummary
        ? Object.values(visibleSummary.counts).reduce((sum, count) => sum + count, 0) : undefined}
      truncated={list.data?.truncated === true}
    />
  )
}
