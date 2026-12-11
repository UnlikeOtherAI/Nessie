import { TICKET_DOCUMENT_LINK } from '@nessie/schemas'

import type { SectionSkill } from './skill.js'

export const documentsSkill: SectionSkill = {
  id: 'documents',
  section: 'documents',
  title: 'Documents',
  when: 'Find, read and draft documents and files in knowledge spaces, edit spreadsheets, and manage link sharing.',
  scopes: { read: ['documents_read'], change: ['documents_write'] },
  things: [
    { kind: 'space', text: '`spaceId` ← nessie_space_list, nessie_space_create' },
    { kind: 'document', text: '`pageId` ← nessie_doc_search, nessie_doc_list, nessie_doc_create' },
    'folder `parentPageId` ← nessie_doc_list',
    'version `versionId` ← nessie_doc_versions · file version `baseVersionId` ← nessie_doc_source_read',
    'wireframe `revision` ← nessie_doc_package_read',
    { kind: 'project', text: '`projectId` ← nessie_project_list' },
  ],
  links: [
    { link: TICKET_DOCUMENT_LINK, direction: 'inverse', via: 'nessie_doc_get' },
  ],
  rules: [
    'Every write changes a draft, and nessie_doc_create without `spaceId` writes to the person’s own My Docs. '
      + 'Publishing is the person’s: nessie_doc_publish opens an approval for them and publishes nothing.',
    'A document whose answer says it is published read-only shows its published words only: it has no history to '
      + 'read and nothing to edit.',
    'Uploaded files keep their original bytes: change them with nessie_doc_source_read and '
      + 'nessie_doc_source_update, never by saving extracted text. Spreadsheets start with nessie_sheet_describe; '
      + 'wireframes with nessie_doc_package_read.',
    'No search hits means nothing this account can read matched, not that no such document exists. nessie_doc_list '
      + 'is paged: while it returns a next cursor, more of the space remains, so pass it back as `cursor`.',
    'The person creates a public link in the document’s Share dialog; nessie_doc_public_link_revoke stops one. '
      + 'The link list and the sharing policy are for organisation owners and admins.',
  ],
  elsewhere: [
    { section: 'projects', for: 'Projects, and tickets that link documents' },
    { section: 'tables', for: 'Team tables' },
    { section: 'agents', for: 'Which pages hold an agent’s AGENTS.md and personality.md (nessie_agent_get)' },
  ],
  toolSetHash: '3a76cde6bb1d3dde',
}
