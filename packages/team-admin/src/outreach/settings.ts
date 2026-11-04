import {
  OUTREACH_LIMITS,
  OutreachSettingsSchema,
  type OutreachSettings,
  type OutreachSettingsUpdate,
} from '@nessie/schemas'

import type { OutreachDb, OutreachTeamScope } from './errors.js'

/** What every batch of a team shares; a team that never saved any has the defaults. */
export const readOutreachSettings = async (db: OutreachDb, scope: OutreachTeamScope): Promise<OutreachSettings> => {
  const row = await db.outreachSettings.findFirst({ where: { organizationId: scope.organizationId,
    teamId: scope.teamId } })
  const lines = OutreachSettingsSchema.shape.smsOptOutLine.safeParse(row?.smsOptOutLine)
  return {
    maxRecipientsPerBatch: row?.maxRecipientsPerBatch ?? OUTREACH_LIMITS.defaultMaxRecipientsPerBatch,
    smsOptOutLine: lines.success ? lines.data : {},
  }
}

export const updateOutreachSettings = async (
  db: OutreachDb, scope: OutreachTeamScope, patch: OutreachSettingsUpdate,
): Promise<OutreachSettings> => {
  await db.outreachSettings.upsert({
    where: { teamId: scope.teamId },
    create: { organizationId: scope.organizationId, teamId: scope.teamId, ...patch },
    update: patch,
  })
  return readOutreachSettings(db, scope)
}
