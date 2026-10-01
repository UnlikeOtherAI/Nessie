import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { materializeOriginalNotificationIntent, readCurrentTeamNotificationRecipient,
  readOriginalNotificationIntent, runWithCurrentTeamNotificationRecipient } from '@nessie/runtime'

/** The original claimed metadata selects no replacement author or recipient source. */
export const handleNotificationIntentDispatch = async (): Promise<void> => {
  const target = await readOriginalNotificationIntent()
  const recipient = await readCurrentTeamNotificationRecipient(target.userId)
  if (!recipient) throw new TeamScopeError('The original notification recipient is unavailable.')
  await runWithCurrentTeamNotificationRecipient(recipient, async () =>
    await getPrismaClient().$transaction(async () => {
      await materializeOriginalNotificationIntent()
    }),
  )
}
