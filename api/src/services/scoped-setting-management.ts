import type { PrismaClient } from '@prisma/client'
import {
  isLockedAbove, resolveScopedSettings, ScopedSettingError, writeScopedSetting,
  type ResolvedSetting, type SettingScope,
} from '@nessie/runtime'
import {
  DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING, DOCUMENT_PUBLIC_LINKS_SETTING_KEY, type AuthorizedActionContext,
} from '@nessie/schemas'

import { emitAuditEvent } from './audit.js'
import {
  sharingAdministration, sharingAdministrationUnavailable, type SharingRefusal,
} from './document-public-link-management.js'
import { listSelectedTeamPeople } from './selected-team-people.js'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'
import {
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
} from './uoa-org-roster.js'

const settingView = (setting: ResolvedSetting, scope: SettingScope) => ({
  ...setting,
  value: setting.key === DOCUMENT_PUBLIC_LINKS_SETTING_KEY
    ? setting.value ?? DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING : setting.value,
  canEdit: !isLockedAbove(setting, scope),
  lockedHere: setting.lockedAtScope === scope,
})

export const readScopedSettingViews = async (
  prisma: PrismaClient, target: Parameters<typeof resolveScopedSettings>[1], keys: string[], scope: SettingScope,
) => {
  const resolved = await resolveScopedSettings(prisma, target, keys)
  return { settings: keys.map(key => settingView(resolved.get(key) ?? {
    key, lockedAtScope: null, setAtScope: null, value: null,
  }, scope)) }
}

export const writeScopedSettingView = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, input: Parameters<typeof writeScopedSetting>[1],
): Promise<{ settings: ReturnType<typeof settingView>[] } | SharingRefusal> => {
  try {
    const resolved = await writeScopedSetting(prisma, input)
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'setting.scoped.written',
      resourceType: 'scoped_setting',
      resourceId: input.key,
      outcome: 'success',
      metadata: {
        locked: input.locked ?? false,
        scope: input.scope,
        setAtScope: resolved.setAtScope,
        ...(input.scope === 'team' && input.teamId ? { teamId: input.teamId } : {}),
      },
    })
    return { settings: [settingView(resolved, input.scope)] }
  } catch (error) {
    if (error instanceof ScopedSettingError) return { status: 409, code: error.code, error: error.message }
    throw error
  }
}

export const isTeamInOrganization = async (prisma: PrismaClient, organizationId: string, teamId: string) =>
  Boolean(await prisma.team.findFirst({
    where: { id: teamId, project: { organizationId } }, select: { id: true },
  }))

/**
 * The team level of a personal cascade, verified.
 *
 * A person's own setting still sits under whatever their team locked, so the
 * team must be part of resolving it. Only a team the caller belongs to is used,
 * and anything else is dropped rather than refused — the personal answer is
 * still a real answer without it. UOA-bound teams do not write local
 * `TeamMember` rows, so they verify against the request's admitted selected team.
 */
export const resolveMemberScopedTeamId = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  organization: { externalOrgId: string | null },
  userId: string,
  teamId: string | undefined,
): Promise<string | null> => {
  if (!teamId) return null
  const organizationId = actorContext.tenant.organizationId
  if (organization.externalOrgId) {
    if (teamId !== actorContext.tenant.teamId) return null
    return (await isTeamInOrganization(prisma, organizationId, teamId)) ? teamId : null
  }
  const team = await prisma.team.findFirst({
    where: {
      id: teamId,
      members: { some: { userId } },
      project: { organizationId },
    },
    select: { id: true },
  })
  return team?.id ?? null
}

/**
 * Confirms a target user belongs to the organisation when an administrator
 * inspects or writes a targeted personal setting (`LOCAL_INFERENCE_ENABLED`).
 */
export const isActiveScopedSettingMember = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  organization: { externalOrgId: string | null },
  targetUserId: string,
  uoaIdentityDirectory?: UoaIdentityDirectory,
): Promise<'active' | 'missing' | 'unavailable'> => {
  const organizationId = actorContext.tenant.organizationId
  if (!organization.externalOrgId) {
    const target = await prisma.organizationMember.findFirst({
      where: { organizationId, userId: targetUserId, deactivatedAt: null },
      select: { userId: true },
    })
    return target ? 'active' : 'missing'
  }
  if (targetUserId === actorContext.actor.actorId) return 'active'
  const selectedTeamId = actorContext.tenant.teamId
  if (!selectedTeamId || !uoaIdentityDirectory) return 'missing'
  try {
    const people = await listSelectedTeamPeople(prisma, {
      identity: actorContext.actionContext.uoaIdentity,
      organizationId,
      teamId: selectedTeamId,
    }, uoaIdentityDirectory)
    return people.some((person) => person.id === targetUserId && !person.deactivatedAt) ? 'active' : 'missing'
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return 'unavailable'
    if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError) return 'missing'
    throw error
  }
}

export const documentSharingSettingRefusal = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, rosterDeps: UoaRosterDeps,
  scope: 'organization' | 'team', teamId?: string | null,
) => {
  const standing = await sharingAdministration(prisma, actorContext, rosterDeps)
  if (standing === 'missing') return { status: 404, code: 'NOT_FOUND', error: 'Organisation not found' }
  if (standing === 'unavailable') return sharingAdministrationUnavailable
  if (standing !== 'allowed') {
    return { status: 403, code: 'ORGANIZATION_ADMIN_REQUIRED',
      error: 'Organisation administrator access is required for this setting.' }
  }
  if (scope === 'team' && (!teamId || teamId !== actorContext.tenant.teamId
    || !await isTeamInOrganization(prisma, actorContext.tenant.organizationId, teamId))) {
    return { status: 404, code: 'NOT_FOUND', error: 'Team not found' }
  }
  return null
}
