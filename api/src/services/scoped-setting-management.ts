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
import type { UoaRosterDeps } from './uoa-org-roster.js'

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
