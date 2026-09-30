import { readCurrentTeamNotificationPreferences } from '@nessie/runtime'
import type { UserPreferences } from '@nessie/schemas'

import { runWorkerExternalOperation } from './claim-context.js'

/** The recipient is checked in the original team's live roster before its product preferences are read. */
export const readWorkerNotificationPreferences = (userId: string): Promise<UserPreferences | null> =>
  runWorkerExternalOperation(() => readCurrentTeamNotificationPreferences(userId))

export const readWorkerNotificationRecipients = async (userIds: readonly string[]): Promise<Array<{
  id: string; preferences: UserPreferences
}>> => {
  const recipients: Array<{ id: string; preferences: UserPreferences }> = []
  for (const id of new Set(userIds)) {
    const preferences = await readWorkerNotificationPreferences(id)
    if (preferences) recipients.push({ id, preferences })
  }
  return recipients
}
