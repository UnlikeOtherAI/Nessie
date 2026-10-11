import type { KelpieOwner } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { selectedRunBrowser } from './browser-selection.js'

/** Only the triggering person's server-stamped composer choice can pin a device. */
export const selectedKelpieDevice = async (
  context: BuiltinToolRuntimeContext, requesterUserId: string, owner?: KelpieOwner,
): Promise<string | undefined> => {
  const selection = await selectedRunBrowser(context.prisma, context.run.id, requesterUserId)
  if (selection?.provider === 'executor') throw new Error('This message selected a computer browser. Keep that exact browser.')
  if (selection?.provider === 'kelpie') {
    if (!owner) throw new Error('The selected browser requires its verified account owner.')
    const device = await context.prisma.kelpieDevice.findFirst({ where: {
      installationId: selection.installationId, ownerIssuer: owner.issuer, ownerSubject: owner.subject,
    }, select: { id: true } })
    if (!device) throw new Error('The selected Kelpie installation is unavailable on this account.')
    return device.id
  }
  if (selection?.provider === 'legacy_kelpie') return selection.deviceId
  return undefined
}

export const exactKelpieSelection = (
  selected: string | undefined, requested: string | undefined,
): string | undefined => {
  if (selected && requested && selected !== requested) {
    throw new Error('This message selected a different Kelpie browser. Keep the selected device or ask for a new choice.')
  }
  return selected ?? requested
}
