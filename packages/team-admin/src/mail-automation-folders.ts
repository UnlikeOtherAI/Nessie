import { resolveConnector } from '@nessie/comms-connect'
import { listMailboxFolders } from '@nessie/agent-mail'
import { loadCommsSyncCredential } from './comms-credential-coordinator.js'
import { mailboxDialOptions, mailboxEndpointsFor } from './mailbox-connection-endpoints.js'
import type { MailAutomationSettings } from '@nessie/schemas'
import type { MailAutomationDependencies } from './mail-automation-settings.js'

/** Read provider-owned folder identities; neither credentials nor mail content leave this service. */
export const readMailAutomationFolders = async (
  deps: MailAutomationDependencies, target: { id: string; kind: 'mailbox' | 'comms' },
): Promise<MailAutomationSettings['folders']> => {
  if (target.kind === 'mailbox') {
    const connection = await deps.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: target.id } })
    return listMailboxFolders(await mailboxEndpointsFor(deps.prisma, connection, deps.encryptionKeyRing),
      mailboxDialOptions())
  }
  const context = await loadCommsSyncCredential(deps.prisma, {
    connectionId: target.id, encryptionSecret: deps.encryptionKeyRing,
  })
  const resources = await resolveConnector(context.provider).discoverResources(context)
  return resources.filter((resource) => resource.resourceType === 'mailbox_label' || resource.resourceType === 'mail_folder')
    .map((resource) => {
      if (typeof resource.name !== 'string' || !resource.name.trim()) {
        throw new Error('The mail provider returned a folder without its name.')
      }
      return { id: resource.externalId, name: resource.name, excluded: !resource.syncEnabled,
        ...(resource.inbox === undefined ? {} : { inbox: resource.inbox }) }
    })
}
