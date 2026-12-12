import type { SectionSkill } from './skill.js'

export const clientsSignaturesSkill: SectionSkill = {
  id: 'clients-signatures',
  section: 'clients-signatures',
  title: 'Clients · Email signatures',
  when: 'Read and edit the company email signature, its custom fields, member values and mailbox defaults.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'signature field `fieldId` ← nessie_clients_signature_get',
    'mailbox `endpointId` ← nessie_clients_channel_list',
  ],
  rules: [
    'The company signature and its fields need an organisation owner or admin.',
    'Deleting a signature field via nessie_clients_signature_field_write (`action` delete) uses the delete runner.',
    'Use nessie_clients_signature_get with `mode` values for member values and `mode` address for a mailbox default.',
  ],
  elsewhere: [
    { section: 'clients-outbox', for: 'Prepared Outbox emails using signatures' },
    { section: 'clients-channels', for: 'Email channels and mailboxes' },
  ],
  toolSetHash: '0000000000000000',
}
