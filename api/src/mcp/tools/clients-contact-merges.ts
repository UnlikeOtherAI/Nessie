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
const mergeId = z.string().uuid().describe('The mergeId returned by nessie_clients_contact_merge_act.')
const MergeAction = z.enum(['merge', 'split', 'unmerge', 'retry_crm'])

export const clientsContactMergeTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_contact_merge_act', title: 'Merge, split, unmerge or retry a contact merge', effect: 'write',
    openWorld: true,
    inputSchema: {
      action: MergeAction,
      contactId: contactId.optional(),
      merge: CommsContactMergeInputSchema.optional(),
      identityId: z.string().uuid().optional(),
      mergeId: mergeId.optional(),
    },
    description: 'Manage contact merges and identity splits (`action`: merge, split, unmerge or retry_crm). '
      + 'merge takes `contactId` + `merge`; split takes `contactId` + `identityId`; '
      + 'unmerge and retry_crm take `mergeId`.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const action = MergeAction.parse(input.action)
      const actor = context.actorContext
      if (action === 'merge') {
        const survivor = await loadVisibleContact(context.prisma, actor, contactId.parse(input.contactId))
        if (!survivor) throw contactNotFound()
        const command = CommsContactMergeInputSchema.parse(input.merge)
        const { result } = await mergeContacts(contacts, actor, survivor, command)
        await contactPublisher(context)(survivor.organizationId, survivor.teamId)
        return CommsContactMergeResultSchema.parse(result)
      }
      if (action === 'split') {
        const contact = await loadVisibleContact(context.prisma, actor, contactId.parse(input.contactId))
        if (!contact) throw contactNotFound()
        const result = await splitContactIdentity(contacts, actor, contact, z.string().uuid().parse(input.identityId))
        await contactPublisher(context)(contact.organizationId, contact.teamId)
        return CommsContactSplitResultSchema.parse(result)
      }
      const merge = await loadVisibleMerge(contacts, actor, mergeId.parse(input.mergeId),
        await visibleCommsTeamIds(context.prisma, actor))
      if (!merge) throw new ContactActionError(404, 'MERGE_NOT_FOUND', 'Merge not found')
      if (action === 'retry_crm') {
        const settled = await retryCrmMerge(contacts, actor, merge)
        return { crm: CommsContactMergeResultSchema.shape.crm.parse(mergeCrmView(settled)) }
      }
      const result = await unmergeContacts(contacts, actor, merge)
      await contactPublisher(context)(merge.organizationId, merge.teamId)
      return CommsContactUnmergeResultSchema.parse(result)
    }),
  },
]
