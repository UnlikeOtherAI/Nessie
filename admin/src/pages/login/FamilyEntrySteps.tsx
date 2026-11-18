import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { SignInSurface } from '@nessie/sign-in-surface'

import { Input } from '../../components/shared/FormControls'
import { useDetectedBillingRegion } from '../../facades/billing/region'
import { newIdempotencyKey, useCreateFamily } from '../../facades/team/provisioning'
import {
  forgetFamilySignUpAnswers, readFamilySignUpAnswers, readKeptFamilySignUpAnswers,
} from '../../lib/family-sign-up'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { LoginLogo } from './LoginLogo'

/**
 * The family website's sign-up, back from the provider in the family app
 * (docs/plans/2026-11-17-family-teams/overview.md, "Sign-up and the family
 * site"). A person who already has a family opens it, the one the server
 * picked when their sign-in ended elsewhere; anybody else gets one, named as
 * they told the website, and opens its setup with their answers. The work
 * app shows no such step (docs/standards/team-hosts.md, "Two apps, one sign-in").
 */
export const FamilyEntryStep = () => {
  const { t } = useTranslation('auth')
  const { t: tFamily } = useTranslation('family-sign-in')
  const { me } = useAuthSession()
  const location = useLocation()
  // A link opened now carries its answers (never launched); a return from the provider carries none.
  const [answers] = useState(() => readFamilySignUpAnswers(location.search) ?? readKeptFamilySignUpAnswers())
  const hasFamily = Boolean(me?.uoaTeams?.some((team) => team.interface === 'family'))
  // A family is made without asking only after a sign-in this tab launched;
  // somebody already signed in who opens a sign-up link confirms its name first.
  const opening = hasFamily || Boolean(answers?.launched)
  return (
    <SignInSurface
      logo={<LoginLogo />}
      productName="Nessie"
      signInLabel={t('surface.signInRegion')}
      title={opening ? t('entry.openingFamily') : tFamily('make.title')}
    >
      {opening ? <FamilyOpening /> : <FamilyNameForm initialName={answers?.name ?? ''} />}
    </SignInSurface>
  )
}

const FamilyOpening = () => {
  const { t } = useTranslation('auth')
  const { me, switchUoaTeam } = useAuthSession()
  const createFamily = useCreateFamily()
  const landInTeam = useTeamSwitchNavigation()
  const region = useDetectedBillingRegion()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const started = useRef<number | null>(null)
  // One intent across retries, so a retry after an unclear failure never makes a second family.
  const idempotencyKey = useRef(newIdempotencyKey())

  useEffect(() => {
    if (!me || started.current === attempt) return
    started.current = attempt
    // The family the server picked for a session that has none open yet, or the one it is in.
    const existing = (me.appTeam && me.uoaTeams?.find((team) => team.organizationId === me.appTeam?.organizationId
      && team.teamId === me.appTeam?.teamId)) || me.uoaTeams?.find((team) => team.interface === 'family')
    const answers = readKeptFamilySignUpAnswers()
    const run = async (): Promise<void> => {
      if (existing) {
        // The answers were for a family that already exists.
        forgetFamilySignUpAnswers()
        if (!existing.active) await switchUoaTeam({ organizationId: existing.organizationId, teamId: existing.teamId })
        await landInTeam(existing.teamId)
        return
      }
      // The answers stay for the setup screen, which forgets them once used.
      await createFamily.mutateAsync({
        idempotencyKey: idempotencyKey.current,
        name: answers?.name || t('entry.defaultFamilyName', { name: me.user.displayName }),
        region,
      })
    }
    run().catch(() => setFailed(true))
  }, [attempt, createFamily, landInTeam, me, region, switchUoaTeam, t])

  if (!failed) return <p className="signin-note" role="status">{t('entry.openingFamilyDetail')}</p>
  return (
    <div className="grid w-full gap-3">
      <p className="signin-alert" role="alert">{t('entry.familyFailed')}</p>
      <button className="signin-cta signin-cta-primary" onClick={() => { setFailed(false); setAttempt((n) => n + 1) }}
        type="button">
        {t('entry.tryAgain')}
      </button>
    </div>
  )
}

/** The family's name, confirmed before anything is made. */
const FamilyNameForm = ({ initialName = '' }: { initialName?: string }) => {
  const { t } = useTranslation('auth')
  const createFamily = useCreateFamily()
  const region = useDetectedBillingRegion()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const idempotencyKey = useRef(newIdempotencyKey())

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (createFamily.isPending) return
    const trimmed = name.trim()
    if (!trimmed) { setError(t('entry.nameRequired')); return }
    setError(null)
    try {
      await createFamily.mutateAsync({ idempotencyKey: idempotencyKey.current, name: trimmed, region })
    } catch {
      setError(t('entry.familyFailed'))
    }
  }

  return (
    <form className="grid w-full gap-3" noValidate onSubmit={(event) => void submit(event)}>
      <label className="signin-field text-left">
        <span>{t('entry.familyName')}</span>
        <Input autoComplete="off" autoFocus className="w-full" onChange={(event) => setName(event.target.value)}
          placeholder={t('entry.familyExample')} value={name} />
      </label>
      {error ? <p className="signin-alert" role="alert">{error}</p> : null}
      <button className="signin-cta signin-cta-primary" disabled={createFamily.isPending} type="submit">
        {createFamily.isPending ? t('entry.creatingFamily') : t('entry.createFamily')}
      </button>
    </form>
  )
}
