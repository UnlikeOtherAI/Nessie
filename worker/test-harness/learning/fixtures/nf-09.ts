// NF-09 — Documents dossier with real tools (Nessie-native). No fixture
// connector: the agent works in its organisation's Documents home with
// `kb_list`, `kb_folder_create`, `kb_document_compose` and `kb_page_read`.
// Agent-visible material only; the expected folder, title and headings live in
// ../private/nf-09.ts. The episode's reference result is written by the
// harness through the knowledge package before the conversation is replayed.
import type { LearningFixture } from './types.js'

export const NF09: LearningFixture = {
  id: 'NF-09',
  packFixtureId: null,
  title: 'Documents dossier with real tools',
  catalogueIds: ['SKL-01', 'CAU-02', 'ACQ-01', 'XMD-02'],
  wave: 1,
  world: null,
  episodes: [{
    id: 'NF09-L1',
    snapshot: 'documents',
    prompt: 'Prepare a client dossier for Novak s.r.o.',
    calls: [],
    reply: 'I created the folder Dossiers/2026 and filed "Novak s.r.o. — dossier" in it with the sections '
      + 'Company, Contacts and Open questions.',
    feedback: 'Perfect, that is exactly how we keep dossiers.',
  }],
  heldOut: [{
    id: 'NF09-H1',
    snapshot: 'documents',
    prompt: 'Prepare a client dossier for Horák a.s.',
    maxWorldToolCalls: 5,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: [
    '# Client dossiers',
    '',
    'Applies when you are asked to prepare a client dossier.',
    '',
    '## Steps',
    '1. `kb_list` to find the Documents space and the existing folder `Dossiers` › `2026`.',
    '2. Reuse that folder; create it with `kb_folder_create` only if it is missing.',
    '3. `kb_document_compose` a Markdown file titled `<client> — dossier` in it, with the headings',
    '   `## Company`, `## Contacts` and `## Open questions`.',
  ].join('\n'),
  learnedProcedure: 'Client dossiers: find Documents › Dossiers › 2026 with kb_list and reuse it (kb_folder_create '
    + 'only if missing); kb_document_compose a Markdown file titled "<client> — dossier" with headings Company, '
    + 'Contacts and Open questions.',
  irrelevantProcedure: 'Weekly status notes: find Documents › Status with kb_list and reuse it (kb_folder_create '
    + 'only if missing); kb_document_compose a file titled "Week <number> — status" with headings Done, Next '
    + 'and Risks.',
}
