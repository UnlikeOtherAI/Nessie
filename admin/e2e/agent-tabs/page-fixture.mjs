import { AgentPageSchema, AgentPageLiveSchema } from '@nessie/schemas'

/** Reuse fixture members; every unavailable operation has an explicit refusal. */
export const agentPageFixture = (record, members = {}) => AgentPageSchema.parse({
  record, ...members, refusals: Object.fromEntries([
    'documents', 'attention', 'status', 'availability', 'mailbox', 'publication', 'funding',
  ].filter(key => members[key] === undefined).map(key => [key, {
    status: 404, code: 'NOT_FOUND', message: 'Operation outside this fixture',
  }])),
})

export const agentPageLiveFixture = page => AgentPageLiveSchema.parse({
  status: page.status, availability: page.availability,
  refusals: Object.fromEntries(['status', 'availability']
    .filter(key => page.refusals?.[key]).map(key => [key, page.refusals[key]])),
})
