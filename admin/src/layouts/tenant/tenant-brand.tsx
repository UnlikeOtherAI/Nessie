import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SignInSurface } from '@nessie/sign-in-surface'
import { SignInHeadline } from '../../components/primitives/SignInHeadline'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import type { TenantOrganisation } from '../../facades/team/tenant-host'
import { ADD_ACCOUNT_LOGIN_PATH } from '../../lib/signed-in-accounts'
import { TEAM_CHOOSER_INTENT, TENANT_RETURN_PARAM } from '../../lib/tenant-return'

/** The tenant keeps its own identity on the shared slogan-style sign-in template. */

/**
 * Send somebody to sign in, and bring them back to the address they opened.
 *
 * Sign-in cannot happen on the tenant hostname itself: UOA matches OAuth
 * redirect URLs byte-for-byte and tenant hostnames are created at runtime, so
 * they can never be registered targets. The visitor goes to the product's
 * canonical origin and returns here afterwards, which is why `return` carries
 * the full current URL rather than just a path.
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
 * The way out of a wait on a known tenant's address: its sign-in, which the
 * waiting card offers once the wait has run long. Nothing off a tenant
 * address (`signInOrigin` undefined), and nothing while an arriving entry is
 * still being redeemed. The same element between renders, as a wait's
 * actions must be.
 */
export const useTenantWaitSignIn = (signInOrigin: string | null | undefined, arriving: boolean): ReactNode =>
  useMemo(() => (signInOrigin === undefined || arriving
    ? undefined : <TenantSignInButton signInOrigin={signInOrigin} />), [arriving, signInOrigin])
