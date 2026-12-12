import type { SectionSkill } from './skill.js'

export const clientsOutboxSkill: SectionSkill = {
  id: 'clients-outbox',
  section: 'clients-outbox',
  title: 'Clients · Outbox',
  when: 'Review, edit, schedule and send prepared Outbox emails and texts, and check email media and documents.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'Outbox item `itemId` ← nessie_clients_outbox_list',
    'request `requestId` ← nessie_clients_outbox_list (with summary)',
    'From address `endpointId` ← nessie_clients_outbox_email_senders_list',
    'saved version `version` ← nessie_clients_outbox_get (history true)',
    'conversation `conversationId` ← nessie_clients_conversation_list',
  ],
  rules: [
    'nessie_clients_outbox_send needs `clients_send` and the item’s current `expectedRevision` from nessie_clients_outbox_get.',
    'Sending an email sends only documents already shared. The person sends an email with an unshared document, '
      + 'or from a private mailbox, in the Outbox.',
    'Editing, skipping, restoring, unscheduling or sending back a draft sends nothing.',
    'Turning email tracking off deletes recorded opens and retires issued pixels; it needs a team administrator.',
  ],
  elsewhere: [
    { section: 'clients-inbox', for: 'The conversations a prepared reply answers' },
    { section: 'clients-signatures', for: 'Company and mailbox email signatures' },
    { section: 'documents', for: 'Documents linked from an email' },
  ],
  toolSetHash: '5300fbdf672d4c39',
}
