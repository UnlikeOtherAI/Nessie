import type { SectionSkill } from './skill.js'

export const clientsCrmSkill: SectionSkill = {
  id: 'clients-crm',
  section: 'clients-crm',
  title: 'Clients · CRM',
  when: 'Read and edit DeepCRM records, schemas, custom fields, relations, journals, profiles, decisions and suggestions.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'CRM object `objectId` ← nessie_clients_crm_catalog_get',
    { kind: 'crm_record', text: '`recordId` ← nessie_clients_crm_record_list, nessie_clients_crm_record_create' },
    'field `fieldId` ← nessie_clients_crm_schema_get',
    'profile `profileId` ← nessie_clients_crm_profile_list',
    'decision `decisionId` ← nessie_clients_crm_decision_list',
    'suggestion `suggestionId` ← nessie_clients_crm_suggestion_list',
  ],
  rules: [
    'Read nessie_clients_crm_catalog_get and the object’s nessie_clients_crm_schema_get before writing a record or field.',
    'When a CRM write asks for confirmation, show it to the person before calling nessie_clients_crm_confirm.',
    'Answer a native approval with nessie_clients_crm_decision_answer.',
    'After a lost answer, repeat a CRM write with the same idempotency key and body, never a second key.',
    'nessie_clients_crm_record_lifecycle soft-deletes (delete runner) or restores a CRM record.',
  ],
  elsewhere: [
    { section: 'clients-contacts', for: 'Customer directory, contact lists and merges' },
    { section: 'clients-followups', for: 'Follow-ups linked to CRM records' },
    { section: 'finance-billing', for: 'Billing clients bound to the CRM' },
  ],
  toolSetHash: '0000000000000000',
}
