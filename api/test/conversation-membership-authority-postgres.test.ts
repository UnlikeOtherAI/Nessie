import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentAccessUnavailableError } from '@nessie/runtime'
import { addMemberToChannel, removeMemberFromChannel } from '../src/services/channel-members.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { resumeAgentTrigger, TriggerResumeError } from '../src/services/trigger-crud.js'
import { seedRunConversationAuthority } from './fixtures/run-conversation-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Add member uses the live selected-team UOA directory without persisting membership or profile copies', async t => {
  const f = await seedRunConversationAuthority(t)
  const actor = await f.actorFor()
  const directory = createUoaIdentityDirectory({ rosterDeps: f.authority.deps })
  const add = (userId: string) => addMemberToChannel(f.prisma, actor, { channelId: f.channel.id, userId }, directory)
  assert.equal((await add(f.colleague.id)).kind, 'changed')
  assert.equal(await f.prisma.channelMember.count({ where: { channelId: f.channel.id, userId: f.colleague.id } }), 1)
  assert.equal((await add(f.foreign.id)).kind, 'target_not_in_organization')
  assert.equal((await removeMemberFromChannel(f.prisma, actor,
    { channelId: f.channel.id, userId: f.colleague.id })).kind, 'changed')
  f.people.find(person => person.id === f.colleague.id)!.teamIds = []
  assert.equal((await add(f.colleague.id)).kind, 'target_not_in_organization', 'a previous directory read grants nothing')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  const retained = await f.prisma.user.findUniqueOrThrow({ where: { id: f.colleague.id } })
  assert.equal(retained.email, null)
  assert.equal(retained.displayName, null)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: actor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(add(f.admin.id))
  assert.equal(await f.prisma.channelMember.count({ where: { channelId: f.channel.id, userId: f.admin.id } }), 0)
})

dbTest('Resume admits the saved owner, not the administrator pressing it; revoked originals stay paused', async t => {
  const f = await seedRunConversationAuthority(t)
  const original = await f.actorFor()
  const resumer = await f.actorFor(f.admin.id)
  const trigger = await f.prisma.agentTrigger.create({ data: { agentId: f.agent.id, type: 'interval',
    enabled: false, status: 'paused', targetChannelId: f.channel.id, targetThreadId: f.thread.id,
    config: { createdByUserId: f.owner.id, interval_minutes: 60, launchOrigin: {
      organizationId: f.organization.id, projectId: f.project.id, teamId: f.team.id, userId: f.owner.id,
      uoaIdentity: original.actionContext.uoaIdentity,
    } },
  } })
  const scope = { organizationId: f.organization.id, triggerId: trigger.id }
  const resume = () => resumeAgentTrigger(f.prisma, scope, null, resumer)
  assert.equal((await resume())?.status, 'active')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  await f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false, status: 'paused' } })
  const fetch = f.authority.deps.fetchImpl
  f.authority.deps.fetchImpl = async () => { throw new Error('fixture authority outage') }
  try {
    await assert.rejects(resume(), AgentAccessUnavailableError)
  } finally {
    f.authority.deps.fetchImpl = fetch
  }
  await f.prisma.channelMember.deleteMany({ where: { channelId: f.channel.id, userId: f.owner.id } })
  await assert.rejects(resume(), TriggerResumeError)
  await f.prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.owner.id } })
  await f.prisma.agentBinding.deleteMany({ where: { agentId: f.agent.id, channelId: f.channel.id } })
  await assert.rejects(resume(), TriggerResumeError)
  await f.prisma.agentBinding.create({ data: { agentId: f.agent.id, channelId: f.channel.id } })
  await f.prisma.uoaAssuranceCredential.update({
    where: { id: original.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(resume(), TriggerResumeError)
  assert.equal((await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).status, 'paused')
})
