import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SignInSurface } from '@nessie/sign-in-surface'

import { Input } from '../components/shared/FormControls'
import { TeamEntryFailure } from '../components/primitives/TeamEntryFailure'
import { useDetectedBillingRegion } from '../facades/billing/region'
import { sessionApp } from '../facades/team/interface'
import { newIdempotencyKey, useCreateFamily } from '../facades/team/provisioning'
import { readTenantHandoffUrl } from '../lib/browser-handoff'
import { readKeptFamilySignUpAnswers } from '../lib/family-sign-up'
import { openingTeamIdentity } from '../lib/opening-team'
import { TEAM_CHOOSER_INTENT } from '../lib/tenant-return'
import { useRedirect } from '../navigation/redirect'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from '../providers/EntryStageProvider'
import { useTeamSwitchNavigation } from '../providers/useTeamSwitchNavigation'
import { FamilyLoginLogo, LoginLogo } from '../components/shared/LoginLogo'

/**
 * A session whose team is of the other app (docs/standards/team-hosts.md,
 * "Two apps, one sign-in"). Its sign-in ended in a team this app never
 * shows, so nothing of that team is mounted. The app opens the team of its
 * own the server picked (`me.appTeam`); with none, the family app asks the
 * person to make their family and the work app sends them to choose or
 * create a team, its existing way in for somebody in no team.
 */
export const AppTeamEntry = () => {
  const { me } = useAuthSession()
  if (me?.appTeam) return <AppTeamOpening team={me.appTeam} />
  return sessionApp(me) === 'family' ? <MakeFamily /> : <WorkTeamChoice />
}

const AppTeamOpening = ({ team }: { team: { organizationId: string; teamId: string } }) => {
  const { me, switchUoaTeam } = useAuthSession()
  const landInTeam = useTeamSwitchNavigation()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const started = useRef<string | null>(null)
  useEffect(() => {
    const key = `${team.organizationId}/${team.teamId}/${attempt}`
    if (started.current === key) return
    started.current = key
    let current = true
    const isCurrent = () => current
    void (async () => {
      const handoff = readTenantHandoffUrl(await switchUoaTeam({ ...team, browserHandoff: true }))
      if (isCurrent()) await landInTeam(team.teamId, undefined, isCurrent, handoff)
    })().catch(() => { if (isCurrent()) setFailed(true) })
    return () => { current = false }
  }, [attempt, landInTeam, switchUoaTeam, team])
  if (failed) return <TeamEntryFailure onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
  return <EntryHold identity={openingTeamIdentity({ me, target: team })} />
}

/** Name your family, then its first steps (`useCreateFamily` opens its setup). */
const MakeFamily = () => {
  const { t } = useTranslation('family-sign-in')
  const { me, logout } = useAuthSession()
  const redirect = useRedirect()
  const createFamily = useCreateFamily()
  const region = useDetectedBillingRegion()
  const [name, setName] = useState(() => readKeptFamilySignUpAnswers()?.name
    ?? (me?.user.displayName ? t('make.defaultName', { name: me.user.displayName }) : ''))
  const [error, setError] = useState<string | null>(null)
  // One intent across retries, so a retry after an unclear failure never makes a second family.
  const idempotencyKey = useRef(newIdempotencyKey())
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (createFamily.isPending) return
    const trimmed = name.trim()
    if (!trimmed) { setError(t('make.nameRequired')); return }
    setError(null)
    try {
      await createFamily.mutateAsync({ idempotencyKey: idempotencyKey.current, name: trimmed, region })
    } catch {
      setError(t('make.failed'))
    }
  }
  return (
    <SignInSurface logo={<FamilyLoginLogo name={t('brand')} />} productName="" signInLabel={t('make.title')}
      title={t('make.title')} lede={t('make.lede')}>
      <form className="grid w-full gap-3" noValidate onSubmit={(event) => void submit(event)}>
        <label className="signin-field text-left">
          <span>{t('make.name')}</span>
          <Input autoComplete="off" autoFocus className="w-full" onChange={(event) => setName(event.target.value)}
            placeholder={t('make.example')} value={name} />
        </label>
        {error ? <p className="signin-alert" role="alert">{error}</p> : null}
        <button className="signin-cta signin-cta-primary" disabled={createFamily.isPending} type="submit">
          {createFamily.isPending ? t('make.creating') : t('make.create')}
        </button>
        <button className="signin-cta signin-cta-secondary" disabled={createFamily.isPending}
          onClick={() => void logout().then(() => redirect('/login'))} type="button">
          {t('make.signOut')}
        </button>
      </form>
    </SignInSurface>
  )
}

const WorkTeamChoice = () => {
  const { t: tShell } = useTranslation('shell')
  const { t: tAuth } = useTranslation('auth')
  const { logout } = useAuthSession()
  const redirect = useRedirect()
  return (
    <SignInSurface logo={<LoginLogo />} productName="Nessie" signInLabel={tAuth('surface.signInRegion')}
      title={tShell('tenantPortal.noTeamHere')}>
      <div className="grid w-full gap-3">
        <button className="signin-cta signin-cta-primary" onClick={() => redirect(`/login?intent=${TEAM_CHOOSER_INTENT}`)}
          type="button">
          {tShell('tenantPortal.chooseOrCreateTeam')}
        </button>
        <button className="signin-cta signin-cta-secondary" onClick={() => void logout().then(() => redirect('/login'))}
          type="button">
          {tShell('tenantPortal.signOut')}
        </button>
      </div>
    </SignInSurface>
  )
}
