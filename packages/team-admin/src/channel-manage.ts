import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { channelInTeamWhere, writeAuditEntryInTransaction } from '@nessie/db'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext, ChannelRecord, ChannelDecisionPolicy } from '@nessie/schemas'

import { channelTeamInclude, mapChannelRecord } from './channel-records.js'
import { isAnnouncementAdministrator } from './channel-announcement-authority.js'
import type { ChannelSlugScope } from './channel-slugs.js'
import {
  ensureChannelSlugAvailable,
  resolveChannelSlugScope,
  throwIfChannelSlugConflict,
  validateChannelLabel,
} from './channel-slugs.js'
import { canModifyChannel } from './resource-authority.js'
import { ChannelDecisionPolicyError, validateChannelDecisionPolicy } from './channel-decision-policy.js'
import { captureChannelPolicyAuthorizer, resolveChannelPolicyAuthorizer } from './channel-policy-authority.js'
import { endStandingPoliciesForChannelInTransaction } from './standing-policy-fences.js'

const announcementRefusals = {
  public_required: 'Mandatory announcements require a public channel',
  automation_attached: 'Remove agents, triggers and workflows targeting this channel before making it read-only',
  mandatory_enabled: 'Disable mandatory announcements before protecting this channel',
  confirmation_required: 'A channel with announcements requiring confirmation must remain public',
}

export class ChannelAnnouncementPolicyError extends Error {
  constructor(readonly reason: keyof typeof announcementRefusals) {
    super(announcementRefusals[reason])
    this.name = 'ChannelAnnouncementPolicyError'
  }
}

/**
 * The channel writes `canModifyChannel` gates (`resource-authority.ts`: any
 * member of the channel, or an organisation owner or admin on a public one).
 *
 * Shared by the channel/thread routes and the personal assistant's
 * `channel_update` / `channel_archive` tools: renaming or archiving a channel by
 * clicking and by asking are the same operation, down to the label chokepoint
 * and the slug-conflict translation. Only how the outcome is spoken differs, and
 * that stays at the call sites.
 */

export const updateChannel = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    /** See `ChannelModifier.teamId`. */
    teamId: string
    channelId: string
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
    label?: string
    topic?: string | null
    description?: string | null
    adminOnlyPosting?: boolean
    mandatoryAnnouncements?: boolean
    decisionPolicy?: ChannelDecisionPolicy | null
    actorContext?: AuthorizedActionContext
    /**
     * `public` or `protected` only. A DM or system surface keeps the stored
     * `private` the database CHECK constraints require, and the guard below
     * refuses to move one — a room's KIND is not an editable setting.
     */
    visibility?: 'public' | 'protected'
  },
  authorityDeps: ResolveLiveEntitlementsDeps = {},
): Promise<ChannelRecord | null> => {
  const changingAnnouncements = input.adminOnlyPosting !== undefined
    || input.mandatoryAnnouncements !== undefined
  const changingOrdinaryFields = input.label !== undefined
    || input.topic !== undefined
    || input.description !== undefined
    || input.visibility !== undefined
    || input.decisionPolicy !== undefined
  const manage = await canModifyChannel(prisma, input)
  const channel = manage?.channel ?? (changingAnnouncements
    ? await prisma.channel.findFirst({ where: { id: input.channelId,
      ...channelInTeamWhere(input.teamId, input.userId) } })
    : null)
  if (!channel || !channel.projectId || channel.organizationId !== input.organizationId || channel.deletedAt
    || (changingOrdinaryFields && !manage)) {
    return null
  }
  if (input.decisionPolicy !== undefined && channel.type !== 'standard') {
    throw new ChannelDecisionPolicyError('Decision policies are available only for standard channels')
  }
  if (changingAnnouncements) {
    const [organization, team, localTeamMember] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: input.organizationId }, select: { externalOrgId: true },
      }),
      prisma.team.findUnique({
        where: { id: channel.teamId }, select: { externalTeamId: true },
      }),
      prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: channel.teamId, userId: input.userId } },
        select: { role: true },
      }),
    ])
    if (organization?.externalOrgId && (
      input.actorContext?.actor.actorType !== 'user'
      || input.actorContext.actor.actorId !== input.userId
      || !input.actorContext.actionContext.uoaIdentity
    )) return null
    if (!isAnnouncementAdministrator({
      channelType: channel.type,
      systemChannelType: channel.systemChannelType,
      isOrganizationAdmin: input.isOrganizationAdmin === true,
      externalOrgId: organization?.externalOrgId ?? null,
      externalTeamId: team?.externalTeamId ?? null,
      uoaTeamRoles: input.actorContext?.actionContext.uoaTeamRoles,
      localTeamRole: localTeamMember?.role,
    })) return null
    if ((input.mandatoryAnnouncements ?? channel.mandatoryAnnouncements)
      && (input.visibility ?? channel.visibility) !== 'public') {
      throw new ChannelAnnouncementPolicyError('public_required')
    }
    if (input.adminOnlyPosting === true && !channel.adminOnlyPosting) {
      const [bindings, triggers, workflows] = await Promise.all([
        prisma.agentBinding.count({ where: { channelId: channel.id } }),
        prisma.agentTrigger.count({ where: { OR: [
          { targetChannelId: channel.id },
          { targetThread: { is: { channelId: channel.id } } },
        ] } }),
        prisma.workflowInstallation.count({ where: { channelId: channel.id } }),
      ])
      if (bindings || triggers || workflows) {
        throw new ChannelAnnouncementPolicyError('automation_attached')
      }
    }
  }
  if (input.visibility && input.visibility !== 'public' && channel.mandatoryAnnouncements) {
    throw new ChannelAnnouncementPolicyError('mandatory_enabled')
  }
  if (input.visibility && input.visibility !== 'public' && await prisma.message.count({
    where: { requiresConfirmation: true, deletedAt: null,
      thread: { channelId: channel.id } },
  }) > 0) {
    throw new ChannelAnnouncementPolicyError('confirmation_required')
  }
  const authorizer = input.decisionPolicy ? captureChannelPolicyAuthorizer(input.actorContext, input) : null
  if (authorizer) await resolveChannelPolicyAuthorizer(prisma, { ...input, authorizer }, authorityDeps)

  const data: Prisma.ChannelUpdateInput = {}
  // A standalone channel renamed into a taken name was told the conflict was
  // "in this project" — a project the person has never seen and cannot open.
  // The scope comes from the row so the sentence names the shared-channel list.
  let scope: ChannelSlugScope = 'project'
  if (input.label !== undefined) {
    const label = validateChannelLabel(input.label)
    scope = await resolveChannelSlugScope(prisma, channel.projectId)
    await ensureChannelSlugAvailable(prisma, {
      excludeChannelId: input.channelId,
      projectId: channel.projectId,
      scope,
      slug: label.slug,
    })
    data.label = label.label
    data.slug = label.slug
  }
  if (input.topic !== undefined) {
    data.topic = input.topic
  }
  if (input.description !== undefined) {
    data.description = input.description
  }
  if (input.visibility !== undefined) {
    // Only a standard room has a visibility a person chooses. `canModifyChannel`
    // already refuses system channels outright and admits a DM only to its
    // participants, so without this a participant could flip their own direct
    // message to `public` — which the `channels_personal_assistant_surface_chk`
    // CHECK constraint would reject as a raw 500, and which is not a thing a
    // person should be able to ask for in the first place.
    if (channel.type !== 'standard') {
      return null
    }
    data.visibility = input.visibility
  }
  if (input.adminOnlyPosting !== undefined) data.adminOnlyPosting = input.adminOnlyPosting
  if (input.mandatoryAnnouncements !== undefined) data.mandatoryAnnouncements = input.mandatoryAnnouncements

  try {
    const channel = await prisma.$transaction(async (tx) => {
      if (input.decisionPolicy !== undefined) {
        const policy = await validateChannelDecisionPolicy(tx, {
          ...input,
          policy: input.decisionPolicy,
        })
        data.decisionPolicy = policy ?? Prisma.DbNull
        data.decisionPolicyAuthorizer = authorizer ?? Prisma.DbNull
      }
      const updated = await tx.channel.update({
        where: { id: input.channelId },
        data,
        include: channelTeamInclude,
      })
      // A trigger's work thread is public to the whole project: made
      // protected, it no longer holds the audience its machine access agreed to.
      if (data.visibility !== undefined && data.visibility !== 'public') {
        await endStandingPoliciesForChannelInTransaction(tx, {
          actor: { requestId: input.actorContext?.actionContext.requestId, userId: input.userId },
          channelId: input.channelId,
        })
      }
      const context = input.actorContext
      await writeAuditEntryInTransaction(tx, {
        organizationId: input.organizationId,
        projectId: updated.projectId,
        teamId: updated.teamId,
        channelId: input.channelId,
        actorType: context?.actor.actorType ?? 'user',
        actorId: context?.actor.actorId ?? input.userId,
        action: 'channel.updated',
        resourceType: 'channel',
        resourceId: input.channelId,
        outcome: 'success',
        requestId: context?.actionContext.requestId ?? randomUUID(),
        metadata: {
          changed: Object.keys(data).filter((key) => key !== 'slug' && key !== 'decisionPolicyAuthorizer'),
          ...(context?.actionContext.agentCredentialId ? {
            agentCredentialId: context.actionContext.agentCredentialId,
            via: 'mcp_agent_credential',
          } : {}),
        },
      })
      return updated
    })
    return mapChannelRecord(prisma, channel, input.userId, {
      isOrganizationAdmin: input.isOrganizationAdmin,
      actorContext: input.actorContext,
    })
  } catch (error) {
    if (input.label !== undefined) {
      throwIfChannelSlugConflict(error, validateChannelLabel(input.label).slug, scope)
    }
    throw error
  }
}

export const setChannelArchived = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    /** See `ChannelModifier.teamId`. */
    teamId: string
    channelId: string
    archived: boolean
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
  },
): Promise<ChannelRecord | null> => {
  const manage = await canModifyChannel(prisma, input)
  if (!manage || !manage.channel.projectId) {
    return null
  }

  // Archiving releases the name (`ensureChannelSlugAvailable` and the partial
  // unique index both ignore archived rows), so coming back is the moment the
  // name has to be free again. Checking here turns a raw constraint violation
  // into a sentence that says which channel to rename.
  const reclaimedSlug =
    !input.archived
    && manage.channel.archivedAt !== null
    && manage.channel.type === 'standard'
      ? manage.channel.slug
      : null
  const scope = reclaimedSlug === null
    ? 'project'
    : await resolveChannelSlugScope(prisma, manage.channel.projectId)
  if (reclaimedSlug !== null) {
    await ensureChannelSlugAvailable(prisma, {
      excludeChannelId: input.channelId,
      intent: 'restore',
      projectId: manage.channel.projectId,
      scope,
      slug: reclaimedSlug,
    })
  }

  try {
    const channel = await prisma.$transaction(async (tx) => {
      const updated = await tx.channel.update({
        where: { id: input.channelId },
        data: { archivedAt: input.archived ? new Date() : null },
        include: channelTeamInclude,
      })
      if (input.archived) {
        await endStandingPoliciesForChannelInTransaction(tx, {
          actor: { userId: input.userId }, channelId: input.channelId,
        })
      }
      return updated
    })
    return mapChannelRecord(prisma, channel, input.userId, {
      isOrganizationAdmin: input.isOrganizationAdmin,
    })
  } catch (error) {
    if (reclaimedSlug !== null) {
      throwIfChannelSlugConflict(error, reclaimedSlug, scope, 'restore')
    }
    throw error
  }
}

/**
 * Delete a channel: a soft delete, gated like every other change to it
 * (`canModifyChannel` — any member, or an organisation owner or admin on a
 * public channel). `deletedAt` and `archivedAt` are stamped together, so every
 * archived-channel filter already hides the row and its name is released, and
 * the read-by-id paths filter `deletedAt` on top. Nothing — threads, messages,
 * members, bindings — is removed, so a later restore has everything to return.
 * Returns null exactly when `canModifyChannel` does.
 */
export const deleteChannel = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    /** See `ChannelModifier.teamId`. */
    teamId: string
    channelId: string
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
  },
): Promise<{ id: string } | null> => {
  const manage = await canModifyChannel(prisma, input)
  if (!manage) {
    return null
  }
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.channel.update({
      where: { id: input.channelId },
      data: { archivedAt: manage.channel.archivedAt ?? now, deletedAt: now },
    })
    await endStandingPoliciesForChannelInTransaction(tx, {
      actor: { userId: input.userId }, channelId: input.channelId,
    })
  })
  return { id: input.channelId }
}
