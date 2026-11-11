import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { captureBoardResearchAuthorization, prepareBoardResearchSponsor,
  stripServerOwnedTriggerConfig } from '@nessie/team-admin'
import { resolveDeepCrmPerson } from '@nessie/runtime'
import { boardResearchFixture } from './board-research-fixture.js'

const reason = (expected: string) => (error: unknown) => {
  assert.equal((error as { authorityReason?: string }).authorityReason, expected)
  return true
}

test('original sponsor is separate from machine actor and consumes current custody without HTTP or membership mirrors', async t => {
  const f = await boardResearchFixture(t)
  const prepared = await prepareBoardResearchSponsor(f.prisma,
    { authorization: f.authorization, triggerId: f.trigger.id }, f.authority.admission)
  const requests = f.authority.requestCount()
  await f.prisma.$transaction(tx => prepared.consume(tx, {}))
  assert.equal(f.authority.requestCount(), requests, 'consume does not perform network admission under locks')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.deepEqual(stripServerOwnedTriggerConfig({ boardResearchAuthorization: f.authorization }), {})
  const fake = { ...f.actor, actor: { actorType: 'agent' as const, actorId: f.researcher.id },
    actionContext: { ...f.actor.actionContext, effectiveUserId: f.person.id } }
  await assert.rejects(f.prisma.$transaction(tx => captureBoardResearchAuthorization(tx, {
    actor: fake, organizationId: f.organization.id, projectId: f.project.id, boardId: f.board.id,
    researcherAgentId: f.researcher.id, policy: f.policy, ruleConfig: { ...f.config, boardResearch: f.policy }, targetChannelId: f.channel.id,
  })), reason('missing'))
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.authorization.origin.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.prisma.$transaction(tx => prepared.consume(tx, {})), reason('revoked'))
  await f.authority.issueSuccessor(f.person.id)
  await assert.rejects(prepareBoardResearchSponsor(f.prisma,
    { authorization: f.authorization, triggerId: f.trigger.id }, f.authority.admission), reason('revoked'))
})

test('unavailable, absent, changed scope, unbound model and provider descriptor drift refuse distinctly', async t => {
  const f = await boardResearchFixture(t)
  await assert.rejects(prepareBoardResearchSponsor(f.prisma,
    { authorization: null, triggerId: f.trigger.id }, f.authority.admission), reason('missing'))
  f.authority.setUnavailable(true)
  await assert.rejects(prepareBoardResearchSponsor(f.prisma,
    { authorization: f.authorization, triggerId: f.trigger.id }, f.authority.admission), reason('unavailable'))
  f.authority.setUnavailable(false)
  const prepared = await prepareBoardResearchSponsor(f.prisma,
    { authorization: f.authorization, triggerId: f.trigger.id }, f.authority.admission)
  await f.prisma.agent.update({ where: { id: f.researcher.id }, data: { localInferenceBindingId: null } })
  await assert.rejects(f.prisma.$transaction(tx => prepared.consume(tx, {})), reason('local_required'))
  await f.prisma.agent.update({ where: { id: f.researcher.id }, data: { localInferenceBindingId: f.binding.id } })
  await f.prisma.toolRegistryEntry.update({ where: { id: f.tools[0]!.id }, data: { description: 'Changed descriptor' } })
  await assert.rejects(f.prisma.$transaction(tx => prepared.consume(tx,
    { registryEntryId: f.tools[0]!.id })), reason('changed'))
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { config: {
    ...f.config, boardResearch: f.policy, boardResearchAuthorization: { ...f.authorization, id: randomUUID() },
  } as unknown as Prisma.InputJsonValue } })
  await assert.rejects(f.prisma.$transaction(tx => prepared.consume(tx, {})), reason('revoked'))
})

test('human readback selection cannot relabel a provider mutation, paired author or another board', async t => {
  const f = await boardResearchFixture(t)
  const capture = (policy = f.policy, actor = f.actor, boardId = f.board.id) => f.prisma.$transaction(tx =>
    captureBoardResearchAuthorization(tx, { actor, policy, organizationId: f.organization.id,
      projectId: f.project.id, boardId, researcherAgentId: f.researcher.id,
      ruleConfig: { ...f.config, boardResearch: policy }, targetChannelId: f.channel.id }))
  await assert.rejects(capture({ ...f.policy, crmReadRegistryEntryIds: [f.tools[1]!.id] }), reason('changed'))
  await assert.rejects(capture(f.policy, { ...f.actor, actionContext: { ...f.actor.actionContext,
    agentCredentialId: randomUUID() } }), reason('missing'))
  await assert.rejects(capture(f.policy, f.actor, randomUUID()), reason('changed'))
  const ordinary = resolveDeepCrmPerson({ ...f.actor, actor: { actorType: 'agent', actorId: f.researcher.id },
    actionContext: { requestId: randomUUID(), purpose: 'ticket.work' } },
  { externalOrgId: f.organization.externalOrgId!, externalTeamId: f.team.externalTeamId! })
  assert.equal('refusal' in ordinary && ordinary.refusal, 'no_person')
})
