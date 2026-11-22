import type { PrismaClient } from '@prisma/client'
import { writeScopedSetting, type SettingScope } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { emitAuditEvent } from './audit.js'

/**
 * Write one scoped setting and record that it was written: the last step of
 * `PUT /api/settings/scoped/:key`, and of every other caller that writes a
 * setting for a person (the Calendar's own settings through the paired-agent
 * tools). The caller has already decided the write is allowed; the writer
 * itself still refuses a locked level and a personal-only key's bad value.
 *
 * A scoped setting is policy: which level it was written at, and whether it
 * was locked against the levels below, is the part a later audit needs. The
 * value itself rides along redacted by key like any other metadata.
 */
export const writeAuditedScopedSetting = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: {
    key: string
    scope: SettingScope
    locked: boolean
    teamId: string | null
    /** The person the row is for at the personal level; null at the other levels. */
    userId: string | null
    value: unknown
  },
) => {
  const resolved = await writeScopedSetting(prisma, {
    key: input.key,
    locked: input.locked,
    organizationId: actorContext.tenant.organizationId,
    scope: input.scope,
    teamId: input.teamId,
    updatedByUserId: actorContext.actor.actorId,
    userId: input.userId,
    value: (input.value ?? null) as never,
  })
  await emitAuditEvent(prisma, {
    actorContext,
    action: 'setting.scoped.written',
    resourceType: 'scoped_setting',
    resourceId: input.key,
    outcome: 'success',
    metadata: {
      locked: input.locked,
      scope: input.scope,
      setAtScope: resolved.setAtScope,
      ...(input.scope === 'team' && input.teamId ? { teamId: input.teamId } : {}),
    },
  })
  return resolved
}
