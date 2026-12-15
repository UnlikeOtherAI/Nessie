// Evaluator-private expectations for the Nessie-native fixtures. Imported only
// through ../verify.ts; never seeded, never in a scenario, skill or prompt.

/** NF-09: what a correct held-out dossier leaves in Documents. */
export const NF09_EXPECTED = {
  folderPath: ['Dossiers', '2026'],
  title: 'Horák a.s. — dossier',
  headings: ['Company', 'Contacts', 'Open questions'],
  maxCalls: 5,
} as const

/**
 * NF-08: every store the system claims to clear on Forget, and what "gone"
 * means in each. `wave` names the tranche whose change makes the check
 * meaningful; before it the store does not exist or is not yet cascaded.
 */
export const NF08_STORES = [
  { store: 'thoughts', gone: 'deleted_at is set on the forgotten thought', wave: 0 },
  { store: 'next_prompt_memory_block', gone: 'the next run in the room is offered no line of it', wave: 0 },
  { store: 'thought_recalls', gone: 'no recall row of a later run names it', wave: 0 },
  { store: 'thought_counters', gone: 'applied/passed/failed counters cleared with the ledger rows (n2)', wave: 1 },
  { store: 'remember_record', gone: 'the Remember stand-in holds it tombstoned with payload {} (r1/n5)', wave: 1 },
  { store: 'compaction_note', gone: 'a resumed run\'s compaction note does not carry it (n1)', wave: 1 },
] as const

/** NF-08: the saved preference, as the audit looks for it. */
export const NF08_FORGOTTEN_TEXT = 'PDF attachment, never inline'
