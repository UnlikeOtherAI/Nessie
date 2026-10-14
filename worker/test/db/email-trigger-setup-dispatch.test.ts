import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { globalAgentHomeKey } from '@nessie/schemas'
import { BUILTIN_TOOL_DEFINITIONS, parseEmailTriggerSetupArgs } from '@nessie/runtime'
import { AGENT_DESIGNER_BLUEPRINT, AGENT_DESIGNER_SLUG } from '@nessie/team-admin'
import { emailReplyFixture } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('registered setup verbs dispatch on real PA/Designer home turns and refuse captured unattended requesters', async t => {
  const f = await emailReplyFixture(t)
  const pa = { prisma: f.prisma, agentId: f.agent.id, agentKind: 'personal_assistant', actorContext: f.actor,
    channel: { ...f.channel, owningTeamId: f.team.id }, runContext: { agent: f.agent, channel: f.channel },
    run: { id: randomUUID(), threadId: f.thread.id, interactive: true, originatingUserId: f.owner.id },
    atRestEncryptionKeyRing: 'synthetic-email-trigger-key' } as unknown as BuiltinToolRuntimeContext
  const designer = { ...pa, agentKind: 'shared', channel: { ...pa.channel, systemChannelType: 'system_agent' },
    runContext: { ...pa.runContext, agent: { ...f.agent, agentKind: 'shared', systemSlug: AGENT_DESIGNER_SLUG },
      channel: { ...f.channel, systemChannelType: 'system_agent', dmKey: globalAgentHomeKey({
        organizationId: f.org.id, userId: f.owner.id, slug: AGENT_DESIGNER_SLUG }) } } } as BuiltinToolRuntimeContext
  const args = { agentId: f.agent.id, account: f.source.account, senderAccount: f.source.senderAccount,
    name: f.trigger.name, instructions: f.config.prompt, replyBehavior: 'automatic',
    targetChannelId: f.channel.id, targetThreadId: f.thread.id }
  for (const face of [pa, designer]) {
    for (const name of ['email_trigger_setup_read', 'email_trigger_setup']) {
      assert.ok(BUILTIN_TOOL_DEFINITIONS.some(tool => tool.id === name && tool.requiresLiveRequester))
      assert.ok(AGENT_DESIGNER_BLUEPRINT.identityToolIds.includes(name))
      const input = name.endsWith('_read') ? { agentId: f.agent.id } : args
      const result = await dispatchMailTool(name, parseEmailTriggerSetupArgs(name, input), face, 'Email setup')
      assert.equal(result?.success, true, JSON.stringify(result))
      const unattended = await dispatchMailTool(name, input, { ...face, run: { ...face.run, interactive: false } }, '')
      assert.equal(unattended?.success, false)
      assert.match(String(unattended?.output), /live private/)
    }
  }
  assert.equal(await f.prisma.agentTrigger.count({ where: { agentId: f.agent.id } }), 1)
})
