import { SkeletonBlock } from '../components/primitives/Skeleton'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../components/primitives/icons'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { SsoIntentSchema } from '@nessie/schemas'
import { SignInSurface } from '@nessie/sign-in-surface'
import { SignInHeadline } from '../components/primitives/SignInHeadline'
import { useRedirect } from '../navigation/redirect'
import { useConsumedIntents } from '../navigation/intent'
import { signInContinuationOf } from '../lib/sign-in-continuation'
import { Input } from '../components/shared/FormControls'
import { fieldErrorAria, renderFieldError } from '../components/shared/FormFieldError'
import { LoginSessionImportButton } from '../components/shared/LoginSessionImportButton'
import { useAuthProviders } from '../facades/auth/hooks'
import { useEnterpriseBrowserEntry } from '../facades/auth/enterprise-browser-entry'
import { startAddAccount, startExternalSignIn } from '../lib/external-auth'
import { desktopPlatform, isDesktopApp } from '../lib/desktop'
import { isReactNativeWebView, nativeTeamInterface } from '../lib/native-shell'
import { loadStoredAccountSlot } from '../lib/storage'
import { clearPendingExternalAuth } from '../lib/pkce'
import { subscribeToNativeExternalAuthResults } from '../lib/native-external-auth'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useTheme } from '../providers/ThemeProvider'
import { isAccountBlockedReason, type AccountBlockedReason, type SignedOutReason } from '../providers/session-startup'
import { LoginFooterLinks, LoginLanguageControl } from './login/LoginFooter'
import { useSignedInAside } from './login/SignedInAside'
import { TEAM_CHOOSER_INTENT } from '../lib/tenant-return'
import { chatMessageEntryPath, readChatMessageTarget } from '../lib/chat-message-link'
import { invitationReturnPath, readInvitationTarget } from '../lib/invitation-return'
import {
  CHOOSE_USE_INTENT, FAMILY_SIGN_UP_INTENT, FAMILY_SIGN_UP_PATH, keepFamilySignUpAnswers, markFamilySignUpLaunched,
  readFamilySignUpAnswers,
} from '../lib/family-sign-up'
import { FamilyEntryStep } from './login/FamilyEntrySteps'
import { FamilyLoginLogo, LoginLogo } from './login/LoginLogo'
import { FamilySignInHeadline } from './login/FamilySignInHeadline'
import { useSignInBrand } from './login/sign-in-brand'
import { interfaceLanguages } from '../i18n/interface-languages'

const LOCAL_DEMO_EMAIL = 'owner@example.com'
const LOCAL_DEMO_PASSWORD = 'Password123!'

/**
 * `/login?launch=sso` is the public landing's sign-in link. The login screen
 * lets a person choose a language before they continue to the SSO provider.
 * Its launch hint is consumed here so a reload lands on the ordinary screen.
 */
export const SSO_LAUNCH_PARAM = 'launch'
export const SSO_LAUNCH_VALUE = 'sso'

/**
 * `/login?intent=add-account` is the avatar menu's "+" when a single SSO
 * provider cannot simply be opened: several providers, or a local install's
 * password. Signed in, the screen then signs another account in beside the
 * current one; signed out, the intent means nothing and it is an ordinary
 * sign-in (which never replaces an account either).
 */
const ADD_ACCOUNT_INTENT = 'add-account'
const LOGIN_ENTRY_INTENTS = ['launch', 'sso_intent'] as const
const hasAddAccountIntent = (search: string): boolean =>
  new URLSearchParams(search).get('intent') === ADD_ACCOUNT_INTENT

export const LoginPage = () => {
  const { t } = useTranslation('auth')
  const { t: tCommon } = useTranslation('common')
  const navigate = useOpenRoute()
  const location = useLocation()
  const entryIntent = useConsumedIntents(LOGIN_ENTRY_INTENTS)
  const [cancelledEntry, setCancelledEntry] = useState<number | null>(null)
  const rawSsoIntent = entryIntent.serial === cancelledEntry ? null : entryIntent.values.sso_intent
  const parsedIntent = rawSsoIntent === null ? null : SsoIntentSchema.safeParse(rawSsoIntent)
  const ssoIntent = parsedIntent?.success ? parsedIntent.data : undefined
  const intentInvalid = parsedIntent !== null && !parsedIntent.success
  const enterpriseEntry = rawSsoIntent !== null || entryIntent.pending
  const nativeEnterpriseEntry = enterpriseEntry && (isDesktopApp() || isReactNativeWebView())
  const browserEntry = useEnterpriseBrowserEntry()
  const redirect = useRedirect()
  const { addAccount, devLogin, login, me, sessionState, signedOutReason } = useAuthSession()
  const addingAccount = sessionState === 'authenticated' && hasAddAccountIntent(location.search)
  const choosingTeam = new URLSearchParams(location.search).get('intent') === TEAM_CHOOSER_INTENT
  // The family website's sign-up, and a new person's "family or work" question
  // (login/FamilyEntrySteps.tsx). Signed in, each replaces the usual redirect.
  const appInterface = nativeTeamInterface()
  const familySignUp = appInterface !== 'work'
    && new URLSearchParams(location.search).get('intent') === FAMILY_SIGN_UP_INTENT
  const choosingUse = appInterface === null && new URLSearchParams(location.search).get('intent') === CHOOSE_USE_INTENT
  const entryStep = sessionState === 'authenticated' && !addingAccount
    ? familySignUp ? 'family' as const : choosingUse ? 'use' as const : null : null
  const chat = readChatMessageTarget(location.search)
  const invitation = chat ?? readInvitationTarget(location.search)
  // A program's sign-in link that sent a signed-out person here; signing in
  // returns them to its decision rather than to the home screen.
  const continuation = signInContinuationOf(location.state)
  const afterSignIn = chat ? chatMessageEntryPath(chat)
    : invitation ? invitationReturnPath(invitation) : continuation ?? '/channels'
  // Only genuine account/organisation blocks explain why this account cannot
  // enter and offer the provider's account chooser; routine expired or
  // signed-out sessions land cleanly on the sign-in screen.
  const blockedReason: AccountBlockedReason | null = isAccountBlockedReason(signedOutReason)
    ? signedOutReason : null
  const refused = blockedReason !== null
  const { signInTheme } = useTheme()
  const {
    data: providers = [],
    error: providersError,
    isPending: providersPending,
    refetch: refetchProviders,
  } = useAuthProviders()
  // Read at launch, so the launcher does not change identity with every providers render.
  const providersRef = useRef(providers)
  providersRef.current = providers
  // Pre-filled dev credentials for convenience (local mode only).
  // Adding an account is for somebody else's credentials, never the demo owner's.
  const [email, setEmail] = useState(() => hasAddAccountIntent(location.search) ? '' : LOCAL_DEMO_EMAIL)
  const [password, setPassword] = useState(
    () => hasAddAccountIntent(location.search) ? '' : LOCAL_DEMO_PASSWORD,
  )
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const showWindowsSessionImport = sessionState === 'unauthenticated'
    && desktopPlatform() === 'linux'
  // Someone already inside the desktop or mobile shell has the app. That app is
  // a store release, so it carries no beta label either: App Review reads one
  // on the first screen as an unfinished app (guideline 2.2).
  const insideAppShell = isDesktopApp() || isReactNativeWebView()
  const showDownloads = !insideAppShell
  // The family address is Nessie Family's doorway (login/sign-in-brand.ts):
  // its logo, welcome lines and two languages, and no work team's address.
  const family = useSignInBrand() === 'family'
  const { t: tFamily } = useTranslation('family-sign-in', { useSuspense: false })
  // Already signed in somewhere on this browser: the teams to go back to, or
  // the accounts to continue as. An organisation's link, an invitation and a
  // team choice each name their own destination, so they list nothing else.
  const aside = useSignedInAside({
    accountsEnabled: sessionState === 'unauthenticated' && !enterpriseEntry,
    // The ended sign-in's slot is kept beside the cleared bearer.
    hiddenSlot: refused ? loadStoredAccountSlot() : undefined,
    teamsEnabled: !family && !insideAppShell && !enterpriseEntry && !refused && !invitation && !choosingTeam,
  })

  // The API only advertises a `local-bootstrap` provider when running in local
  // mode. Internal email/password + dev login are therefore local-only; in
  // hosted/self-hosted production the sole sign-in path is SSO.
  const localModeEnabled = providers.some((provider) => provider.type === 'local-bootstrap')
  const ssoProviders = providers.filter(
    (provider) => provider.enabled && provider.type !== 'local-bootstrap',
  )

  // After a refusal the provider shows its account chooser, so "sign in with a
  // different account" is one the person can actually pick.
  const beginSsoSignIn = useCallback(
    (providerId: string): Promise<void> => familySignUp
      // Back to this screen on this origin: the answers wait in its storage.
      ? (markFamilySignUpLaunched(), startExternalSignIn(providerId, signInTheme, { returnPath: FAMILY_SIGN_UP_PATH }))
      : ssoIntent
      ? startExternalSignIn(providerId, signInTheme, {
        ssoIntent, ...(addingAccount ? { addAccount: true } : {}),
        ...(continuation ? { returnPath: continuation } : {}),
      })
      : invitation
      ? startExternalSignIn(providerId, signInTheme, {
        organizationId: invitation.organizationId, teamHint: invitation.teamId, returnPath: afterSignIn,
      })
      : addingAccount || refused
      ? startAddAccount({ providerId, theme: signInTheme })
      : startExternalSignIn(providerId, signInTheme, continuation ? { returnPath: continuation }
        // An ordinary sign-in may finish on the team's own address when the provider offers it.
        : { teamSignIn: providersRef.current.find((provider) => provider.providerId === providerId)?.teamSignIn }),
    [addingAccount, afterSignIn, continuation, familySignUp, invitation, refused, signInTheme, ssoIntent],
  )

  // What the family website asked, kept for this tab across the provider's round trip.
  useEffect(() => {
    const answers = readFamilySignUpAnswers(location.search)
    if (answers) keepFamilySignUpAnswers(answers)
  }, [location.search])

  useEffect(() => {
    if (sessionState === 'authenticated' && !addingAccount && !enterpriseEntry && !choosingTeam && !entryStep) {
      redirect(afterSignIn)
    }
  }, [addingAccount, afterSignIn, choosingTeam, enterpriseEntry, entryStep, redirect, sessionState])

  // Native cancel/failure results settle this screen's submitting state; the
  // successful callback URL continues through the always-mounted external-auth
  // provider instead.
  useEffect(() => {
    if (sessionState !== 'unauthenticated' || !isReactNativeWebView()) {
      return undefined
    }

    return subscribeToNativeExternalAuthResults(window, {
      clearPendingAuth: clearPendingExternalAuth,
      setError,
      setSubmitting: setIsSubmitting,
    })
  }, [sessionState])

  useEffect(() => {
    // A web SSO launch leaves this document for the provider. If the browser
    // restores it from its back/forward cache, its old React state still says
    // "Signing in" and the pending PKCE record would otherwise trap the
    // person between the app and the provider. Returning with Back is an
    // explicit cancellation, not a request to launch again.
    if (isDesktopApp() || isReactNativeWebView()) return undefined

    const cancelReturnedWebSignIn = (event: PageTransitionEvent): void => {
      if (!event.persisted) return
      clearPendingExternalAuth()
      setError(null)
      setIsSubmitting(false)
    }

    window.addEventListener('pageshow', cancelReturnedWebSignIn)
    return () => window.removeEventListener('pageshow', cancelReturnedWebSignIn)
  }, [])

  if (entryStep) return <FamilyEntryStep step={entryStep} />
  if (sessionState === 'authenticated' && !addingAccount && !enterpriseEntry && !choosingTeam) {
    return <Navigate to={afterSignIn} replace />
  }

  if (sessionState === 'bootstrap') {
    return <Navigate to="/bootstrap" replace />
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const emailInput = event.currentTarget.elements.namedItem('email') as HTMLInputElement | null
    const nextErrors = {
      ...(!email.trim() ? { email: tCommon('required') }
        : emailInput?.validity.typeMismatch ? { email: tCommon('forms.invalidEmail') } : {}),
      ...(!password ? { password: tCommon('required') } : {}),
    }
    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    setError(null)
    setIsSubmitting(true)

    try {
      if (addingAccount) await addAccount({ email, password })
      else await login({ email, password })
      void navigate(addingAccount ? '/channels' : afterSignIn, { replace: true })
    } catch (submitError) {
      setError(submitError instanceof ApiClientError && submitError.code === 'INVALID_CREDENTIALS'
        ? t('login.invalidCredentials') : t('login.loginFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDevLogin = async (): Promise<void> => {
    setError(null)
    setIsSubmitting(true)

    try {
      await devLogin()
      void navigate(afterSignIn, { replace: true })
    } catch {
      setError(t('login.devLoginFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleProviderSignIn = async (providerId: string): Promise<void> => {
    if (intentInvalid || nativeEnterpriseEntry || entryIntent.pending) return
    setError(null)
    setIsSubmitting(true)

    try {
      await beginSsoSignIn(providerId)
    } catch {
      setError(t('login.signInFailed'))
    } finally {
      // The native shell resolves after it has posted the launch request to
      // ASWebAuthenticationSession. The callback exchange happens later, so
      // this button must not claim it is still submitting in the meantime.
      if (isReactNativeWebView()) setIsSubmitting(false)
    }
  }

  const cancelProviderSignIn = (): void => {
    clearPendingExternalAuth()
    setError(null)
    setIsSubmitting(false)
    setCancelledEntry(entryIntent.serial)
  }

  // A session that ended under somebody who was using it says why, and the
  // person presses Sign in themselves: nothing here launches the provider.
  // `access-unverified` is the one that is not an account block — UnlikeOtherAI
  // could not confirm the person's access, as after a team role change — so it
  // is explained but keeps the ordinary sign-in. A signed-out device is
  // self-explanatory and stays silent.
  const signedOutNotes: Partial<Record<SignedOutReason, string>> = {
    'access-deactivated': t('login.accessDeactivated'),
    'access-unverified': t('login.accessUnverified'),
    'membership-ended': t('login.membershipEnded'),
  }
  const signedOutNote = signedOutReason ? signedOutNotes[signedOutReason] : undefined

  return (
    <>
      <SignInSurface
        aside={aside}
        footerLabel={t('footer.label')}
        // The mobile shell opens no outside page, so it has no link to offer.
        // The links are the work app's download and documentation.
        footerLinks={isReactNativeWebView() || family ? undefined : <LoginFooterLinks showDownloads={showDownloads} />}
        languageControl={<LoginLanguageControl languages={family ? interfaceLanguages('family') : undefined} />}
        logo={family ? <FamilyLoginLogo name={tFamily('brand', { defaultValue: 'Nessie Family' })} /> : <LoginLogo />}
        productName={family ? '' : 'Nessie'}
        // The session import below floats in the bottom-right corner, over the
        // footer's band: the footer ends before it, in a browser and in a shell.
        reserveCornerControl={!enterpriseEntry}
        reserveWindowControls={isDesktopApp()}
        signInLabel={t('surface.signInRegion')}
        title={addingAccount ? t('accounts.addTitle') : family ? <FamilySignInHeadline /> : <SignInHeadline />}
        lede={addingAccount && me ? t('accounts.addLede', { email: me.user.email }) : undefined}
      >
        {signedOutNote ? <p className="signin-notice mb-4" role="status">{signedOutNote}</p> : null}
        {enterpriseEntry && <p className="signin-notice mb-4" role={intentInvalid ? 'alert' : 'status'}>
          {t(intentInvalid ? 'sso.invalidLink' : nativeEnterpriseEntry ? 'sso.browserRequired' : 'sso.continue')}
        </p>}
        {nativeEnterpriseEntry && ssoIntent && <button className="signin-cta signin-cta-primary"
          disabled={browserEntry.isPending} onClick={() => browserEntry.mutate(ssoIntent)} type="button">
          {t(browserEntry.isPending ? 'sso.browserOpening' : 'sso.browserContinue')}
        </button>}
        {browserEntry.isError && <p className="signin-alert" role="alert">{t('sso.browserFailed')}</p>}
        {(intentInvalid || nativeEnterpriseEntry) && <button className="signin-cta signin-cta-secondary"
          disabled={browserEntry.isPending} onClick={cancelProviderSignIn} type="button">{t('login.cancelSignIn')}</button>}
        {enterpriseEntry && !providersPending && !providersError && !ssoProviders.some((provider) => provider.type === 'uoa')
          ? <p className="signin-alert" role="alert">{t('sso.providerUnavailable')}</p> : null}
        {ssoProviders.length > 0 ? (
          ssoProviders.filter((provider) => !intentInvalid && !nativeEnterpriseEntry
            && (!enterpriseEntry || provider.type === 'uoa')).map((provider) => (
            <button
              className="signin-cta signin-cta-primary"
              disabled={isSubmitting || entryIntent.pending || intentInvalid || nativeEnterpriseEntry}
              key={provider.providerId}
              onClick={() => void handleProviderSignIn(provider.providerId)}
              type="button"
            >
              {isSubmitting ? t('login.signingIn')
                : ssoProviders.length === 1 && provider.type === 'uoa' && !enterpriseEntry && !addingAccount
                  ? t('login.getIn') : provider.label}
              <Icon className="signin-cta-icon" name="arrowRight" size="sm" />
            </button>
          ))
        ) : providersError ? (
          <div className="grid gap-3" role="alert">
            <p className="signin-alert">
              {t('login.loadOptionsFailed')}
            </p>
            <button
              className="signin-cta signin-cta-secondary"
              disabled={isSubmitting}
              onClick={() => void refetchProviders()}
              type="button"
            >
              {t('login.retryOptions')}
            </button>
          </div>
        ) : providersPending ? (
          <div aria-label={t('login.loadingOptions')} role="status"><SkeletonBlock className="h-12 w-full" /></div>
        ) : <p className="signin-note">{t('login.noProviders')}</p>}
        {error ? <p className="signin-alert" role="alert">{error}</p> : null}
        {isSubmitting ? (
          <p className="signin-note">
            <button className="signin-link" onClick={cancelProviderSignIn} type="button">
              {t('login.cancelSignIn')}
            </button>
          </p>
        ) : null}
        {addingAccount && !isSubmitting ? (
          <p className="signin-note">
            <Link className="signin-link" replace to="/channels">
              {t('accounts.backToCurrent', { email: me?.user.email ?? '' })}
            </Link>
          </p>
        ) : null}

        {showWindowsSessionImport && !enterpriseEntry ? (
          <div className="signin-section">
            <p className="signin-note">
              {t('login.windowsSessionNote')}
            </p>
            <LoginSessionImportButton
              label={t('login.useWindowsSession')}
              variant="inline"
            />
          </div>
        ) : null}

        {localModeEnabled && !enterpriseEntry ? (
          <form className="signin-section" noValidate onSubmit={handleSubmit}>
            <p className="signin-section-title">{t('login.localDevelopment')}</p>
            <label className="signin-field">
              <span>{t('login.email')}</span>
              <Input
                {...fieldErrorAria('local-login-email', fieldErrors.email)}
                autoComplete="username"
                id="local-login-email"
                name="email"
                onChange={(event) => {
                  setEmail(event.target.value)
                  setFieldErrors((current) => ({ ...current, email: undefined }))
                }}
                required
                type="email"
                value={email}
              />
              {renderFieldError('local-login-email', fieldErrors.email)}
            </label>
            <label className="signin-field">
              <span>{t('login.password')}</span>
              <Input
                {...fieldErrorAria('local-login-password', fieldErrors.password)}
                autoComplete="current-password"
                id="local-login-password"
                onChange={(event) => {
                  setPassword(event.target.value)
                  setFieldErrors((current) => ({ ...current, password: undefined }))
                }}
                required
                type="password"
                value={password}
              />
              {renderFieldError('local-login-password', fieldErrors.password)}
            </label>
            <button className="signin-cta signin-cta-primary" disabled={isSubmitting} type="submit">
              {isSubmitting ? t('login.signingIn') : t('login.signIn')}
            </button>
            {addingAccount ? null : (
              <button
                className="signin-cta signin-cta-secondary"
                disabled={isSubmitting}
                onClick={() => void handleDevLogin()}
                type="button"
              >
                {isSubmitting ? t('login.signingIn') : t('login.devLogin')}
              </button>
            )}
          </form>
        ) : null}
      </SignInSurface>

      {!enterpriseEntry ? <LoginSessionImportButton /> : null}
    </>
  )
}
