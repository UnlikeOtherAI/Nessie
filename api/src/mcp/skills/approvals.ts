import type { SectionSkill } from './skill.js'

export const approvalsSkill: SectionSkill = {
  id: 'approvals',
  section: 'approvals',
  title: 'Approvals',
  when: 'Review requests waiting for a decision, including document publication and agent instruction drafts.',
  scopes: { read: ['approvals_read'], change: ['approvals_write', 'agents_write'] },
  things: ['approval `approvalId` ← nessie_approvals_list'],
  rules: [
    'Open the frozen request with nessie_approval_get. Show the person what will happen and ask for their choice.',
    'Use nessie_approval_decide with the reviewed `expectedVersionId` when the request has a draft version.',
    'For instruction drafts, nessie_agent_core_reconcile needs both reviewed version IDs and the `agents_write` scope.',
    'When a version changes, show the new draft before asking for another decision.',
  ],
  elsewhere: [
    { section: 'documents', for: 'request publication of a document draft' },
    { section: 'agents', for: 'read or edit agent settings' },
  ],
  toolSetHash: '382d8fa75e277afc',
}
