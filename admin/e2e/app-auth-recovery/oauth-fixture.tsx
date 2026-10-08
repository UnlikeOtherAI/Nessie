import { createRoot } from 'react-dom/client'
import { useState } from 'react'

import { ConnectProgress } from '../../src/components/features/apps/ConnectProgress'
import { connectReducer, initialConnectState } from '../../src/facades/apps/connect-flow'
import { createWindowAuthLauncher } from '../../src/facades/apps/external-auth-launcher'
import '../../src/styles.css'

const authorizationUrl = 'https://provider.example.test/authorize?state=fixture-only'
const popup = { closed: true, close: () => undefined, focus: () => undefined }
const launcher = createWindowAuthLauncher({
  open: () => popup,
  outerHeight: 800,
  outerWidth: 1280,
  screenX: 0,
  screenY: 0,
})
const handle = launcher.open(authorizationUrl)
if (!handle?.isClosed()) throw new Error('Fixture requires a returned, already-closed popup handle')

const waiting = connectReducer(connectReducer(initialConnectState, { type: 'start' }), {
  type: 'server_result',
  result: { authorizationUrl, connectionId: 'fixture-account', status: 'authorize' },
})
const closed = connectReducer(
  connectReducer(waiting, { type: 'authorization_closed' }),
  { type: 'verification_exhausted' },
)

const Fixture = () => {
  const [state, setState] = useState(waiting)
  return <main className="mx-auto max-w-xl p-5 text-[color:var(--tx)]">
    <h1 className="mb-5 text-xl">App sign-in fixture</h1>
    <ConnectProgress appName="Sentry fixture" onReopenAuthorization={() => undefined}
      onRetry={() => undefined} state={state} />
    <button className="mt-5" onClick={() => setState(closed)} type="button">Close sign-in window</button>
  </main>
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('App sign-in fixture root missing')
createRoot(root).render(<Fixture />)
