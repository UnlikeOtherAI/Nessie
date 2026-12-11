import type { SectionSkill } from './skill.js'

export const clientsOutboxSkill: SectionSkill = {
  id: 'clients-outbox',
  section: 'clients-outbox',
  title: 'Clients · Outbox and email',
  when: 'Review, edit and send prepared Outbox emails and texts, check email pictures and documents, edit signatures.',
  scopes: { read: ['clients_read'], change: ['clients_send', 'clients_write'] },
  things: [
    'Outbox item `itemId` ← nessie_clients_outbox_list',
    'request `requestId` ← nessie_clients_outbox_summary',
    'From address `endpointId` ← nessie_clients_outbox_email_senders_list',
    'saved version `version` ← nessie_clients_outbox_versions_list',
    'signature field `fieldId` ← nessie_clients_signature_get',
    'conversation `conversationId` ← nessie_clients_conversation_list',
  ],
  rules: [
    'nessie_clients_outbox_email_send and nessie_clients_outbox_sms_send need `clients_send` and the item’s '
      + 'current `expectedRevision` from nessie_clients_outbox_item_get.',
    'nessie_clients_outbox_email_send sends only documents already shared. The person sends an email with an '
      + 'unshared document, or from a private mailbox, in the Outbox.',
    'Editing, skipping or sending back a draft sends nothing.',
    'Turning email tracking off deletes recorded opens and retires issued pixels; it needs a team administrator.',
    'The company signature and its fields need an organisation owner or admin.',
  ],
  elsewhere: [
    { section: 'clients-inbox', for: 'The conversations a prepared reply answers' },
    { section: 'documents', for: 'Documents linked from an email' },
  ],
  toolSetHash: '2a9d12c5cbd122e9',
}
