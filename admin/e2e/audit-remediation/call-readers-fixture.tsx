import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CallerCallDialog } from '../../src/components/features/channels/CallerCallDialog'
import { useChannelCall } from '../../src/components/features/channels/workspace/useChannelCall'
import { CallBanner } from '../../src/components/shared/CallBanner'
import type { ChannelRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { IncomingCallProvider } from '../../src/providers/IncomingCallProvider'

const USER = '20000000-0000-4000-8000-000000000001'
const TEAM = '10000000-0000-4000-8000-000000000001'
const CHANNEL = '30000000-0000-4000-8000-000000000001'
const CALL = '40000000-0000-4000-8000-000000000001'
const params = new URLSearchParams(location.search)
const activate = (userId: string, teamId: string) => activateTeamContent({
  apiOrigin: location.origin, userId, organizationId: TEAM, teamId,
})
const tokenFor = (userId: string, teamId: string, revision: number) => `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({
  sub: userId, org: TEAM, proj: TEAM, team: teamId, exp: Math.floor(Date.now() / 1_000) + 3_600,
})).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')}.signature${revision}`

const ChannelCall = () => {
  const call = useChannelCall({ activeChannel: { id: CHANNEL } as ChannelRecord, callEligible: true })
  return <section aria-label="Channel call">
    <button onClick={call.onCallButton}>Start or inspect call</button>
    {call.activeCall?.meetingUri ? <CallBanner callerName={call.activeCall.startedByDisplayName}
      meetingUri={call.activeCall.meetingUri} /> : null}
    {call.callerDialogCall ? <CallerCallDialog actionError={call.callActionError}
      actionPending={call.callActionPending} call={call.callerDialogCall}
      channelLabel={call.callerDialogCall.channelName} onCancel={call.onFinishCall}
      onClose={call.onCloseCallerDialog} onEnd={call.onFinishCall} /> : null}
  </section>
}

/** Actual provider, stream, hooks and dialogs; only session inputs and HTTP are fixture-controlled. */
export const CallReaders = () => {
  const [viewer, setViewer] = useState(() => { activate(USER, TEAM); return USER })
  const [team, setTeam] = useState(TEAM)
  const [sessionId, setSessionId] = useState(TEAM)
  const [revision, setRevision] = useState(0)
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  const navigate = useNavigate()
  const me = {
    auth: { providerType: params.get('provider') === 'local' ? 'local' : 'uoa' },
    context: { organizationId: TEAM, projectId: TEAM, teamId: team },
    session: { sessionId },
    user: { id: viewer, roleIds: ['owner'], preferences: {
      focusModeEnabled: params.get('muted') === 'focus',
      ...(params.get('muted') === 'quiet' ? { pushQuietHours: { start: '00:00', end: '23:59', timezone: 'UTC' } } : {}),
    } },
  }
  const session = { me, token: tokenFor(viewer, team, revision), sessionState: 'authenticated',
    applyMeResponse: async () => {} } as never
  const switchScope = (kind: 'account' | 'team' | 'session') => {
    if (kind === 'account') {
      const next = '20000000-0000-4000-8000-000000000002'
      activate(next, team); setViewer(next)
    } else if (kind === 'team') {
      const next = '10000000-0000-4000-8000-000000000002'
      activate(viewer, next); setTeam(next)
    } else setSessionId('10000000-0000-4000-8000-000000000003')
    setRevision((value) => value + 1)
  }
  return <AuthSessionContext.Provider value={session}><QueryClientProvider client={queries}>
    <FocusModeProvider><IncomingCallProvider>
      <h1>Call reader evaluation</h1>
      <div className="flex flex-wrap gap-3">
        <button>Prime audio</button>
        <button onClick={() => setRevision((value) => value + 1)}>Renew connection</button>
        {(['account', 'team', 'session'] as const).map((kind) => <button key={kind}
          onClick={() => switchScope(kind)}>Switch {kind}</button>)}
        <button onClick={() => void navigate(`/channels/${CHANNEL}?incomingCall=${CALL}`)}>Incoming link</button>
        <button onClick={() => void navigate(`/channels/${CHANNEL}?acceptCall=${CALL}`)}>Accept link</button>
      </div>
      {params.get('outgoing') === '1' ? <ChannelCall /> : null}
    </IncomingCallProvider></FocusModeProvider>
  </QueryClientProvider></AuthSessionContext.Provider>
}
