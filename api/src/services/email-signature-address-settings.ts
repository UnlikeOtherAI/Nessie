import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext, UpdateMailboxSignatureSettingsBody } from '@nessie/schemas'
import {
  mailConnectionSignatureSettings, readMailboxSignatureSettings, resolveEmailSignature, signaturePersonName,
} from '@nessie/team-admin'

import { accountViewer } from './accounts/account-viewer.js'
import type { RouteDeps } from '../routes/types.js'
import {
  agentMailboxViewer, manageableMailboxForAgent, readableMailboxForAgent, updateManagedAgentMailboxSignature,
} from './agent-mailbox.js'
import { visibleCommsEndpointWhere } from './comms/access.js'
import { requireSignaturePerson, SignatureActionError } from './email-signature-company.js'

export type SignatureAddress = { kind: 'mailbox' | 'comms' | 'channel' | 'agent'; id: string }

export const createAddressSignatureService = (deps: Pick<RouteDeps,
  'prisma' | 'config' | 'personDisplays' | 'uoaAssuranceResolver'>) => {
  const { prisma } = deps

  const settingsFor = async (actor: AuthorizedActionContext, target: SignatureAddress,
    write?: UpdateMailboxSignatureSettingsBody, privateSelection?: ReadonlySet<string>) => {
    requireSignaturePerson(actor)
    const organizationId = actor.tenant.organizationId
    if (target.kind === 'agent') {
      const viewer = agentMailboxViewer(actor, target.id)
      const authority = { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver }
      const mailbox = write ? await manageableMailboxForAgent(prisma, viewer, authority)
        : await readableMailboxForAgent(prisma, viewer, authority)
      if (!mailbox) throw new SignatureActionError(404, 'NOT_FOUND', 'Mailbox not found.')
      const settings = write
        ? await updateManagedAgentMailboxSignature(prisma, viewer, mailbox, write)
        : await readMailboxSignatureSettings(prisma, { kind: 'agent', mailboxId: mailbox.id, organizationId })
      return { address: mailbox.address, settings: { ...settings, canManage: mailbox.canManage },
        agent: { agentId: mailbox.agentId, displayName: mailbox.displayName } }
    }

    // The Clients composer resolves an email endpoint's mailbox before it opens account settings.
    const endpoint = target.kind === 'channel' ? await prisma.commsEndpoint.findFirst({
      where: { ...await visibleCommsEndpointWhere(prisma, actor), provider: 'email', id: target.id },
      select: { mailboxConnectionId: true },
    }) : undefined
    const id = target.kind === 'channel' ? endpoint?.mailboxConnectionId : target.id
    const result = id && await mailConnectionSignatureSettings(prisma, accountViewer(actor, deps),
      { id, kind: target.kind === 'channel' ? 'mailbox' : target.kind }, write, actor, privateSelection)
    if (!result) throw new SignatureActionError(404, 'ACCOUNT_NOT_FOUND', 'That account could not be found.')
    if (result === 'forbidden') throw new SignatureActionError(403, 'ACCOUNT_NOT_MANAGEABLE',
      'Only the account owner or team manager can change this setting.')
    return { ...result, agent: null }
  }

  return {
    async get(actor: AuthorizedActionContext, target: SignatureAddress, privateSelection?: ReadonlySet<string>) {
      const { address, settings, agent } = await settingsFor(actor, target, undefined, privateSelection)
      const signature = settings.enabled ? await resolveEmailSignature(prisma, {
        organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
        sender: agent ? { kind: 'agent', ...agent, settings, address }
          : { kind: 'user', userId: actor.actor.actorId, address },
        publicAssetUrl: deps.config?.storage?.publicAssetUrl,
        inlinePictures: false,
        personName: signaturePersonName(prisma, actor, deps.personDisplays),
      }) : null
      return { address, settings, html: signature?.html ?? null }
    },
    async set(actor: AuthorizedActionContext, target: SignatureAddress, write: UpdateMailboxSignatureSettingsBody,
      privateSelection?: ReadonlySet<string>) {
      const { address, settings } = await settingsFor(actor, target, write, privateSelection)
      return { address, settings }
    },
  }
}
