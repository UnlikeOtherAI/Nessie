import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { useState } from 'react'

import { ExecutorTerminalScreen } from '../components/features/executors/ExecutorTerminalScreen'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { QueryState } from '../components/shared/QueryState'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'
import { sessionStatusSentence } from '../lib/status-sentences'
import { useExecutorSessionView } from '../facades/executors/coding-sessions'
import { ExecutorSessionSharing } from '../components/features/executors/ExecutorSessionSharing'

/**
 * One session, view only. It is opened from Computers › Sessions and from a
 * computer's own Sessions tab, so Back returns to whichever it came from; the
 * registry's parent (the sessions list) answers a session opened from a link.
 */
export const ExecutorSessionPage = () => {
  const { executorId = '', sessionId = '' } = useParams()
  const { t } = useTranslation('executors')
  const navigation = usePhoneNavigation()
  const [sharing, setSharing] = useState(false)
  const view = useExecutorSessionView(executorId, sessionId)
  const session = view.data?.session
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={session?.title ?? t('session.title')} eyebrow={t('sessions.title')}
        backLabel={t('session.back')} onBack={() => navigation?.performBack()}
        actions={view.data?.canShare ? [{
          id: 'share-session', kind: 'button', label: t('session.share'), priority: 80, onSelect: () => setSharing(true),
        }] : []}
        subtitle={session?.origin === 'external'
          ? t('session.externalSubtitle')
          : t('session.subtitle')} />
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-[var(--page-gutter)] py-4">
        <QueryState query={view} loadingLabel={t('session.loading')}
          errorLabel={t('session.error')}>
          {() => view.data ? (
            <>
              <p className="text-sm text-[color:var(--tx2)]" role="status">
                {view.data.online ? t('session.connected') : t('session.offline')}
                {session ? ` · ${sessionStatusSentence(session.status).label}` : ''}
              </p>
              {view.data.screen ? <>
                <ExecutorTerminalScreen screen={view.data.screen} plainText={session?.origin === 'external'} />
                <p className="text-xs text-[color:var(--tx3)]">
                  {session?.origin === 'external' ? t('session.externalHint')
                    : view.data.screen.kind === 'terminal'
                    ? t('session.terminalHint')
                    : t('session.activityHint')}
                </p>
              </> : <p className="text-sm text-[color:var(--tx2)]">
                {t('session.waiting')}
              </p>}
            </>
          ) : null}
        </QueryState>
      </div>
      {view.data?.canShare ? <ExecutorSessionSharing executorId={executorId} sessionId={sessionId}
        open={sharing} onClose={() => setSharing(false)} /> : null}
    </div>
  )
}
