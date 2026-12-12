import type { SectionSkill } from './skill.js'

export const clientsImportsSkill: SectionSkill = {
  id: 'clients-imports',
  section: 'clients-imports',
  title: 'Clients · Imports',
  when: 'Connect import sources and stage, map, select, confirm and execute contact imports into Clients.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'source sign-in `sessionId` ← nessie_clients_import_source_connect',
    'contact import `importId` ← nessie_clients_import_create',
    'mapping hash `mappingHash` ← nessie_clients_import_run',
  ],
  rules: [
    'The person opens the Mailchimp or LinkedIn sign-in address returned by nessie_clients_import_source_connect.',
    'Stage an import with nessie_clients_import_create, then prepare, preview, map and choose with nessie_clients_import_configure.',
    'Confirm and execute with nessie_clients_import_run (`action` confirm gives `mappingHash` for execute_next_page and retry_row).',
    'Inspect staged rows, mapping suggestions or issues CSV with nessie_clients_import_get.',
  ],
  elsewhere: [
    { section: 'clients-contacts', for: 'Imported contacts and contact lists' },
    { section: 'spreadsheets', for: 'Spreadsheets to import contacts from' },
  ],
  toolSetHash: 'a124924527b9098d',
}
