import type { Prisma, PrismaClient } from '@prisma/client'
import { buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'
import {
  resolveAgentEditAuthority,
  resolveLiveEntitlements,
  type AgentEditActor,
  type EditableAgentRow,
  type LiveEntitlements,
} from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'

/**
 * Who may do what in the skills directory (docs/standards/skills.md →
 * "Authority"): any member reads it; anyone creates and imports; a custom
 * skill is edited or removed by its creator and by organisation owners and
 * admins; a curated skill is read-only. Switching a skill on for an agent is
 * whoever may edit that agent, and for the Personal Assistant an organisation
 * owner or admin.
 */

export class SkillError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 403,
    public readonly field?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'SkillError'
  }
}

export type SkillViewer = {
  actor: AgentEditActor
  entitlements: LiveEntitlements
  /** Owner or admin of the organisation, from the live membership. */
  isOrganizationAdmin: boolean
  /** The agents this person may see: their own reach, plus every Nessie-managed agent. */
  agentWhere: Prisma.AgentWhereInput
}

export const resolveSkillViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  context: AuthorizedActionContext,
): Promise<SkillViewer> => {
  if (context.actor.actorType !== 'user') {
    throw new SkillError('SKILL_HUMAN_REQUIRED', 'The skills directory is read and changed by a signed-in person.')
  }
  const actor: AgentEditActor = {
    organizationId: context.tenant.organizationId,
    userId: context.actor.actorId,
    ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
  }
  const entitlements = await resolveLiveEntitlements(prisma, actor)
  if (entitlements.kind === 'denied') {
    throw new SkillError('SKILL_ACCESS_DENIED', 'Your organisation access could not be verified.')
  }
  const membership = entitlements.kind === 'local' ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: actor.organizationId, userId: actor.userId } },
    select: { deactivatedAt: true, role: true },
  }) : null
  if (entitlements.kind === 'local' && (!membership || membership.deactivatedAt)) {
    throw new SkillError('SKILL_ACCESS_DENIED', 'Your organisation membership is inactive.')
  }
  const role = entitlements.kind === 'uoa' ? entitlements.organizationRole : membership!.role
  const isOrganizationAdmin = isAdminRole(role)
  const scope = { ...actor, uoaMembershipVerified: entitlements.kind === 'uoa' }
  const agentWhere: Prisma.AgentWhereInput = {
    organizationId: actor.organizationId,
    deletedAt: null,
    OR: [
      { systemManaged: true },
      { AND: [isOrganizationAdmin ? buildAgentVisibilityWhere(scope) : buildVisibleAgentWhere(scope)] },
    ],
  }
  return { actor, entitlements, isOrganizationAdmin, agentWhere }
}

export type SkillAuthorityRow = {
  kind: 'curated' | 'custom'
  archivedAt: Date | null
  createdByActorType: string
  createdByActorId: string
}

export const canEditSkill = (viewer: SkillViewer, skill: SkillAuthorityRow): boolean =>
  skill.kind === 'custom' && skill.archivedAt === null && (
    viewer.isOrganizationAdmin
    || (skill.createdByActorType === 'user' && skill.createdByActorId === viewer.actor.userId)
  )

export const assertCanEditSkill = (viewer: SkillViewer, skill: SkillAuthorityRow): void => {
  if (skill.kind === 'curated') {
    throw new SkillError('SKILL_READ_ONLY', 'This skill is provided by Nessie and cannot be changed.')
  }
  if (skill.archivedAt) throw new SkillError('SKILL_ARCHIVED', 'This skill was removed.', 409)
  if (!canEditSkill(viewer, skill)) {
    throw new SkillError(
      'SKILL_EDIT_FORBIDDEN',
      'Only the person who created this skill, or an organisation owner or admin, can change it.',
    )
  }
}

export type AgentSkillSwitchAuthority = {
  canSwitch: boolean
  /** Who may switch, as the Access tab words it when the reader may not. */
  authority: 'editors' | 'owners_and_admins' | 'nobody'
  refusal: string | null
}

/**
 * Whoever may edit the agent may switch its skills; the Personal Assistant's
 * take an organisation owner or admin; another Nessie-managed agent's are
 * read-only. A skill widens nothing, so no protected-key gate applies.
 */
export const resolveAgentSkillSwitchAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: SkillViewer,
  agent: EditableAgentRow & { agentKind: string },
): Promise<AgentSkillSwitchAuthority> => {
  if (agent.systemManaged) {
    if (agent.agentKind === 'personal_assistant') {
      return {
        authority: 'owners_and_admins',
        canSwitch: viewer.isOrganizationAdmin,
        refusal: viewer.isOrganizationAdmin
          ? null
          : 'Only organisation owners and admins can switch the Personal Assistant’s skills.',
      }
    }
    return { authority: 'nobody', canSwitch: false, refusal: 'Nessie manages this agent’s skills.' }
  }
  const authority = await resolveAgentEditAuthority(prisma, viewer.actor, agent, viewer.entitlements)
  return { authority: 'editors', canSwitch: authority.canEdit, refusal: authority.refusal?.message ?? null }
}
