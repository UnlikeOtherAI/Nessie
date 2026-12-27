import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { AgentModelOptionSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { localInferenceTeamShareAllows, updateAgentRecord } from '@nessie/team-admin'

import { projectAgentLocalInferenceAvailability } from '../src/services/local-inference-availability.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { createUoaWorkerAuthorityFixture } from '../../worker/test/db/uoa-worker-authority-fixture.js'
import { codexModel, DIGEST, seedCliWorld } from './local-cli-host.fixture.js'

/**
 * A team agent on its owner's own Codex plan: only in a team UOA approved for shared inference, only
 * that owner, only where they said yes for that one agent, and only their own sign-in
 * (docs/standards/local-cli-engines.md → "Funding and sharing").
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const world = async (t: TestContext) => {
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  const heartbeat = (model: Record<string, unknown> = codexModel()) => w.prisma.localInferenceHost.update({
    where: { id: hostId },
    data: { inventory: [model] as never, inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  await heartbeat()
  await w.prisma.teamMember.createMany({ data: [
    { teamId: w.team.id, userId: w.ownerId }, { teamId: w.team.id, userId: w.teammateId }] })
  const externalOrgId = `own-plan-org-${randomUUID()}`
  const externalTeamId = `own-plan-team-${randomUUID()}`
  await w.prisma.organization.update({ where: { id: w.organizationId }, data: { externalOrgId } })
  await w.prisma.team.update({ where: { id: w.team.id }, data: { externalOrgId, externalTeamId } })
  const users = []
  for (const id of [w.teammateId, w.ownerId]) {
    users.push(await w.prisma.user.update({ where: { id }, data: { uoaSub: `own-plan-${id}` },
      select: { id: true, uoaSub: true } }))
  }
  const uoa = await createUoaWorkerAuthorityFixture(w.prisma, { organizationId: w.organizationId, teamId: w.team.id,
    externalOrganizationId: externalOrgId, externalTeamId, users })
  Object.assign(w.uoa, { admission: uoa.admission, cleanup: uoa.cleanup, identity: uoa.identity })
  await uoa.openSignIn(w.ownerId)
  const grant = randomUUID()
  uoa.setInferenceGrant(grant)
  const agentOf = (ownerUserId: string, visibility: 'team' | 'private' = 'team') => w.prisma.agent.create({ data: {
    name: `Helper ${randomUUID()}`, organizationId: w.organizationId, ownerUserId, projectId: w.project.id,
    role: 'assistant', teamId: w.team.id, visibility } })
  const prepare = (agentId: string, body: Record<string, unknown> = {}) => w.app.inject({ method: 'POST',
    url: `/api/v1/inference/agents/${agentId}/local-inference/prepare`,
    payload: { hostId, manifestDigest: DIGEST, modelName: 'cli:codex', ...body } })
  /** The signed-in person, as the request that edits the agent carries them. */
  const editor = async (userId = w.ownerId) => {
    const uoaIdentity = uoa.identity(userId)
    const sourceActor = await uoa.prepare({ actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: w.organizationId, teamId: w.team.id },
      actionContext: { requestId: randomUUID(), teamId: w.team.id, uoaIdentity },
    } as unknown as AuthorizedActionContext)
    return { organizationId: w.organizationId, userId, teamId: w.team.id, uoaIdentity, sourceActor,
      assuranceResolver: uoa.resolver }
  }
  const update = async (agentId: string, change: { localInferenceBindingId?: string | null; ownerUserId?: string }) =>
    updateAgentRecord(w.prisma, agentId, await editor(), { organizationId: w.organizationId, ...change }, undefined,
      { humanAuthority: uoa.admission })
  /** The owner says yes and saves, as the form does. */
  const connect = async (agentId: string) => {
    const prepared = await prepare(agentId, { ownPlanForTeam: true })
    assert.equal(prepared.statusCode, 200, prepared.body)
    const bindingId = prepared.json().data.bindingId as string
    await update(agentId, { localInferenceBindingId: bindingId })
    return bindingId
  }
  const allows = (agentId: string, input: { bindingId?: string; teamId?: string } = {}) =>
    localInferenceTeamShareAllows(w.prisma, { agentId, hostId, organizationId: w.organizationId,
      teamId: w.team.id, ...input })
  return { ...w, agentOf, allows, connect, grant, heartbeat, hostId, prepare, update,
    setGrant: uoa.setInferenceGrant, humanAuthority: uoa.admission }
}

dbTest('in an approved team, only the owner of an agent is offered their own Codex for it', async t => {
  const w = await world(t)
  const mine = await w.agentOf(w.ownerId)
  const secret = await w.agentOf(w.ownerId, 'private')
  const theirs = await w.agentOf(w.teammateId)
  const own = async (input: { agentId?: string; privateCreate?: boolean }) => {
    const [option] = await listLocalInferenceModelOptions(w.prisma, { organizationId: w.organizationId,
      teamId: w.team.id, userId: w.ownerId, humanAuthority: w.humanAuthority, ...input })
    const parsed = AgentModelOptionSchema.parse(option)
    assert.equal(parsed.teamCodex, undefined)
    return parsed.ownCodex === true
  }
  assert.equal(await own({ agentId: mine.id }), true)
  assert.equal(await own({}), true, 'a new team agent will be theirs')
  assert.equal(await own({ agentId: secret.id }), false, 'a private agent needs no permission')
  assert.equal(await own({ privateCreate: true }), false)
  assert.equal(await own({ agentId: theirs.id }), false, 'nobody lends a plan to a colleague\'s agent')
  w.setGrant(null)
  assert.equal(await own({ agentId: mine.id }), false, 'the team must be approved for shared inference')
  assert.equal(await own({}), false)
  w.setGrant(w.grant)
  await w.prisma.executor.update({ where: { id: w.executor.id }, data: { pairingTeamId: randomUUID() } })
  assert.deepEqual(await listLocalInferenceModelOptions(w.prisma, { organizationId: w.organizationId,
    teamId: w.team.id, userId: w.ownerId, agentId: mine.id, humanAuthority: w.humanAuthority }), [],
  'a computer connected to another team offers nothing here')
})

dbTest('the catalogue marks only the saved agent, computer and build in the owner’s current offer', async t => {
  const w = await world(t)
  const agent = await w.agentOf(w.ownerId)
  const bindingId = await w.connect(agent.id)
  const catalogue = async (agentId = agent.id, userId = w.ownerId) => {
    const rows = await listLocalInferenceModelOptions(w.prisma, { organizationId: w.organizationId,
      teamId: w.team.id, userId, agentId, localInferenceBindingId: bindingId, humanAuthority: w.humanAuthority })
    return AgentModelOptionSchema.array().parse(rows)
  }
  const [saved] = await catalogue()
  assert.equal(saved?.localInferenceBindingId, bindingId)
  assert.equal(saved?.localInferenceHostId, w.hostId)
  assert.equal((await catalogue((await w.agentOf(w.ownerId)).id))[0]?.localInferenceBindingId, undefined)
  assert.deepEqual(await catalogue(agent.id, w.teammateId), [])
  await w.heartbeat({ ...codexModel(), manifestDigest: 'a'.repeat(64) })
  const [changed] = await catalogue()
  assert.equal(changed?.localManifestDigest, 'a'.repeat(64))
  assert.equal(changed?.localInferenceBindingId, undefined)
  await w.heartbeat()
  await w.update(agent.id, { localInferenceBindingId: null })
  assert.equal((await catalogue())[0]?.localInferenceBindingId, undefined, 'a revoked binding cannot match')
})

dbTest('the owner\'s yes puts one team agent on their own Codex, for everyone in the team', async t => {
  const w = await world(t)
  const agent = await w.agentOf(w.ownerId)
  const unasked = await w.prepare(agent.id)
  assert.equal(unasked.statusCode, 403, unasked.body)
  assert.equal(unasked.json().error.code, 'OWN_PLAN_CONFIRMATION_REQUIRED')

  const bindingId = await w.connect(agent.id)
  const saved = await w.prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })
  assert.deepEqual([saved.provider, saved.model, saved.localInferenceBindingId],
    ['local/ollama', 'cli:codex', bindingId])
  assert.equal(await w.allows(agent.id, { bindingId }), true)
  assert.equal(await w.allows(agent.id, { teamId: randomUUID() }), false, 'another team is never reached')
  assert.equal(await w.allows(agent.id, { bindingId: randomUUID() }), false)
  assert.equal(await w.allows((await w.agentOf(w.ownerId)).id), false, 'the yes covers one agent')

  const read = (callerUserId: string) => projectAgentLocalInferenceAvailability(w.prisma, { agentId: agent.id,
    organizationId: w.organizationId, callerUserId, selectedTeamId: w.team.id, humanAuthority: w.humanAuthority })
  for (const person of [w.ownerId, w.teammateId]) {
    const seen = await read(person)
    assert.deepEqual([seen.availability, seen.reason, seen.inference?.computerLabel], ['online', 'ready', 'Mac mini'])
  }
  // Off on the computer is said as that; the permission itself stands and works again when it is back on.
  await w.register({ available: false, reason: 'switched_off' })
  await w.heartbeat()
  assert.deepEqual([(await read(w.teammateId)).reason, await w.allows(agent.id)], ['model_missing', true])
  await w.register({})
  await w.heartbeat()
  assert.equal((await read(w.teammateId)).reason, 'ready')

  await w.update(agent.id, { localInferenceBindingId: null })
  assert.equal(await w.allows(agent.id), false, 'removing the model ends the permission')
  assert.equal((await w.prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: bindingId } })).status,
    'revoked')
})

dbTest('the team\'s approval is asked at the choice, at Save and at every use', async t => {
  const w = await world(t)
  const agent = await w.agentOf(w.ownerId)
  w.setGrant(null)
  const refused = await w.prepare(agent.id, { ownPlanForTeam: true })
  assert.equal(refused.json().error?.code, 'POLICY_DENIED', refused.body)

  w.setGrant(w.grant)
  const prepared = await w.prepare(agent.id, { ownPlanForTeam: true })
  const pending = prepared.json().data.bindingId as string
  w.setGrant(randomUUID())
  await assert.rejects(w.update(agent.id, { localInferenceBindingId: pending }),
    { code: 'AGENT_LOCAL_BINDING_CONFLICT' })

  w.setGrant(w.grant)
  await w.connect(agent.id)
  assert.equal(await w.allows(agent.id), true)
  const reason = async () => (await projectAgentLocalInferenceAvailability(w.prisma, { agentId: agent.id,
    organizationId: w.organizationId, callerUserId: w.ownerId, selectedTeamId: w.team.id,
    humanAuthority: w.humanAuthority })).reason
  // Withdrawn, or withdrawn and given again: the owner chooses again, nothing comes back by itself.
  for (const grant of [null, randomUUID()]) {
    w.setGrant(grant)
    assert.deepEqual([await w.allows(agent.id), await reason()], [false, 'policy_denied'])
  }
})

dbTest('the yes reaches nothing but the owner\'s own Codex sign-in on their own agent', async t => {
  const w = await world(t)
  const theirs = await w.agentOf(w.teammateId)
  const colleague = await w.prepare(theirs.id, { ownPlanForTeam: true })
  assert.notEqual(colleague.statusCode, 200, colleague.body)

  const mine = await w.agentOf(w.ownerId)
  const profileId = randomUUID()
  await w.prisma.localInferenceHost.update({ where: { id: w.hostId }, data: { cliProfileId: profileId } })
  await w.heartbeat({ ...codexModel(), name: `cli:codex:${profileId}` })
  const added = await w.prepare(mine.id, { ownPlanForTeam: true, modelName: `cli:codex:${profileId}` })
  assert.equal(added.json().error?.code, 'POLICY_DENIED', added.body)
  await w.prisma.localInferenceHost.update({ where: { id: w.hostId },
    data: { cliProfileId: null, cliEngine: 'claude-code' } })
  await w.heartbeat({ ...codexModel(), name: 'cli:claude-code', cliEngine: 'claude-code' })
  const claude = await w.prepare(mine.id, { ownPlanForTeam: true, modelName: 'cli:claude-code' })
  assert.equal(claude.json().error?.code, 'POLICY_DENIED', claude.body)
})

dbTest('the database holds a team agent to both recorded permissions', async t => {
  const w = await world(t)
  const agent = await w.agentOf(w.ownerId)
  const assign = async (data: { capabilitySnapshot: object; preparedEditorUserId: string }) => {
    const row = await w.prisma.agentLocalInferenceBinding.create({ data: { organizationId: w.organizationId,
      agentId: agent.id, hostId: w.hostId, modelName: 'cli:codex', manifestDigest: DIGEST, numCtx: 100_000,
      policyVersion: 0, agentEditRevision: agent.updatedAt, status: 'pending', ...data } })
    return w.prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: row.id } })
  }
  const yes = { ownPlanForTeam: true, uoaTeamGrant: w.grant }
  const written = { ...yes, ownPlanForTeam: 'true' }
  await assert.rejects(assign({ capabilitySnapshot: { cliEngine: 'codex' }, preparedEditorUserId: w.ownerId }))
  await assert.rejects(assign({ capabilitySnapshot: written, preparedEditorUserId: w.ownerId }))
  await assert.rejects(assign({ capabilitySnapshot: { ownPlanForTeam: true }, preparedEditorUserId: w.ownerId }))
  await assert.rejects(assign({ capabilitySnapshot: yes, preparedEditorUserId: w.teammateId }))
  await assign({ capabilitySnapshot: yes, preparedEditorUserId: w.ownerId })
})

dbTest('handing the agent to somebody else ends the previous owner\'s plan', async t => {
  const w = await world(t)
  const agent = await w.agentOf(w.ownerId)
  const bindingId = await w.connect(agent.id)
  await w.update(agent.id, { ownerUserId: w.teammateId })
  // The old choice stays on the agent, fenced, so it stops instead of quietly moving to another model.
  const moved = await w.prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })
  assert.deepEqual([moved.ownerUserId, moved.localInferenceBindingId], [w.teammateId, bindingId])
  assert.equal((await w.prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: bindingId } })).status,
    'needs_rebinding')
  assert.equal(await w.allows(agent.id), false)
  // The new owner can still save the agent, but the old choice cannot be put on it again.
  const save = (localInferenceBindingId: string | null) => w.prisma.agent.update({ where: { id: agent.id },
    data: { provider: 'local/ollama', localInferenceBindingId } })
  await save(bindingId)
  await save(null)
  await assert.rejects(save(bindingId))
})
