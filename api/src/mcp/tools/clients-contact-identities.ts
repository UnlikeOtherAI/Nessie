import {
  CommsContactAssignInputSchema, CommsContactAssignResultSchema, CommsContactAssignmentsQuerySchema,
  CommsContactAssignmentsResponseSchema, CommsContactLinkInputSchema, CommsContactRecordLinkSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { loadActionableContact } from '../../services/comms/contacts/access.js'
import { assignContactIdentity } from '../../services/comms/contacts/assignment.js'
import { listIdentitiesForTarget } from '../../services/comms/contacts/assignment-read.js'
import { linkContactRecord, unlinkContactRecord } from '../../services/comms/contacts/record-links.js'
import { NOT_IN_CLIENTS } from '../clients-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import { contactPublisher, withContacts } from './clients-contact-access.js'

const contactId = z.string().uuid()
const identityId = z.string().uuid()
const AssignmentTarget = CommsContactAssignmentsQuerySchema.omit({ teamId: true })
const LinkAction = z.enum(['link', 'unlink'])

export const clientsContactIdentityTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_contact_assignments_list', title: 'List addresses assigned to a CRM record', effect: 'read',
    inputSchema: AssignmentTarget.shape,
    description: 'List channel identities assigned to a person, business or location in the selected team’s CRM. '
      + 'Read the native object and record IDs with nessie_clients_crm_record_get.',
    run: (context, input) => withContacts(context, 'clients_read', async contacts => {
      const actor = context.actorContext
      const teamId = actor.tenant.teamId
      if (!teamId) return NOT_IN_CLIENTS
      return CommsContactAssignmentsResponseSchema.parse(await listIdentitiesForTarget(contacts, actor, teamId,
        AssignmentTarget.parse(input)))
    }),
  },
  {
    name: 'nessie_clients_contact_identity_assign', title: 'Assign a contact identity', effect: 'write',
    inputSchema: { contactId, identityId, assignment: CommsContactAssignInputSchema },
    description: 'Assign an address or number to a CRM person, business or location, or clear its assignment. '
      + 'Use the revision and current assignment key from nessie_clients_contact_get and reuse the request UUID on retry.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const actor = context.actorContext
      const result = await assignContactIdentity(contacts, actor, contactId.parse(input.contactId),
        identityId.parse(input.identityId), CommsContactAssignInputSchema.parse(input.assignment))
      if (actor.tenant.teamId) await contactPublisher(context)(actor.tenant.organizationId, actor.tenant.teamId)
      return CommsContactAssignResultSchema.parse(result)
    }),
  },
  {
    name: 'nessie_clients_contact_record_link_set', title: 'Link or unlink a contact’s CRM record', effect: 'write',
    inputSchema: { action: LinkAction, contactId, link: CommsContactLinkInputSchema.optional() },
    description: 'Link (`action`: link with `link`) a contact to a readable person record in the team’s CRM, or '
      + 'unlink (`action`: unlink) its current CRM record while keeping both intact.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts => {
      const action = LinkAction.parse(input.action)
      const actor = context.actorContext
      const contact = await loadActionableContact(context.prisma, actor, contactId.parse(input.contactId))
      if (action === 'link') {
        const link = await linkContactRecord(contacts, actor, contact, CommsContactLinkInputSchema.parse(input.link))
        await contactPublisher(context)(contact.organizationId, contact.teamId)
        return CommsContactRecordLinkSchema.parse(link)
      }
      await unlinkContactRecord(contacts, actor, contact)
      await contactPublisher(context)(contact.organizationId, contact.teamId)
      return { unlinked: true }
    }),
  },
]
