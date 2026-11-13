import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { QueryState } from '../../shared/QueryState'
import { ScreenHeader } from '../../shared/ScreenHeader'
import {
  useCloseExecutorCodingSession, useExecutorCodingSessions, useExecutorSessionView,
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
  const { t: dev } = useTranslation('dev')
  const [sharing, setSharing] = useState(false)
  const [closeFailed, setCloseFailed] = useState(false)
  const view = useExecutorSessionView(executorId, sessionId)
  const toolRoot = useRef<HTMLDivElement>(null)
  useSessionSiteAgent(toolRoot, executorId, sessionId, view.isError ? undefined : view.data)
  const session = view.data?.session
  const computerLabel = view.data?.executorLabel ?? dev('chat.remoteComputer')
  // Who may close is the computer's own answer, and only its administrators
  // are given it. Asking as anybody else would be a refusal, so nobody else
  // asks — exactly as a computer's page decides it.
  const access = useExecutorAccess(executorId)
  const canManage = access.data?.executorId === executorId && access.data.canManage === true
  const coding = useExecutorCodingSessions(executorId, canManage)
  const record = coding.data?.sessions.find((candidate) => candidate.sessionId === sessionId)
  const closable = Boolean(
    coding.data?.canClose && record && record.origin !== 'external'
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
          ...(view.data?.canShare ? [{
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
        <QueryState query={view} loadingVariant="detail"
          loadingLabel={t('session.loading')} errorLabel={t('session.error')}>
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
              {view.data.conversation && session?.agent !== 'terminal' ? <ExecutorConversation
                key={JSON.stringify([executorId, sessionId, view.data.canInteract === true])}
                conversation={view.data.conversation} canInteract={view.data.canInteract === true}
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
      </div>
      {view.data?.canShare ? (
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
  const [query] = useSearchParams()
  const detail = useSessionDetail(props.executorId, props.sessionId, query.get('source'))
  const { t } = useTranslation('executors')
  const { t: common } = useTranslation('common')
  if (detail.result?.state === 'native') return <NativeExecutorSessionWatch key={detail.key} {...props} />
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader backLabel={props.backLabel} onBack={props.onBack} title={t('session.title')} />
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-[var(--page-gutter)] py-4">
      {detail.result ? <T3SessionDetail key={detail.key} detail={detail} /> : detail.failed ? <>
        <Notice role="alert" tone="danger">{t('session.error')}</Notice>
        <button className="admin-button admin-button-secondary min-h-11 justify-self-start"
          onClick={detail.retry} type="button">
          {common('retry')}
        </button>
      </> : <p role="status">{t('session.loading')}</p>}
    </div>
  </div>
}
