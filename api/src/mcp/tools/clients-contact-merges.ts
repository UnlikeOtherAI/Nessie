import {
  CommsContactMergeInputSchema, CommsContactMergeResultSchema, CommsContactSplitResultSchema,
  CommsContactUnmergeResultSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { loadVisibleContact } from '../../services/comms/contacts/access.js'
import { ContactActionError, contactNotFound } from '../../services/comms/contacts/errors.js'
import { loadVisibleMerge, mergeContacts, mergeCrmView, retryCrmMerge } from '../../services/comms/contacts/merge.js'
import { splitContactIdentity, unmergeContacts } from '../../services/comms/contacts/unmerge.js'
import type { McpToolDefinition } from '../tool-context.js'
import { contactPublisher, withContacts } from './clients-contact-access.js'

const contactId = z.string().uuid()
const mergeId = z.string().uuid().describe('The mergeId returned by nessie_clients_contact_merge.')

export const clientsContactMergeTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_contact_merge', title: 'Merge two contacts', effect: 'write', openWorld: true,
    inputSchema: { contactId, merge: CommsContactMergeInputSchema },
    description: 'Merge a duplicate contact into the contact you want to keep. Read both current revisions with '
      + 'nessie_clients_contact_get. If the contacts have different CRM records, choose which to keep and whether to '
      + 'request a CRM merge. The result reports any pending CRM approval.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const actor = context.actorContext
      const survivor = await loadVisibleContact(context.prisma, actor, contactId.parse(input.contactId))
      if (!survivor) throw contactNotFound()
      const { result } = await mergeContacts(contacts, actor, survivor, CommsContactMergeInputSchema.parse(input.merge))
      await contactPublisher(context)(survivor.organizationId, survivor.teamId)
      return CommsContactMergeResultSchema.parse(result)
    }),
  },
  {
    name: 'nessie_clients_contact_identity_split', title: 'Split an identity into its own contact', effect: 'write',
    inputSchema: { contactId, identityId: z.string().uuid() },
    description: 'Move one identity from an existing contact into a new contact. '
      + 'Read the identity with nessie_clients_contact_get first.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const actor = context.actorContext
      const contact = await loadVisibleContact(context.prisma, actor, contactId.parse(input.contactId))
      if (!contact) throw contactNotFound()
      const result = await splitContactIdentity(contacts, actor, contact, z.string().uuid().parse(input.identityId))
      await contactPublisher(context)(contact.organizationId, contact.teamId)
      return CommsContactSplitResultSchema.parse(result)
    }),
  },
  ...(['unmerge', 'retry_crm'] as const).map((operation): McpToolDefinition => ({
    name: `nessie_clients_contact_merge_${operation}`,
    title: operation === 'unmerge' ? 'Undo a contact merge' : 'Retry the CRM step of a contact merge',
    effect: 'write', openWorld: true, inputSchema: { mergeId },
    description: operation === 'unmerge'
      ? 'Undo a contact merge using its mergeId. The result reports the state of any CRM undo.'
      : 'Retry the CRM step of an existing contact merge. The result reports any pending CRM approval.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const actor = context.actorContext
      const merge = await loadVisibleMerge(contacts, actor, mergeId.parse(input.mergeId),
        await visibleCommsTeamIds(context.prisma, actor))
      if (!merge) throw new ContactActionError(404, 'MERGE_NOT_FOUND', 'Merge not found')
      if (operation === 'retry_crm') {
        const settled = await retryCrmMerge(contacts, actor, merge)
        return { crm: CommsContactMergeResultSchema.shape.crm.parse(mergeCrmView(settled)) }
      }
      const result = await unmergeContacts(contacts, actor, merge)
      await contactPublisher(context)(merge.organizationId, merge.teamId)
      return CommsContactUnmergeResultSchema.parse(result)
    }),
  })),
]
