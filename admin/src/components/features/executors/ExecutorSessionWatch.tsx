import { useRef, useState } from 'react'
import { EXECUTOR_TRANSCRIPT_VERSION, type ExecutorSessionConversation } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useSearchParams } from 'react-router-dom'

import { devSnapshot } from '../../../lib/dev-snapshots'
import { executorKeys } from '../../../facades/executors/keys'
import { TranscriptSchema, useSessionTranscript } from '../../../facades/executors/use-session-transcript'
import { isTemporarySessionReadFailure, type ExecutorSessionToolView } from '../../../facades/executors/session-transport'
import { ExecutorTranscript } from './ExecutorTranscript'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { QueryState } from '../../shared/QueryState'
import { formatRelativeTime } from '../../../i18n/formatters'
import { ScreenHeader } from '../../shared/ScreenHeader'
import {
  sessionViewSnapshot, useCloseExecutorCodingSession, useExecutorCodingSessions, useExecutorSessionView,
} from '../../../facades/executors/coding-sessions'
import { useExecutorAccess } from '../../../facades/executors/hooks'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { EXECUTOR_CODING_AGENT_LABELS } from './executor-presentation'
import { ExecutorSessionSharing } from './ExecutorSessionSharing'
import { ExecutorConversation } from './ExecutorConversation'
import { ExecutorTerminalScreen } from './ExecutorTerminalScreen'
import { useSessionSiteAgent } from '../../../facades/executors/useSessionSiteAgent'
import { useSessionDetail } from '../../../facades/executors/t3-session/use-detail'
import { T3SessionDetail } from './session/T3SessionDetail'
import { T3LocalSessionView } from '../dev/T3LocalSessionView'

const unavailableComposer: ExecutorSessionConversation = {
  messages: [], sendMode: null, canInterrupt: false, truncated: false, capturedAt: new Date(0).toISOString(),
}

/** Keep the last messages without mounting the live requests, terminal or composer. */
const SavedConversation = ({ executorId, sessionId, view }: {
  executorId: string
  sessionId: string
  view: ExecutorSessionToolView
}) => {
  const transcript = useSessionTranscript(executorId, sessionId, false)
  return <ExecutorTranscript legacy={view.conversation?.messages ?? []}
    events={view.transcriptVersion === EXECUTOR_TRANSCRIPT_VERSION ? transcript.data?.events : undefined} />
}

/**
 * One piece of coding work, watched. This is the whole screen, and both
 * addresses that lead to it render it: Dev's own (`/dev/:computer/:task`) and
 * the computer-management one a machine's Sessions tab opens
 * (`/admin/computers/:executorId/sessions/:sessionId`). A second
 * implementation of this view would be the defect Rule zero names, so there
 * is one, parameterised by where Back goes.
 *
 * The pairing owner may send the input this provider advertises and answer
 * what the session asks of them; shared viewers read both.
 */

type ExecutorSessionWatchProps = {
  backLabel: string
  executorId: string
  onBack: () => void
  sessionId: string
  /** Where Close returns to once the work is on its way out. */
  onClosed?: () => void
}

const NativeExecutorSessionWatch = ({
  backLabel, executorId, onBack, onClosed, sessionId,
}: ExecutorSessionWatchProps) => {
  const { t } = useTranslation('executors')
  const { t: dev, i18n } = useTranslation('dev')
  const [sharing, setSharing] = useState(false)
  const [closeFailed, setCloseFailed] = useState(false)
  const view = useExecutorSessionView(executorId, sessionId)
  const toolRoot = useRef<HTMLDivElement>(null)
  const live = view.isSuccess && view.isFetchedAfterMount && !view.isPaused
  const failed = view.isError || view.isPaused
  const unavailable = view.isError && !isTemporarySessionReadFailure(view.error)
  useSessionSiteAgent(toolRoot, executorId, sessionId, live ? view.data : undefined)
  const session = unavailable ? undefined : view.data?.session
  const streaming = view.data?.transcriptVersion === EXECUTOR_TRANSCRIPT_VERSION
  const computerLabel = view.data?.executorLabel ?? dev('chat.remoteComputer')
  // Who may close is the computer's own answer, and only its administrators
  // are given it. Asking as anybody else would be a refusal, so nobody else
  // asks — exactly as a computer's page decides it.
  const access = useExecutorAccess(executorId)
  const canManage = access.data?.executorId === executorId && access.data.canManage === true
  const coding = useExecutorCodingSessions(executorId, canManage)
  const record = coding.data?.sessions.find((candidate) => candidate.sessionId === sessionId)
  const closable = Boolean(
    live && canManage && !coding.isError && coding.data?.canClose && record && record.origin !== 'external'
    && record.status !== 'closed' && record.status !== 'failed',
  )
  const close = useCloseExecutorCodingSession(executorId)
  const onClose = () => {
    if (!record) return
    setCloseFailed(false)
    close.mutate({ ownerKey: record.ownerKey, sessionId }, {
      // A close is a request the machine answers on its next heartbeat. The
      // one thing a person must not be left with is a pressed button and no
      // word either way, so a refusal is said here rather than swallowed.
      onError: () => setCloseFailed(true),
      onSuccess: () => onClosed?.(),
    })
  }
  const status = session ? sessionStatusSentence(session.status) : null
  const external = session?.origin === 'external'
  return (
    <div className="flex h-full min-h-0 flex-col" ref={toolRoot}>
      <ScreenHeader
        actions={[
          ...(closable ? [{
            disabled: close.isPending || record?.closing,
            id: 'close-session',
            kind: 'button' as const,
            label: record?.closing ? dev('watch.closing') : dev('watch.close'),
            onSelect: onClose,
            priority: 90,
          }] : []),
          ...(live && view.data?.canShare ? [{
            id: 'share-session',
            kind: 'button' as const,
            label: dev('chat.share'),
            onSelect: () => setSharing(true),
            priority: 80,
          }] : []),
        ]}
        backLabel={backLabel}
        onBack={onBack}
        title={session?.title ?? t('session.title')}
      />
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-[var(--page-gutter)] py-4">
        <QueryState query={{ isError: failed, isLoading: !live && !failed, refetch: view.refetch }} loadingVariant="detail"
          loadingLabel={t('session.loading')} errorLabel={t(unavailable ? 'session.error' : 'session.refreshError')}>
          {() => view.data ? (
            <>
              {closeFailed ? (
                <Notice data-testid="dev-close-failed" role="alert" tone="danger">
                  {dev('watch.closeFailed')}
                </Notice>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {status && view.data.online ? session?.pending ? (
                  // What it waits on its owner for says more than "working".
                  <Pill tone={session.pending.answerable && view.data.canInteract ? 'warning' : 'muted'} uppercase={false}>
                    {session.pending.answerable ? dev(`row.pending.${session.pending.kind}`)
                      : dev('row.pendingElsewhere', { program: EXECUTOR_CODING_AGENT_LABELS[session.agent] })}
                  </Pill>
                ) : <Pill tone={status.tone} uppercase={false}>{status.label}</Pill> : null}
                <span className="text-sm text-[color:var(--tx2)]" role="status">
                  {dev(view.data.online ? 'chat.connected' : 'chat.disconnected', { computer: computerLabel })}
                </span>
              </div>
              {session ? (
                <p className="text-sm text-[color:var(--tx2)]">
                  {dev('watch.facts', {
                    folder: session.root,
                    program: EXECUTOR_CODING_AGENT_LABELS[session.agent],
                  })}
                  {external ? ` · ${dev('watch.existing')}` : ''}
                </p>
              ) : null}
              {record?.ticketWork?.ticket ? (
                <p className="text-sm">
                  <Link
                    className="text-[color:var(--lnk)] hover:underline"
                    to={`/projects/${record.ticketWork.ticket.projectId}/board?task=${
                      encodeURIComponent(record.ticketWork.ticket.taskId)}`}
                  >
                    {record.ticketWork.ticket.title}
                  </Link>
                </p>
              ) : null}
              {streaming && (session?.pullRequest || session?.branch || session?.model || session?.workingSince) ? (
                <p className="flex flex-wrap gap-x-3 text-sm text-[color:var(--tx2)]">
                  {session?.pullRequest ? <a className="text-[color:var(--lnk)] hover:underline"
                    href={session.pullRequest}
                    target="_blank" rel="noreferrer">{dev('chat.transcript.pullRequest', {
                      number: session.pullRequest.split('/').at(-1),
                    })}</a> : session?.branch ? <span>{session.branch}</span> : null}
                  {session?.model ? <span>{session.model}</span> : null}
                  {session?.workingSince ? <span>{dev('chat.transcript.startedAt', {
                    when: formatRelativeTime(session.workingSince, i18n.resolvedLanguage ?? i18n.language),
                  })}</span> : null}
                </p>
              ) : null}
              {(streaming || view.data.conversation) && session?.agent !== 'terminal' ? <ExecutorConversation
                key={JSON.stringify([executorId, sessionId, view.data.canInteract === true])}
                conversation={view.data.conversation ?? unavailableComposer}
                canInteract={live && view.data.canInteract === true}
                streaming={streaming}
                online={view.data.online} executorId={executorId} sessionId={sessionId}
                computerLabel={computerLabel} program={EXECUTOR_CODING_AGENT_LABELS[view.data.session.agent]}
              /> : view.data.screen ? <>
                <ExecutorTerminalScreen screen={view.data.screen} plainText={external} />
                <p className="text-xs text-[color:var(--tx3)]">
                  {external ? t('session.externalHint')
                    : view.data.screen.kind === 'terminal' ? t('session.terminalHint') : t('session.activityHint')}
                </p>
              </> : <p className="text-sm text-[color:var(--tx2)]">{t('session.waiting')}</p>}
            </>
          ) : null}
        </QueryState>
        {!live && !unavailable && view.data ? (
          <SavedConversation executorId={executorId} sessionId={sessionId} view={view.data} />
        ) : null}
      </div>
      {live && view.data?.canShare ? (
        <ExecutorSessionSharing
          executorId={executorId}
          onClose={() => setSharing(false)}
          open={sharing}
          sessionId={sessionId}
        />
      ) : null}
    </div>
  )
}

/** Both entry points resolve source from canonical server admission before mounting any source reader. */
export const ExecutorSessionWatch = (props: ExecutorSessionWatchProps) => {
  const { pathname } = useLocation()
  const [query] = useSearchParams()
  const sourceParam = query.get('source')
  const isLocalT3 = sourceParam === 'local-t3' || pathname.startsWith('/dev/t3/')
  const detail = useSessionDetail(props.executorId, props.sessionId, isLocalT3 ? 't3' : sourceParam, !isLocalT3)
  const { t } = useTranslation('executors')
  const { t: common } = useTranslation('common')
  if (isLocalT3) {
    return <T3LocalSessionView executorId={props.executorId} sessionId={props.sessionId} onBack={props.onBack} />
  }
  if (detail.result?.state === 'native') return <NativeExecutorSessionWatch key={detail.key} {...props} />
  // While admission is pending, present text only. No reader, site agent or composer is mounted.
  const cached = !detail.result && (!detail.failed || detail.temporary)
    ? sessionViewSnapshot(props.executorId, props.sessionId).initialData() : undefined
  const session = cached?.session.sessionId === props.sessionId
    && (!sourceParam || sourceParam === cached.session.agent) ? cached : undefined
  const page = session?.transcriptVersion === EXECUTOR_TRANSCRIPT_VERSION
    ? devSnapshot(executorKeys.sessionTranscript(props.executorId, props.sessionId), TranscriptSchema).initialData()
    : undefined
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader backLabel={props.backLabel} onBack={props.onBack} title={session?.session.title ?? t('session.title')} />
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-[var(--page-gutter)] py-4">
      {detail.result ? <T3SessionDetail key={detail.key} detail={detail} /> : detail.failed ? <>
        <Notice role="alert" tone="danger">{t('session.error')}</Notice>
        <button className="admin-button admin-button-secondary min-h-11 justify-self-start"
          onClick={detail.retry} type="button">
          {common('retry')}
        </button>
      </> : !session && <p role="status">{t('session.loading')}</p>}
      {session && <ExecutorTranscript legacy={session.conversation?.messages ?? []} events={page?.events} />}
    </div>
  </div>
}
