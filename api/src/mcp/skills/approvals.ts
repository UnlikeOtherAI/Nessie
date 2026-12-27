import type { SectionSkill } from './skill.js'

export const approvalsSkill: SectionSkill = {
  id: 'approvals',
  section: 'approvals',
  title: 'Approvals',
  when: 'Review requests waiting for a decision, including document publication and agent instruction drafts.',
  scopes: { read: ['approvals_read', 'agents_read'], change: ['approvals_write', 'agents_write'] },
  things: ['approval `approvalId` ← nessie_approvals_list'],
  rules: [
    'Open the frozen request with nessie_approval_get. Show the person what will happen and ask for their choice.',
    'Use nessie_approval_decide with the reviewed `expectedVersionId` when the request has a draft version.',
    'For direct reconciliation, nessie_agent_core_reconcile also needs `agents_write` and both reviewed version IDs.',
    'When a version changes, show the new draft before asking for another decision.',
    'Platform superusers read the bundle with nessie_platform_skill_get. Save or check with nessie_platform_skill_write. '
      + 'After a clean check, nessie_platform_skill_publish requests a decision in Nessie. Only the signed-in '
      + 'operator can confirm it. Compare the live page text before reporting success.',
  ],
  elsewhere: [
    { section: 'documents', for: 'request publication of a document draft' },
    { section: 'agents', for: 'read or edit agent settings' },
  ],
  toolSetHash: 'c01f0a803c376def',
}
