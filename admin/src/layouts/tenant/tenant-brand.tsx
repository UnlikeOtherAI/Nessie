import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EntryCard } from '../../components/primitives/EntryCard'
import type { TenantOrganisation } from '../../facades/team/tenant-host'
import { ADD_ACCOUNT_LOGIN_PATH } from '../../lib/signed-in-accounts'
import { TEAM_CHOOSER_INTENT, TENANT_RETURN_PARAM } from '../../lib/tenant-return'

/**
 * The tenant's own face, shared by every page served on a tenant hostname.
 *
 * The organisation portal, a team address's door and a refusal all show the
 * same thing — the customer's mark, their name, and the address the visitor
 * typed — because on those hostnames the product is not the brand; the tenant
 * is. It is the entry card (components/primitives/EntryCard.tsx), the same
 * one the wait is drawn on, so arriving at a door moves nothing. What differs
 * is only what sits underneath, so that part is a child.
 */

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
}) => (
  <EntryCard identity={{ name: organisation.name, imageUrl: organisation.iconUrl }}
    detail={window.location.hostname}>
    {children}
  </EntryCard>
)

export const TenantSignInButton = ({ signInOrigin, returnToTenant = true, chooseTeam = false }: {
  signInOrigin: string | null
  returnToTenant?: boolean
  chooseTeam?: boolean
}) => {
  const { t } = useTranslation('shell')
  return (
    <button
      className="admin-button admin-button-primary"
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
