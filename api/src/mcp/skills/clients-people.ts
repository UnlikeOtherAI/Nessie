import { CUSTOMER_TICKET_LINK } from '@nessie/schemas'

import type { SectionSkill } from './skill.js'

export const clientsPeopleSkill: SectionSkill = {
  id: 'clients-people',
  section: 'clients-people',
  title: 'Clients · People and CRM',
  when: 'Keep contacts, contact lists, CRM records and fields, contact imports, merges, follow-ups and record watches.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'contact `contactId` ← nessie_clients_contact_list',
    'contact list `listId` ← nessie_clients_contactlists_list, nessie_clients_contactlist_create',
    'CRM object `objectId` ← nessie_clients_crm_catalog_get',
    { kind: 'crm_record', text: '`recordId` ← nessie_clients_crm_record_list, nessie_clients_crm_record_create' },
    'contact import `importId` ← nessie_clients_import_create',
    'follow-up `taskId` ← nessie_clients_task_list, nessie_clients_task_create',
    'suggestion `suggestionId` ← nessie_clients_contact_suggestion_list, nessie_clients_crm_suggestion_list',
    'CRM decision `decisionId` ← nessie_clients_crm_decision_list',
  ],
  links: [
    { link: CUSTOMER_TICKET_LINK, via: 'nessie_clients_conversation_tickets_list' },
  ],
  rules: [
    'Read nessie_clients_crm_catalog_get and the object’s nessie_clients_crm_schema_get before writing a record or '
      + 'a field. CRM values stay in DeepCRM.',
    'When a CRM write asks for confirmation, show it to the person before the matching confirm tool. A native '
      + 'approval is answered with nessie_clients_crm_decision_answer.',
    'After a lost answer, repeat a CRM write with the same idempotency key and body, never a second key.',
    'A contact import is staged, mapped, chosen and confirmed, then nessie_clients_import_execute_next_page runs '
      + 'with the exact `mappingHash` confirm returned. The person opens a Mailchimp or LinkedIn sign-in.',
    'nessie_clients_crm_record_delete is a soft delete; nessie_clients_crm_record_restore brings the record back.',
  ],
  elsewhere: [
    { section: 'clients-inbox', for: 'Customer conversations' },
    { section: 'clients-campaigns', for: 'Sending to a contact list' },
    { section: 'documents', for: 'Spreadsheets to import contacts from' },
  ],
  toolSetHash: 'e51d9a9c5e450fcb',
}
