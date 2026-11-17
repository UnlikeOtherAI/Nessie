import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { teamProvisioningKeys } from './keys'
import { createApiClient } from '../../lib/api-client'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { useTranslation } from 'react-i18next'
import { isLanguage } from '../../i18n/languages'
import {
  BILLING_ORGANIZATION_CREATED_PATH, BILLING_REGION_UNSET_PATH, postBillingRegion, type BillingRegionV1,
} from '../billing/region'
import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'

/**
 * Creating an organisation or a team without leaving Nessie.
 *
 * Both mutations do the same three things in the same order — ask UOA to
 * create, switch onto what UOA answered, land in the new team — because
 * the second step is what materializes the local mirror. An
 * organisation also has its billing region set between the switch and the
 * landing, as its new owner (docs/standards/customer-billing.md).
 *
 * The switch is the ordinary silent one the rail already uses, and it carries
 * the rail's recovery too, because UOA refuses it for most sessions: a
 * refresh family that carries its own assurance may not move that proof onto
 * another organisation, so the team-switch grant answers `403
 * INTERACTION_REQUIRED` without consuming anything and expects the product to
 * restart target-bound authorization instead. Without that fallback the
 * organisation UOA had already created was unreachable, and the dialog
 * reported "You do not have permission to do that" for work that had in fact
 * succeeded.
 */

export type ProvisionedTeam = {
  externalOrgId: string
  externalTeamId: string
}

/**
 * A key identifying one creation *intent*, minted per attempt and reused on
 * every retry of it. The server records it, so a retry after an ambiguous
 * failure returns the organisation the first attempt made rather than founding
 * a second one.
 */
export const newIdempotencyKey = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`

type CreateInput = {
  name: string
  slug?: string
  idempotencyKey: string
  /** A team only: everyone in the organisation is in it (owners and admins only). */
  organizationWide?: boolean
  /** An organisation only: its billing region, set once UOA has created it. */
  region?: BillingRegionV1
}

/**
 * How a creation flow differs from founding a work organisation: what it
 * adds to the request and where the new team opens. A family is an
 * organisation whose one team has the `family` interface; it opens on the
 * family's setup and its address is the family address, not a tenant host.
 */
// `sendsLanguage`: a new organisation's team is created with its starting set,
// whose names are written in the creator's language (the API's ledger keeps it).
type ProvisionFlow = { extraBody?: { interface: 'family' }; landingPath?: string; sendsLanguage?: boolean }

/** Why UOA will not accept an address, in UOA's own vocabulary. */
export type SlugUnavailableReason =
  | 'taken'
  | 'too_short'
  | 'too_long'
  | 'charset'
  | 'double_hyphen'
  | 'all_digits'
  | 'reserved'

export type SlugAvailability = {
  /** `null` means UOA could not be reached — unknown, not unavailable. */
  available: boolean | null
  slug?: string
  reason?: SlugUnavailableReason
}

/**
 * Whether an address is free.
 *
 * Every rule lives in UOA, which owns the labels; Nessie deliberately keeps no
 * second copy of them, so even "too short" is UOA's answer rather than a local
 * guess that could drift out of step with the authority that decides.
 */
export const useSlugAvailability = (input: {
  slug: string
  scope: 'organisation' | 'team'
  orgId?: string
  enabled: boolean
}) => {
  const apiClient = useApiClient()

  return useQuery({
    queryKey: teamProvisioningKeys.slugAvailability(input.scope, input.orgId ?? '', input.slug),
    enabled: input.enabled && input.slug.length > 0,
    // The field debounces by not asking until typing pauses; this keeps a
    // recently-answered label from being asked again on every render.
    staleTime: 30_000,
    // Hold the previous answer while the next one is in flight, so the status
    // line under the field does not blank out between keystrokes. Nothing
    // private is replayed — the answer is a yes/no about a label the person is
    // currently typing.
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: () => {
      const query = new URLSearchParams({ slug: input.slug, scope: input.scope })
      if (input.orgId) query.set('orgId', input.orgId)
      return apiClient.get<SlugAvailability>(`/api/teams/slug-available?${query.toString()}`)
    },
  })
}

const useProvisionAndSwitch = (path: string, flow: ProvisionFlow = {}) => {
  const apiClient = useApiClient()
  const landInTeam = useTeamSwitchNavigation()
  const { me, readCurrentToken, switchUoaTeam } = useAuthSession()
  const { signInTheme } = useTheme()
  const { i18n } = useTranslation()
  const language = isLanguage(i18n.language) ? i18n.language : undefined

  return useMutation({
    mutationFn: async ({ region, ...input }: CreateInput) => {
      const created = await apiClient.post<ProvisionedTeam>(path, {
        ...input, ...flow.extraBody, ...(flow.sendsLanguage && language ? { language } : {}),
      })
      const target = {
        organizationId: created.externalOrgId,
        teamId: created.externalTeamId,
      }
      // The local Organization/Team/Project/#general are born here, inside the
      // switch — never in the create call above, except for an
      // organisation-wide team, whose flag the create call writes. See the
      // route's own note.
      try {
        await switchUoaTeam(target)
      } catch (error) {
        const providerId = me?.auth.providerId
        const sourceUserId = me?.user.id
        if (
          classifyTeamSwitchFailure(error) !== 'reauthorize' || !providerId || !sourceUserId
        ) throw error
        // UOA kept the current session and asked for target-bound
        // authorization; this leaves the page, so nothing below it runs. The
        // region is therefore still unset, which is what
        // `BILLING_REGION_UNSET_PATH` exists to answer: the person arrives on
        // Credits and billing, which asks for the region and says why.
        await startTeamSwitchReauthorization({
          providerId,
          sourceUserId,
          ...(region === undefined ? {} : { successPath: BILLING_REGION_UNSET_PATH }),
          targetTeam: target,
          theme: signInTheme,
        })
        return created
      }
      // A new organisation's billing region is set as its owner, so with the
      // bearer the switch produced rather than the one this render holds. UOA
      // has created the organisation either way: a refused set rolls nothing
      // back, and the person lands on Credits and billing, which asks for the
      // region and says why, instead of in the team.
      const regionUnset = region !== undefined && !await postBillingRegion(
        createApiClient(readCurrentToken()), region).then(() => true, () => false)
      // The new team may have an address of its own, and on a tenant host the
      // current one is certainly wrong (providers/useTeamSwitchNavigation.ts).
      const billingPath = regionUnset ? BILLING_REGION_UNSET_PATH
        : flow.landingPath ?? BILLING_ORGANIZATION_CREATED_PATH
      await landInTeam(created.externalTeamId, region === undefined ? flow.landingPath : billingPath)
      return created
    },
  })
}

/** Found a new UOA organisation, owned by the signed-in person. */
export const useCreateOrganization = () =>
  useProvisionAndSwitch('/api/teams/organizations', { sendsLanguage: true })

/**
 * Make a family: an organisation with one team in the family interface. The
 * person names the family and nothing else; the organisation is never shown.
 */
export const useCreateFamily = () =>
  useProvisionAndSwitch('/api/teams/organizations', {
    extraBody: { interface: 'family' }, landingPath: FAMILY_SETUP_PATH, sendsLanguage: true,
  })

/** Add a team to the organisation the person is currently in. */
export const useCreateTeamTeam = () =>
  useProvisionAndSwitch('/api/teams/teams')
