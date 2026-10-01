import { freshTeamAuthority } from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import {
  ApprovalContextSchema,
  ApprovalResumeStateSchema,
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmReadinessSchema,
  DeepCrmSyncStateSchema,
  isOwnerActor,
  type AuthorizedActionContext,
  type DeepCrmReadiness,
  type DeepCrmReadinessState,
  type DeepCrmSyncHealthReason,
} from '@nessie/schemas'

import { findDeepCrmTeamInstance } from './deepcrm-sync.js'
import { mapUoaMemberRole } from './uoa-roles.js'

/**
 * Whether DeepCRM's agent tools are on for a team, and the viewer's standing
 * in it (docs/plans/2026-09-28-deepcrm-agent-tools/team-enablement.md → "The
 * products entry"). Every DeepCRM surface reads the `crm` block this builds
 * and never re-derives it, and the approval resolve check asks the same
 * standing questions here, so the card never offers a press the route refuses.
 */

export const DEEP_CRM_CRM_SETTINGS_PATH = '/comms/crm-settings' as const

export type DeepCrmTeamRole = 'owner' | 'admin' | 'member'

/**
 * Who may set a team's CRM (the Clients CRM authority save) and therefore
 * keep its DeepCRM tools in sync: an organisation owner or admin, or the
 * team's own UOA owner or admin — the live role admission read from UOA.
 */
export const canConfigureTeamCrm = (
  actor: AuthorizedActionContext,
  externalTeamId: string | null,
): boolean =>
  isAdminActor(actor)
  || ['owner', 'admin'].includes(actor.actionContext.uoaTeamRoles?.[externalTeamId ?? ''] ?? '')

/**
 * Actual owner identity remains owner. Organisation admins have admin standing,
 * while an actual UOA team owner still carries owner identity for an external
 * owner approval. A role Nessie does not model is no role at all.
 */
export const deepCrmTeamRole = (
  actor: AuthorizedActionContext,
  externalTeamId: string | null,
): DeepCrmTeamRole | null => {
  if (isOwnerActor(actor)) return 'owner'
  const mapped = mapUoaMemberRole(actor.actionContext.uoaTeamRoles?.[externalTeamId ?? ''])
  if (mapped === 'owner') return 'owner'
  if (isAdminActor(actor)) return 'admin'
  return mapped === 'admin' || mapped === 'member' ? mapped : null
}

/**
 * The person DeepCRM would act for, when this session can reach the team's
 * DeepCRM at all: a UOA identity with a credential epoch, in the team's UOA
 * organisation. The delegation is minted for the team itself and UOA re-checks
 * the person's membership there on every exchange — the Clients path's rule.
 */
export const deepCrmSessionPerson = (
  actor: AuthorizedActionContext,
  team: { externalOrgId: string | null },
): { subject: string; tokenVersion: number } | null => {
  const identity = actor.actionContext.uoaIdentity
  if (!identity || identity.tokenVersion === null || !team.externalOrgId) return null
  if (identity.organizationId !== team.externalOrgId) return null
  return { subject: identity.subject, tokenVersion: identity.tokenVersion }
}

/**
 * Why a person may not answer a `deepcrm.tool.continue` card, or null when
 * they may (approvals.md → "Who may press"). A confirmation is the person the
 * run acted for, alone; an approval is a different team admin or owner, and an
 * owner-only change needs an owner. Both need a sign-in DeepCRM accepts,
 * because the continuation is signed as whoever pressed.
 */
export type DeepCrmApproverRefusal =
  | 'APPROVER_REQUIRED'
  | 'DEEPCRM_APPROVER_MUST_DIFFER'
  | 'DEEPCRM_APPROVER_ROLE_REQUIRED'
  | 'DEEPCRM_SIGN_IN_REQUIRED'

export const deepCrmApproverRefusal = (
  approval: { context: unknown; resumeState: unknown },
  actor: AuthorizedActionContext,
): DeepCrmApproverRefusal | null => {
  const card = ApprovalContextSchema.safeParse(approval.context)
  const resume = ApprovalResumeStateSchema.safeParse(approval.resumeState)
  const deepCrm = card.success ? card.data.deepCrm : undefined
  const frozen = resume.success ? resume.data.deepCrm : undefined
  // A DeepCRM request without its blocks cannot be continued; nobody answers it.
  if (!deepCrm || !frozen) return 'DEEPCRM_APPROVER_ROLE_REQUIRED'
  if (!deepCrmSessionPerson(actor, { externalOrgId: frozen.externalOrgId })) return 'DEEPCRM_SIGN_IN_REQUIRED'
  if (deepCrm.kind === 'confirm') {
    return actor.actor.actorId === deepCrm.requesterUserId ? null : 'APPROVER_REQUIRED'
  }
  if (actor.actor.actorId === deepCrm.requesterUserId) return 'DEEPCRM_APPROVER_MUST_DIFFER'
  const role = deepCrmTeamRole(actor, frozen.externalTeamId)
  const satisfied = (deepCrm.requiredRole ?? 'admin') === 'owner'
    ? role === 'owner'
    : role === 'owner' || role === 'admin'
  return satisfied ? null : 'DEEPCRM_APPROVER_ROLE_REQUIRED'
}

/**
 * The `crm` block for one team. `available` is whether this Nessie holds a
 * DeepCRM app key and UOA signer at all. Null when the team is not the
 * organisation's.
 */
export const resolveDeepCrmReadiness = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { teamId: string; available: boolean },
): Promise<DeepCrmReadiness | null> => {
  const organizationId = actorContext.tenant.organizationId
  const original = await freshTeamAuthority()
  const team = original.scope.organizationId === organizationId && original.scope.teamId === input.teamId
    ? { externalOrgId: original.scope.externalOrganizationId, externalTeamId: original.scope.externalTeamId } : null
  if (!team) return null
  const [authority, enablement, instance] = await Promise.all([
    prisma.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: { organizationId, teamId: input.teamId } },
      select: { provider: true },
    }),
    prisma.productTeamEnablement.findUnique({
      where: {
        organizationId_teamId_productSlug: {
          organizationId, teamId: input.teamId, productSlug: DEEP_CRM_PRODUCT_SLUG,
        },
      },
      select: { enabled: true, metadata: true },
    }),
    findDeepCrmTeamInstance(prisma, { organizationId, teamId: input.teamId }),
  ])
  const stored = DeepCrmSyncStateSchema.safeParse(enablement?.metadata)
  // A projection is the team's instance, switched on, with a sync state. The
  // team that chose DeepCRM before agent tools existed has none of the three.
  const sync = stored.success && instance && enablement?.enabled ? stored.data.sync : null

  // A stored reason is a string (a newer writer may add one); the ones this
  // block says itself are `DEEP_CRM_SYNC_HEALTH_REASONS`.
  const NOT_CONFIGURED: DeepCrmSyncHealthReason = 'not_configured'
  let state: DeepCrmReadinessState
  let reason: string | null = sync?.healthReason ?? null
  if (authority?.provider !== 'deepcrm') state = 'not_selected'
  else if (!input.available) {
    state = 'unavailable'
    reason = NOT_CONFIGURED
  } else if (!sync) state = 'not_synced'
  else if (sync.health === 'needs_reauthorization') state = 'needs_reauthorization'
  else if (sync.health === 'unavailable') state = 'unavailable'
  else state = 'ready'

  return DeepCrmReadinessSchema.parse({
    state,
    toolCount: sync?.counts.tools ?? 0,
    explicitCount: sync?.counts.explicit ?? 0,
    groupCount: sync?.counts.groups ?? 0,
    lastSyncedAt: sync?.lastSyncedAt ?? null,
    health: {
      state: reason === NOT_CONFIGURED ? 'unavailable' : sync?.health ?? 'ok',
      reason,
      at: sync?.lastAttemptAt ?? null,
    },
    viewer: {
      canConfigure: canConfigureTeamCrm(actorContext, team.externalTeamId),
      role: deepCrmTeamRole(actorContext, team.externalTeamId),
      signedIn: deepCrmSessionPerson(actorContext, team) !== null,
    },
    crmSettingsPath: DEEP_CRM_CRM_SETTINGS_PATH,
  })
}

/**
 * The `deep-crm` products entry with its `crm` block, inside a team context
 * only (like `research` on `deep-water`); every other entry is unchanged.
 */
export const withDeepCrmReadiness = async <T extends { slug: string }>(
  prisma: PrismaClient,
  products: T[],
  actorContext: AuthorizedActionContext,
  input: { teamId: string | null | undefined; available: boolean },
): Promise<Array<T & { crm?: DeepCrmReadiness }>> => {
  const { teamId } = input
  if (!teamId || !products.some((product) => product.slug === DEEP_CRM_PRODUCT_SLUG)) return products
  const crm = await resolveDeepCrmReadiness(prisma, actorContext, { teamId, available: input.available })
  if (!crm) return products
  return products.map((product) => product.slug === DEEP_CRM_PRODUCT_SLUG ? { ...product, crm } : product)
}
