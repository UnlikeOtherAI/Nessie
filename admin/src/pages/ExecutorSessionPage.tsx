import { useNavigate, useParams } from 'react-router-dom'
import { useState } from 'react'

import { ExecutorTerminalScreen } from '../components/features/executors/ExecutorTerminalScreen'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { QueryState } from '../components/shared/QueryState'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'
import { sessionStatusSentence } from '../lib/status-sentences'
import { COMPUTER_SESSIONS_PATH } from '../navigation/computers'
import { useExecutorSessionView } from '../facades/executors/coding-sessions'
import { ExecutorSessionSharing } from '../components/features/executors/ExecutorSessionSharing'

/**
 * One session, view only. It is opened from Computers › Sessions and from a
 * computer's own Sessions tab, so Back returns to whichever it came from; the
 * registry's parent (the sessions list) answers a session opened from a link.
 */
export const ExecutorSessionPage = () => {
  const { executorId = '', sessionId = '' } = useParams()
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const [sharing, setSharing] = useState(false)
  const view = useExecutorSessionView(executorId, sessionId)
  const session = view.data?.session
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={session?.title ?? 'Session'} eyebrow="Sessions"
        backLabel="Back to sessions" onBack={() => navigation ? navigation.performBack() : void navigate(COMPUTER_SESSIONS_PATH)}
        actions={view.data?.canShare ? [{
          id: 'share-session', kind: 'button', label: 'Share session', priority: 80, onSelect: () => setSharing(true),
        }] : []}
        subtitle={session?.origin === 'external'
          ? 'Existing native session · Ask your Nessie agent to inspect it or send input'
          : 'View only · The agent controls this session'} />
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-[var(--page-gutter)] py-4">
        <QueryState query={view} loadingLabel="Connecting to session…"
          errorLabel="This session is unavailable or you no longer have permission to view it.">
          {() => view.data ? (
            <>
              <p className="text-sm text-[color:var(--tx2)]" role="status">
                {view.data.online ? 'Connected to the computer' : 'Computer offline · waiting to reconnect'}
                {session ? ` · ${sessionStatusSentence(session.status).label}` : ''}
              </p>
              {view.data.screen ? <>
                <ExecutorTerminalScreen screen={view.data.screen} plainText={session?.origin === 'external'} />
                <p className="text-xs text-[color:var(--tx3)]">
                  {session?.origin === 'external' ? 'Native session overview · Experimental provider controls and delivery limits are shown above.'
                    : view.data.screen.kind === 'terminal'
                    ? 'Live terminal · current screen and up to 500 lines of scrollback. Scroll sideways on smaller screens.'
                    : 'Agent activity · its recent messages and tool results, as the coding agent reports them.'}
                </p>
              </> : <p className="text-sm text-[color:var(--tx2)]">
                Waiting for a screen from the computer. If it stays unavailable, update the computer and
                check that the session still exists.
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
