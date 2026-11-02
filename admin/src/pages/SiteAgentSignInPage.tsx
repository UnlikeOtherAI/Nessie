import { useEffect, useState } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../components/shared/FormField'
import { Select } from '../components/shared/FormControls'
import { useApiClient } from '../providers/ApiClientProvider'
import { issueSiteAgentSessionHandoff } from '../facades/site-agents/embed'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useRedirect } from '../navigation/redirect'
import { signInContinuationState } from '../navigation/sign-in-continuation'
import { teamsFromMe } from '../lib/teams'
import { SITE_AGENT_SIGN_IN_PROTOCOL } from '../lib/site-agent-sign-in'
import { issueSessionDebugCode } from '../lib/session-debug-export'
import { parseSessionDebugImport } from '../lib/session-debug-import'

/** Top-level, normal SSO and selected-team choice; never credentials entered into a third-party page. */
export const SiteAgentSignInPage = () => {
  const { t } = useTranslation('common')
  const { publicId = '' } = useParams()
  const [params] = useSearchParams()
  const attempt = params.get('attempt')
  const location = useLocation()
  const redirect = useRedirect()
  const auth = useAuthSession()
  const api = useApiClient()
  const hostOrigin = params.get('hostOrigin')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const teams = teamsFromMe(auth.me)
  useEffect(() => {
    if (auth.sessionState === 'unauthenticated') redirect('/login', { state: signInContinuationState(location) })
  }, [auth.sessionState, location, redirect])
  const valid = attempt !== null && /^[0-9a-f-]{36}$/i.test(attempt)
  const complete = async () => {
    if (!valid || !window.opener || !auth.me?.context.teamId || busy) return
    setError(false)
    setBusy(true)
    try {
      // Reading this origin throws for a foreign opener. Do this before issuing any login grant.
      if (window.opener.location.origin !== window.location.origin) throw new Error('foreign_opener')
      const code = hostOrigin ? await issueSiteAgentSessionHandoff(api, { installationId: publicId, hostOrigin },
        auth.readCurrentAccountSlot())
        : parseSessionDebugImport(await issueSessionDebugCode(), window.location.origin).token
      window.opener.postMessage({ protocol: SITE_AGENT_SIGN_IN_PROTOCOL, type: 'login-code',
        attempt, installationId: publicId, code }, window.location.origin)
      window.close()
    } catch { setError(true); setBusy(false) }
  }
  const selectTeam = async (teamId: string) => {
    const team = teams.find((team) => team.teamId === teamId)
    if (!team || busy) return
    setBusy(true)
    setError(false)
    try {
      if (team.uoaTeam) await auth.switchUoaTeam({ organizationId: team.organizationId, teamId: team.teamId })
      else await auth.switchContext({ organizationId: team.organizationId,
        teamId: team.teamId, projectId: team.projectId })
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <main className="flex min-h-dvh flex-col justify-center gap-5 bg-[color:var(--main)] p-6 text-[color:var(--tx)]">
    <h1 className="text-xl font-semibold">{t('siteAgent.connectTitle')}</h1>
    {auth.sessionState !== 'authenticated' ? <p role="status">{t('siteAgent.signingIn')}</p> : <>
      <FormField label={t('siteAgent.team')}><Select disabled={busy} value={auth.me?.context.teamId ?? ''}
        onChange={(event) => { void selectTeam(event.target.value) }}>
        {teams.map((team) => <option key={`${team.organizationId}:${team.teamId}`} value={team.teamId}>
          {team.orgName ? `${team.orgName} · ` : ''}{team.label}
        </option>)}
      </Select></FormField>
      <button className="admin-button admin-button-primary min-h-11" disabled={!valid || busy || !auth.me?.context.teamId}
        onClick={() => { void complete() }} type="button">{t('siteAgent.continue')}</button>
      {error || !valid ? <p role="alert">{t('siteAgent.signInFailed')}</p> : null}
    </>}
  </main>
}
