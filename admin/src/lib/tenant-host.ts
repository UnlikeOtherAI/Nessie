import { createApiClient } from '@nessie/client-core'
import type { InterfaceApp, OrganizationTheme } from '@nessie/schemas'
import { getBaseUrl } from './api-client'

export type TenantOrganisation = {
  externalOrgId: string
  name: string
  slug: string
  iconUrl: string | null
  /**
   * The organisation's own palette, so a tenant address paints in their
   * colours before anybody signs in.
   *
   * The deliberate exception to "the sign-in screen is instance state, not
   * tenant state" (docs/done/2026-09-05-organisation-custom-theme.md §4.3):
   * that rule holds because the shared login cannot know whose visitor it has,
   * and one tenant must not choose it for the rest. A tenant hostname knows,
   * and reaches only itself.
   */
  theme: OrganizationTheme | null
}

export type TenantTeam = {
  externalOrgId: string
  externalTeamId: string
}

export type TenantHost =
  | {
      kind: null
      teamHostBaseDomain?: string
      signInOrigin?: string | null
      /**
       * Present on an interface's own address (the family address): which
       * interface lives here and the folder the app is served from. Sign-in
       * happens on this origin itself (`signInOrigin`).
       */
      interfaceApp?: InterfaceApp
    }
  | {
      /** `organisation` is a tenant's portal; `team` is a team inside one. */
      kind: 'organisation' | 'team'
      teamHostBaseDomain?: string
      organisation: TenantOrganisation
      nativeShellOrigin?: string | null
      /**
       * The product's canonical origin, which holds the registered sign-in
       * redirect. A tenant host is never a registered OAuth redirect target —
       * UOA matches redirect URLs byte-for-byte and tenant hostnames are made
       * at runtime — so a sign-in asks for that origin's redirect and is
       * returned here by UOA itself when it can finish on the team's address.
       * A visitor this address does not sign in itself is handed off there.
       */
      signInOrigin: string | null
    }

export const resolveTenantHost = (hostname: string): Promise<TenantHost> =>
  createApiClient({ baseUrl: getBaseUrl(), token: null })
    .get<TenantHost>(`/api/hosts/resolve?host=${encodeURIComponent(hostname)}`)
