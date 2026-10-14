import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { runEmailTriggerSetupTool } from '../../src/run/pa-tools/email-trigger-setup.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('the live PA setup writer stamps an exact watch and preserves legacy notifications and account routing', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `email-setup-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Selected team anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const makeMailbox = (address: string) => prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, ownerUserId: user.id, createdByUserId: user.id,
    address, username: address, imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  const account = await makeMailbox('receiving@example.test')
  const correspondent = await makeMailbox('correspondent@example.test')
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: account.id, agentId: agent.id,
    organizationId: organization.id, grantedByUserId: user.id } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { effectiveUserId: user.id, requestId: randomUUID() } })
  const context = { prisma, agentId: agent.id, agentKind: 'personal_assistant', actorContext: actor,
    run: { id: randomUUID(), interactive: true }, atRestEncryptionKeyRing: 'synthetic-email-setup-key-not-a-secret',
    channel: { id: randomUUID(), organizationId: organization.id, owningTeamId: team.id,
      systemChannelType: 'personal_assistant' } } as unknown as BuiltinToolRuntimeContext
  const input = { agentId: agent.id, account: { kind: 'mailbox', id: account.id },
    senderAccount: { kind: 'mailbox', id: correspondent.id }, name: 'Decisions watch',
    instructions: 'Only review the decision and ask before sharing it.', replyBehavior: 'automatic' }
  const before = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: account.id } })
  const saved = JSON.parse((await runEmailTriggerSetupTool(context, input, true)).outputPreview)
  assert.equal(saved.kind, 'trigger')
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: saved.trigger.id } })
  const config = row.config as Record<string, unknown>
  assert.deepEqual(config['emailSource'], { version: 1, account: input.account, senderAccount: input.senderAccount })
  assert.equal(config['emailReplyBehavior'], 'automatic', 'a preference is stored, never an approval')
  assert.equal(Object.hasOwn(config, 'approved'), false)
  assert.equal(config['prompt'], input.instructions)
  const legacy = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'event',
    name: 'Existing notification', targetChannelId: row.targetChannelId, targetThreadId: row.targetThreadId,
    config: { events: ['comms.email.received'], filter: { connectionId: account.id, source: 'mailbox' },
      prompt: 'Keep this earlier notification unchanged.', createdByUserId: user.id,
      launchOrigin: config['launchOrigin'] as never } } })
  const again = JSON.parse((await runEmailTriggerSetupTool(context, input, true)).outputPreview)
  assert.equal(again.trigger.id, row.id, 'same source and destination reuse the existing real trigger')
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: legacy.id } })).config, legacy.config)
  assert.deepEqual((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: account.id } })).mailAutomationSettings,
    before.mailAutomationSettings)
  for (const refused of [{ ...context, run: { ...context.run, interactive: false } },
    { ...context, channel: { ...context.channel, systemChannelType: null } },
    { ...context, actorContext: { ...actor, actionContext: { ...actor.actionContext, effectiveUserId: randomUUID() } } }]) {
    await assert.rejects(runEmailTriggerSetupTool(refused as BuiltinToolRuntimeContext, input, true), /live private/)
    await assert.rejects(runEmailTriggerSetupTool(refused as BuiltinToolRuntimeContext, input, false), /live private/)
  }
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: agent.id } }), 2)
})
