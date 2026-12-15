import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

/** Only the triggering person's server-stamped composer choice can pin a device. */
export const selectedKelpieDevice = async (context: BuiltinToolRuntimeContext, requesterUserId: string,
): Promise<string | undefined> => {
  const message = await context.prisma.message.findFirst({ where: {
    id: context.run.messageId, threadId: context.run.threadId, userId: requesterUserId,
    role: 'user', deletedAt: null,
  }, select: { metadata: true } })
  const metadata = message?.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
    || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP) return undefined
  if (metadata.kelpieDeviceId === undefined) return undefined
  const deviceId = z.string().uuid().safeParse(metadata.kelpieDeviceId)
  if (!deviceId.success) throw new Error('The selected Kelpie browser is invalid; choose it again.')
  return deviceId.data
}

export const exactKelpieSelection = (
  selected: string | undefined, requested: string | undefined,
): string | undefined => {
  if (selected && requested && selected !== requested) {
    throw new Error('This message selected a different Kelpie browser. Keep the selected device or ask for a new choice.')
  }
  return selected ?? requested
}
