import { lazy, Suspense, type ComponentProps } from 'react'
import { useAuthSession } from '../../../providers/auth-session-context'
import { useFocusMode } from '../../../providers/FocusModeProvider'

const SessionNotifier = lazy(() => import('./DevSessionNotifier')
  .then(module => ({ default: module.DevSessionNotifier })))

/** The background notifier loads without holding up the shell's first paint. */
export const DevSessionNotifier = (props: ComponentProps<typeof SessionNotifier>) => (
  <Suspense fallback={null}><SessionNotifier {...props} /></Suspense>
)

/**
 * Tells a person, wherever they are in Nessie, when one of their own coding
 * sessions starts waiting on them or finishes what it was doing — the toast
 * the shell already shows for messages, with "Open session". Nothing is said
 * about a session they are already looking at, one somebody shared with them,
 * or while focus mode is on.
 *
 * It hears the same `executor.session.changed` the Dev column applies, on the
 * tab's one activity socket, and remembers only what it last heard per
 * session, so each wait is told once.
 */
export const DevSessionNotificationBridge = () => {
  const { me, token } = useAuthSession()
  const { focusModeEnabled } = useFocusMode()
  return <DevSessionNotifier focusModeEnabled={focusModeEnabled} organizationId={me?.context.organizationId}
    token={token} userId={me?.user.id} />
}
