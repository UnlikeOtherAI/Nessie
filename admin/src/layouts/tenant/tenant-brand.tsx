import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SignInSurface } from '@nessie/sign-in-surface'
import { SignInHeadline } from '../../components/primitives/SignInHeadline'
import { SkeletonBlock } from '../../components/primitives/Skeleton'
import { SignedInAccountsChooser } from '../../components/shared/SignedInAccountsChooser'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import { useSignedInAccounts } from '../../facades/auth/accounts'
import { useAuthProviders } from '../../facades/auth/hooks'
import type { TenantOrganisation } from '../../facades/team/tenant-host'
import { clearPendingExternalAuth } from '../../lib/pkce'
import { ADD_ACCOUNT_LOGIN_PATH, signedInAccountsOf } from '../../lib/signed-in-accounts'
import { startTenantEntrySignIn } from '../../lib/tenant-entry-sign-in'
import { TEAM_CHOOSER_INTENT, TENANT_RETURN_PARAM } from '../../lib/tenant-return'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'

/** The tenant keeps its own identity on the shared slogan-style sign-in template. */

/**
 * Send somebody to the shared entry to sign in, and bring them back to the
 * address they opened.
 *
 * A signed-out person's ordinary sign-in starts on the tenant's own address
 * (`TenantEntrySignIn`). This is every other way in, and what that one falls
 * back to: a registered redirect has to be on the product's canonical origin
 * (UOA matches redirect URLs byte-for-byte and tenant hostnames are created
 * at runtime), so the visitor goes there and returns here afterwards, which
 * is why `return` carries the full current URL rather than just a path.
 */
export const startTenantSignIn = (signInOrigin: string | null, returnToTenant = true, chooseTeam = false): void => {
  const target = signInOrigin?.replace(/\/+$/, '')
  // Without a configured canonical origin there is nowhere safe to send
  // somebody, so fall back to this host's own login route rather than guessing.
  if (!target) {
    window.location.href = '/login'
    return
  }
  if (!returnToTenant) {
    // This team has no address here. Let the person choose its UOA team on
    // the canonical sign-in screen rather than restoring that origin's team.
    window.location.href = `${target}${ADD_ACCOUNT_LOGIN_PATH}`
    return
  }
  const back = encodeURIComponent(window.location.href)
  const intent = chooseTeam ? `&intent=${TEAM_CHOOSER_INTENT}` : ''
  window.location.href = `${target}/login?${TENANT_RETURN_PARAM}=${back}${intent}`
}

export const TenantBrandFrame = ({
  organisation,
  children,
}: {
  organisation: TenantOrganisation
  children: ReactNode
}) => {
  const { t: authT } = useTranslation('auth')
  const fallback = <img alt="" className="signin-wordmark-mark" src="/icon-1024.png" />
  return (
    <SignInSurface productName={organisation.name} title={<SignInHeadline />}
      signInLabel={authT('surface.signInRegion')} lede={window.location.hostname}
      logo={<IdentityTile size={44}
        imageUrl={teamDirectoryImageUrl(organisation.iconUrl ?? undefined) ?? '/icon-1024.png'}
        label={organisation.name} fit="contain"
        fallback={{ kind: 'icon', icon: fallback }} />}>
      {children}
    </SignInSurface>
  )
}

export const TenantSignInButton = ({ signInOrigin, returnToTenant = true, chooseTeam = false }: {
  signInOrigin: string | null
  returnToTenant?: boolean
  chooseTeam?: boolean
}) => {
  const { t } = useTranslation('shell')
  return (
    <button
      className="signin-cta signin-cta-primary"
      onClick={() => startTenantSignIn(signInOrigin, returnToTenant, chooseTeam)}
      type="button"
    >
      {t(chooseTeam ? 'tenantPortal.chooseOrCreateTeam' : 'tenantPortal.signIn')}
    </button>
  )
}

/**
 * The way in on a tenant's own address for somebody who is signed out here.
 *
 * **A browser already signed in to this organisation is not asked to sign in
 * again.** The door lists that sign-in ("Signed in on this device") and
 * Continue carries it to this address: the same sign-in, so nothing else that
 * is open with it is signed out, and no provider or second page is involved.
 * The gate then opens the team the address names, or, on an organisation's own
 * address, that person's teams there to choose from. Another account is one
 * press away, and opens the provider's account chooser.
 *
 * **Otherwise Sign in opens the provider itself**, told which organisation the
 * address belongs to and which team its path names, and its code comes back to
 * that team's address. The shared entry is not shown in between; it only asked
 * for a second press of the same decision.
 *
 * The shared entry remains the way in when this address cannot start the
 * sign-in itself (`startTenantEntrySignIn`), when the session the API refused
 * has to pick another account there, and when the launch fails.
 */
export const TenantEntrySignIn = ({ organisation, signInOrigin }: {
  organisation: TenantOrganisation
  signInOrigin: string | null
}) => {
  const { t } = useTranslation('shell')
  const { t: authT } = useTranslation('auth')
  const { signInTheme } = useTheme()
  const { sessionState, signedOutReason } = useAuthSession()
  const refused = signedOutReason !== null && signedOutReason !== 'device-signed-out'
  const startsHere = sessionState === 'unauthenticated' && !refused
  // Both are asked for while the page is read, so a press does not wait on them.
  const providers = useAuthProviders({ enabled: startsHere })
  const accounts = useSignedInAccounts({ enabled: startsHere })
  const [launching, setLaunching] = useState(false)
  // The sign-ins this browser holds that this organisation's address can be opened as.
  const here = startsHere ? signedInAccountsOf(accounts.data, organisation.externalOrgId) : []

  useEffect(() => {
    // Back from the provider restores this document as it was left, still
    // saying it is signing in. Coming back is a cancellation, as on the
    // shared entry's sign-in screen.
    const cancelReturnedSignIn = (event: PageTransitionEvent): void => {
      if (!event.persisted) return
      clearPendingExternalAuth()
      setLaunching(false)
    }
    window.addEventListener('pageshow', cancelReturnedSignIn)
    return () => window.removeEventListener('pageshow', cancelReturnedSignIn)
  }, [])

  const signIn = async (): Promise<void> => {
    if (!startsHere) { startTenantSignIn(signInOrigin); return }
    setLaunching(true)
    try {
      const [offered, held] = await Promise.all([
        providers.data ?? providers.refetch().then((read) => read.data),
        accounts.data ?? accounts.refetch().then((read) => read.data),
      ])
      // An answer that did not arrive decides nothing here; the shared entry does.
      if (offered && held && await startTenantEntrySignIn({
        chooseAccount: held.length > 0, organizationId: organisation.externalOrgId, providers: offered,
        theme: signInTheme,
      })) return
    } catch {
      // Whatever stopped this address starting it, the shared entry still can.
    }
    startTenantSignIn(signInOrigin)
  }

  // Which of the two doors this is is not known until the browser's sign-ins
  // have been read; neither is drawn first and then swapped for the other.
  if (startsHere && accounts.isPending) {
    return <div aria-label={authT('login.loadingOptions')} role="status"><SkeletonBlock className="h-12 w-full" /></div>
  }

  if (here.length > 0) {
    // Continuing is the way in; a new sign-in is the quiet alternative beneath it.
    return (
      <>
        <SignedInAccountsChooser accounts={here} onStale={() => void accounts.refetch()} />
        <p className="signin-note">
          <button className="signin-link" disabled={launching} onClick={() => void signIn()} type="button">
            {launching ? authT('login.signingIn') : authT('accounts.addTitle')}
          </button>
        </p>
      </>
    )
  }
  return (
    <button
      className="signin-cta signin-cta-primary"
      disabled={launching}
      onClick={() => void signIn()}
      type="button"
    >
      {launching ? authT('login.signingIn') : t('tenantPortal.signIn')}
    </button>
  )
}

/**
 * The way out of a wait on a known tenant's address: its sign-in, which the
 * waiting card offers once the wait has run long. Nothing off a tenant
 * address (`signInOrigin` undefined), and nothing while an arriving entry is
 * still being redeemed. The same element between renders, as a wait's
 * actions must be.
 */
export const useTenantWaitSignIn = (signInOrigin: string | null | undefined, arriving: boolean): ReactNode =>
  useMemo(() => (signInOrigin === undefined || arriving
    ? undefined : <TenantSignInButton signInOrigin={signInOrigin} />), [arriving, signInOrigin])
