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
import { nativeTeamInterface } from '../../lib/native-shell'
import { useRedirect } from '../../navigation/redirect'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { FamilyLoginLogo, LoginLogo } from './LoginLogo'

/**
 * The two sign-in steps that decide where a person starts
 * (docs/plans/2026-11-17-family-teams/overview.md, "Sign-up and the family site").
 *
 * - `family`: back from the provider after the family website's sign-up. A
 *   person who already has a family opens it; anybody else gets one, named
 *   as they told the website, and opens its setup with their answers.
 * - `use`: a person signing in for the first time, with no intent, is asked
 *   "What will you use Nessie for?" before they are taken anywhere.
 */
export const FamilyEntryStep = ({ step }: { step: 'family' | 'use' }) => {
  const { t } = useTranslation('auth')
  const { t: tShell } = useTranslation('shell')
  const { t: tFamily } = useTranslation('family-sign-in')
  const { me } = useAuthSession()
  const location = useLocation()
  // A link opened now carries its answers (never launched); a return from the provider carries none.
  const [answers] = useState(() => readFamilySignUpAnswers(location.search) ?? readKeptFamilySignUpAnswers())
  const hasFamily = Boolean(me?.uoaTeams?.some((team) => team.interface === 'family'))
  // A family is made without asking only after a sign-in this tab launched;
  // somebody already signed in who opens a sign-up link confirms its name first.
  const opening = step === 'family' && (hasFamily || Boolean(answers?.launched))
  const confirming = step === 'family' && !opening
  const installedFamily = nativeTeamInterface() === 'family'
  return (
    <SignInSurface
      logo={installedFamily ? <FamilyLoginLogo name={tFamily('brand')} /> : <LoginLogo />}
      productName={installedFamily ? '' : 'Nessie'}
      signInLabel={t('surface.signInRegion')}
      title={opening ? t('entry.openingFamily') : confirming ? tShell('teams.createFamilyTitle') : t('entry.useTitle')}
      lede={step === 'use' ? t('entry.useLede') : undefined}
    >
      {opening ? <FamilyOpening />
        : <NessieUseChoice initialName={answers?.name ?? ''} startWithFamily={confirming} familyOnly={installedFamily} />}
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
    const existing = me.uoaTeams?.find((team) => team.interface === 'family')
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

/** Family or work. Choosing work goes on as any sign-in does; choosing family asks its name. */
const NessieUseChoice = ({ initialName = '', startWithFamily = false, familyOnly = false }: {
  initialName?: string
  startWithFamily?: boolean
  familyOnly?: boolean
}) => {
  const { t } = useTranslation('auth')
  const { t: tAccount } = useTranslation('accountMenu')
  const { logout } = useAuthSession()
  const redirect = useRedirect()
  const createFamily = useCreateFamily()
  const region = useDetectedBillingRegion()
  const [choice, setChoice] = useState<'family' | null>(startWithFamily ? 'family' : null)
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

  if (choice === 'family') return (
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
      {familyOnly ? <button className="signin-cta signin-cta-secondary" disabled={createFamily.isPending}
        onClick={() => void logout().then((outcome) => redirect(outcome === 'switched' ? '/' : '/login'))} type="button">
        {tAccount('overhaul.signOut')}
      </button> : <button className="signin-cta signin-cta-secondary" disabled={createFamily.isPending}
        onClick={() => { setChoice(null); setError(null) }} type="button">
        {t('entry.back')}
      </button>}
    </form>
  )
  return (
    <div className="grid w-full gap-3">
      <button className="signin-cta signin-cta-secondary signin-choice" onClick={() => setChoice('family')} type="button">
        <span className="grid text-left">
          <strong>{t('entry.family')}</strong>
          <span className="signin-note">{t('entry.familyDetail')}</span>
        </span>
      </button>
      <button className="signin-cta signin-cta-secondary signin-choice" onClick={() => redirect('/channels')} type="button">
        <span className="grid text-left">
          <strong>{t('entry.work')}</strong>
          <span className="signin-note">{t('entry.workDetail')}</span>
        </span>
      </button>
    </div>
  )
}
