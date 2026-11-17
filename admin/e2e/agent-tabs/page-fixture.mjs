import { AgentPageSchema, AgentPageLiveSchema, agentPageOptionalMembers } from '@nessie/schemas'

/** Reuse fixture members; every unavailable operation has an explicit refusal. */
export const agentPageFixture = (record, members = {}) => {
  const outcomes = { ...members }
  if (!outcomes.publicationStanding && outcomes.publication) {
    const { publishable, notPublishableReason } = outcomes.publication
    outcomes.publicationStanding = { publishable, notPublishableReason }
  }
  delete outcomes.publication
  return AgentPageSchema.parse({ record, ...outcomes,
    refusals: Object.fromEntries(agentPageOptionalMembers.filter(key => outcomes[key] === undefined)
      .map(key => [key, { status: 404, code: 'NOT_FOUND', message: 'Operation outside this fixture' }])),
  })
}

export const agentPageLiveFixture = page => AgentPageLiveSchema.parse({
  status: page.status, availability: page.availability,
  refusals: Object.fromEntries(['status', 'availability']
    .filter(key => page.refusals?.[key]).map(key => [key, page.refusals[key]])),
})
