import {
  OUTREACH_LIMITS,
  OutreachSettingsSchema,
  type OutreachSettings,
  type OutreachSettingsUpdate,
} from '@nessie/schemas'

import type { OutreachDb, OutreachTeamScope } from './errors.js'

const parseStoredOutreachSettings = (value: unknown): OutreachSettings => {
  const row = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
  const lines = OutreachSettingsSchema.shape.smsOptOutLine.safeParse(row?.smsOptOutLine)
  const maxRecipients = typeof row?.maxRecipientsPerBatch === 'number'
    ? row.maxRecipientsPerBatch
    : OUTREACH_LIMITS.defaultMaxRecipientsPerBatch
  return {
    maxRecipientsPerBatch: maxRecipients,
    smsOptOutLine: lines.success ? lines.data : {},
  }
}

/** What every batch of a team shares; a team that never saved any has the defaults. */
export const readOutreachSettings = async (db: OutreachDb, scope: OutreachTeamScope): Promise<OutreachSettings> => {
  const team = await db.team.findFirst({
    where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
    select: { outreachSettings: true },
  })
  return parseStoredOutreachSettings(team?.outreachSettings)
}

export const updateOutreachSettings = async (
  db: OutreachDb, scope: OutreachTeamScope, patch: OutreachSettingsUpdate,
): Promise<OutreachSettings> => {
  const current = await readOutreachSettings(db, scope)
  const next: OutreachSettings = {
    maxRecipientsPerBatch: patch.maxRecipientsPerBatch ?? current.maxRecipientsPerBatch,
    smsOptOutLine: patch.smsOptOutLine ?? current.smsOptOutLine,
  }
  await db.team.update({
    where: { id: scope.teamId },
    data: { outreachSettings: next },
  })
  return readOutreachSettings(db, scope)
}
