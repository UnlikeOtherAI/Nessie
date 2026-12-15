import assert from 'node:assert/strict'
import test from 'node:test'
import { OutcomeJobSetupProposalSchema } from '@nessie/schemas'
import { proposalCard } from './card.js'

test('approval card names team members and pinned model routes', () => {
  const leadId = '11111111-1111-4111-8111-111111111111'
  const specialistId = '22222222-2222-4222-8222-222222222222'
  const profileId = '33333333-3333-4333-8333-333333333333'
  const proposal = OutcomeJobSetupProposalSchema.parse({
    scope: { resourceRefs: ['brief'], allowedActions: ['read'], audience: { kind: 'private' } },
    budget: { currency: 'USD', maxTokens: 1000 },
    proposedAgents: [], members: [{ coordinatorAgentId: leadId, specialistAgentId: specialistId,
      purpose: 'Check the brief', lifetime: 'borrowed', routingProfileId: profileId }],
    deliverables: ['Checked answer'],
  })
  const card = proposalCard(proposal, 'Checked answer', new Map([
    [leadId, 'Delivery Manager'], [specialistId, 'Researcher'],
  ]), new Map([[profileId, 'Careful model (provider/model)']]), leadId)
  const rendered = JSON.stringify(card.blocks)
  assert.match(rendered, /Delivery Manager → Researcher/)
  assert.match(rendered, /Careful model \(provider\/model\)/)
  assert.doesNotMatch(rendered, new RegExp(specialistId))
  assert.doesNotMatch(rendered, /1000|tokens|USD|Cost estimate|Budget:/i)
})
