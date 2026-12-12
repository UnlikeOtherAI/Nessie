import type { SectionSkill } from './skill.js'

export const clientsContactsSkill: SectionSkill = {
  id: 'clients-contacts',
  section: 'clients-contacts',
  title: 'Clients · Contacts',
  when: 'Find and manage customers, contact lists, identity links, duplicate merges and merge suggestions.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'contact `contactId` ← nessie_clients_contact_list',
    'contact list `listId` ← nessie_clients_contactlists_list, nessie_clients_contactlist_write',
    'identity `identityId` ← nessie_clients_contact_get',
    'merge `mergeId` ← nessie_clients_contact_merge_act (action merge)',
    'suggestion `suggestionId` ← nessie_clients_contact_suggestion_list',
  ],
  rules: [
    'Use nessie_clients_contact_list with `countsOnly` set to true to read summary counts without paging rows.',
    'nessie_clients_contactlist_write uses the delete runner when `action` is delete.',
    'Use nessie_clients_contact_merge_act for merging duplicates, splitting an identity, unmerging or retrying CRM sync.',
    'Contact list membership changes take CRM record IDs via nessie_clients_contactlist_members_set.',
  ],
  elsewhere: [
    { section: 'clients-crm', for: 'DeepCRM records, schemas and fields' },
    { section: 'clients-imports', for: 'Importing contacts from files, Mailchimp or LinkedIn' },
    { section: 'clients-inbox', for: 'Customer conversations' },
  ],
  toolSetHash: 'a1c1c2154d89ec90',
}
