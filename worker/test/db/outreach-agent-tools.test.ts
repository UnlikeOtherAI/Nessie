import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  APPROVAL_ACTIONS,
  ApprovalGateMetadataSchema,
  OUTREACH_CARD_WORDS,
  OutreachBatchPreviewSchema,
  outreachBatchCardBlocks,
} from '@nessie/schemas'
import { outreachBatchPreview } from '@nessie/team-admin'

import {
  BATCH_TRANSLATION_OFF,
  runClientsBatchProposeTool,
  runClientsTemplateListTool,
} from '../../src/run/pa-tools/clients-batch-tool.js'
import { withOutreachAgent, type OutreachAgentFixture } from './outreach-agent-fixture.js'

/*
 * `clients_batch_propose` and `clients_template_list` against the database
 * (docs/standards/outreach.md → "Agent tools"): one proposal is one batch and
 * one `clients.batch.send` card for somebody who manages the channel; a live
 * person's own turn reads plain recipients as them, any other run stores the
 * definition only; translating needs the team's translation; nothing is sent.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

const RECIPIENTS = [
  { name: 'Jana Nováková', to: '+420777123456' },
  { name: 'Lukas Bauer', to: '+491701234567' },
  { name: 'Sam O’Neil', to: '+447700900123' },
]

/** What the agent might write: other languages, slang and misspellings go out exactly as written. */
const BODIES = {
  czech: { body: 'Dobrý den {{first_name}}, v sobotu máme zavřeno. Omlouváme se!', language: 'cs' },
  german: { body: 'Hallo {{first_name}}, am Samstag bleibt der Saal geschlossen.', language: 'de' },
  slang: { body: 'yo {{first_name}} we r shut sat, soz!! 🙈', language: 'en' },
  misspelled: { body: 'Helo {{first_name}}, the rom is clossed on saterday, sory', language: 'en' },
} as const

const propose = (fixture: OutreachAgentFixture, userId: string | null, extra: Record<string, unknown> = {}) =>
  fixture.toolContext({ userId }).then(async (context) => ({
    context,
    output: (await runClientsBatchProposeTool(context, {
      audience: { recipients: RECIPIENTS }, body: BODIES.czech.body, name: 'Sobotní uzavírka', purpose: 'service',
      sourceLanguage: 'cs', ...extra,
    })).outputPreview,
  }))

const proposalOf = async (fixture: OutreachAgentFixture, batchId: string) => {
  const approval = await fixture.prisma.approvalRequest.findFirstOrThrow({
    where: { action: APPROVAL_ACTIONS.clientsBatchSend, organizationId: fixture.organizationId,
      context: { path: ['batchId'], equals: batchId } },
  })
  const cards = await fixture.prisma.message.findMany({ where: { threadId: fixture.threadId,
    metadata: { path: ['approvalGate', 'approvalId'], equals: approval.id } } })
  const context = approval.context as { batchId: string; preview: unknown; teamId: string }
  return { approval, cards, context: { ...context,
    preview: context.preview === null ? null : OutreachBatchPreviewSchema.parse(context.preview) } }
}

databaseTest('a manager’s own turn proposes a batch they read and approve, in every language as written', async () => {
  await withOutreachAgent(async (fixture) => {
    for (const [kind, { body, language }] of Object.entries(BODIES)) {
      const { context, output } = await propose(fixture, fixture.managerId, { body, name: `Closure ${kind}`,
        sourceLanguage: language })
      const result = JSON.parse(output.split('\n')[0]!) as { batchId: string; recipients: number; status: string }
      assert.equal(result.status, 'proposed')
      assert.equal(result.recipients, 3, kind)
      assert.match(output, /It waits for your Send on its card; nothing is sent before that\./u)

      const batch = await fixture.prisma.outreachBatch.findUniqueOrThrow({ where: { id: result.batchId },
        include: { renderings: true } })
      assert.equal(batch.status, 'proposed')
      assert.equal(batch.proposedByAgentId, fixture.agentId)
      assert.equal(batch.proposedInRunId, context.run.id)
      assert.equal(batch.createdByUserId, fixture.managerId)
      assert.equal(batch.audienceState, 'ready')
      assert.equal(batch.body, body, 'the body is stored as written')
      assert.deepEqual(batch.renderings.map((row) => row.body), [body])

      const { approval, cards, context: card } = await proposalOf(fixture, batch.id)
      assert.equal(approval.requiredApproverUserId, fixture.managerId)
      assert.equal(approval.runId, context.run.id)
      assert.equal(approval.agentId, fixture.agentId)
      assert.equal(cards.length, 1, 'one card, in the room the agent works in')
      assert.equal(ApprovalGateMetadataSchema.parse((cards[0]!.metadata as { approvalGate: unknown }).approvalGate)
        .action, APPROVAL_ACTIONS.clientsBatchSend)
      // What the card shows is the preview the review dialog builds, and it renders in the closed vocabulary.
      assert.equal(card.teamId, fixture.teamId)
      assert.deepEqual(card.preview, await outreachBatchPreview(fixture.prisma, fixture, batch.id))
      const sample = card.preview!.languages[0]!.sample!.body
      // The sample is one recipient's message, merged, with every other word as the agent wrote it.
      assert.ok(['Jana', 'Lukas', 'Sam'].some((first) => sample === body.replace('{{first_name}}', first)), sample)
      assert.ok(outreachBatchCardBlocks(card.preview!, 'cs').length > 2)
      assert.equal((approval.context as { headline: string }).headline,
        OUTREACH_CARD_WORDS['en-GB'].title.replace('{{name}}', `Closure ${kind}`))
      assert.equal(await fixture.prisma.queueJob.count({ where: { idempotencyKey: { startsWith:
        `outreach-send:${batch.id}` } } }), 0, 'nothing is sent by a proposal')
    }
  })
})

databaseTest('a run nobody is live in stores the definition only, for the channel manager to read', async () => {
  await withOutreachAgent(async (fixture) => {
    const { output } = await propose(fixture, null)
    const result = JSON.parse(output.split('\n')[0]!) as { batchId: string; recipients: number | null }
    assert.equal(result.recipients, null)
    assert.match(output, /Who it reaches is worked out when the approver presses Send\./u)
    assert.match(output, /It waits for (Mia Manager|the channel manager)’s Send/u)
    const batch = await fixture.prisma.outreachBatch.findUniqueOrThrow({ where: { id: result.batchId } })
    assert.equal(batch.status, 'proposed')
    assert.equal(batch.createdByUserId, null)
    assert.equal(batch.audienceState, 'none')
    assert.equal(await fixture.prisma.outreachRecipient.count({ where: { batchId: batch.id } }), 0)
    const { approval, cards, context } = await proposalOf(fixture, batch.id)
    assert.equal(approval.requiredApproverUserId, fixture.managerId)
    assert.equal(context.batchId, batch.id)
    assert.equal(context.preview, null)
    assert.equal(cards[0]!.content, OUTREACH_CARD_WORDS['en-GB'].title.replace('{{name}}', 'Sobotní uzavírka'))
    assert.equal((approval.context as { audience: string }).audience,
      `${OUTREACH_CARD_WORDS['en-GB'].recipients}: ${OUTREACH_CARD_WORDS['en-GB'].audienceOnSend}`)
  })
})

databaseTest('a responder’s batch is approved by the manager, in the manager’s language', async () => {
  await withOutreachAgent(async (fixture) => {
    await fixture.prisma.user.update({ where: { id: fixture.managerId }, data: { preferences: { language: 'cs' } } })
    const { output } = await propose(fixture, fixture.responderId)
    const { batchId } = JSON.parse(output.split('\n')[0]!) as { batchId: string }
    const { approval } = await proposalOf(fixture, batchId)
    assert.equal(approval.requiredApproverUserId, fixture.managerId)
    assert.equal((approval.context as { headline: string }).headline, 'Odeslat Sobotní uzavírka?')
    const batch = await fixture.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batchId } })
    // The responder read it; the manager's press reads it again as them.
    assert.equal((batch.audienceProgress as { byUserId: string }).byUserId, fixture.responderId)
  })
})

databaseTest('translating is refused while the team has no translation, and proposed once it has', async () => {
  await withOutreachAgent(async (fixture) => {
    const before = await fixture.prisma.outreachBatch.count({ where: { organizationId: fixture.organizationId } })
    assert.equal(await refusal(propose(fixture, fixture.managerId, { translate: true })), BATCH_TRANSLATION_OFF)
    assert.equal(await fixture.prisma.outreachBatch.count({ where: { organizationId: fixture.organizationId } }),
      before, 'nothing is left behind')
    await fixture.prisma.commsTranslationPolicy.create({ data: { enabled: true, modelTier: 'low',
      teamId: fixture.teamId } })
    const { output } = await propose(fixture, fixture.managerId, { translate: true })
    const { batchId } = JSON.parse(output.split('\n')[0]!) as { batchId: string }
    assert.equal((await fixture.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batchId } })).translate, true)
  })
})

databaseTest('a replayed call proposes nothing more', async () => {
  await withOutreachAgent(async (fixture) => {
    const toolCallId = randomUUID()
    const context = await fixture.toolContext({ toolCallId, userId: fixture.managerId })
    const args = { audience: { recipients: RECIPIENTS }, body: BODIES.slang.body, name: 'Once', purpose: 'service' }
    await runClientsBatchProposeTool(context, args)
    const again = await runClientsBatchProposeTool(context, args)
    assert.match(again.outputPreview, /^This batch was already proposed/u)
    assert.equal(await fixture.prisma.outreachBatch.count({ where: { name: 'Once' } }), 1)
    assert.equal(await fixture.prisma.approvalRequest.count({ where: { toolCallId } }), 1)
  })
})

databaseTest('a replayed call still answers after its channel may no longer take a new batch', async () => {
  await withOutreachAgent(async (fixture) => {
    const context = await fixture.toolContext({ userId: fixture.managerId })
    const args = { audience: { recipients: RECIPIENTS }, body: BODIES.slang.body, name: 'Earlier', purpose: 'service' }
    await runClientsBatchProposeTool(context, args)
    // As a WhatsApp proposal made before new WhatsApp batches were refused: the channel is not SMS or email.
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.smsEndpointId }, data: { provider: 'facebook' } })
    const again = await runClientsBatchProposeTool(context, args)
    assert.match(again.outputPreview, /^This batch was already proposed/u)
    assert.equal(await fixture.prisma.outreachBatch.count({ where: { name: 'Earlier' } }), 1)
    // A new call on that channel is still refused.
    assert.equal(await refusal(propose(fixture, fixture.managerId)),
      'You were not added to an SMS or email channel, so you cannot propose a batch.')
  })
})

databaseTest('an audience nobody in it can be sent proposes nothing', async () => {
  await withOutreachAgent(async (fixture) => {
    const message = await refusal(propose(fixture, fixture.managerId, { name: 'Nobody',
      audience: { recipients: [{ to: 'not a number' }, { to: 'call me maybe' }] } }))
    assert.equal(message, 'Nobody in that audience can be sent this (noAddress 2). Nothing was proposed.')
    assert.equal(await fixture.prisma.outreachBatch.count({ where: { name: 'Nobody' } }), 0)
    assert.equal(await fixture.prisma.approvalRequest.count({ where: { organizationId: fixture.organizationId } }), 0)
  })
})

databaseTest('the template list shows the team’s wording for a channel and language', async () => {
  await withOutreachAgent(async (fixture) => {
    await fixture.prisma.messageTemplate.create({ data: {
      defaultLanguage: 'en', mergeFields: [{ key: 'first_name', label: 'First name', source: 'contact:first_name' }],
      name: 'Closure', nameKey: 'closure', organizationId: fixture.organizationId, purpose: 'service',
      teamId: fixture.teamId,
      variants: { create: [
        { body: 'Hi {{first_name}}, we are closed.', channel: 'sms', language: 'en' },
        { body: 'Dobrý den {{first_name}}, máme zavřeno.', channel: 'sms', language: 'cs' },
        { approvalState: 'submitted', body: 'Hi {{first_name}}', channel: 'whatsapp', language: 'en' },
      ] },
    } })
    const context = await fixture.toolContext({ userId: fixture.managerId })
    const listed = JSON.parse((await runClientsTemplateListTool(context, { channel: 'sms', language: 'cs-CZ' }))
      .outputPreview) as Array<{ name: string; fields: string[]; variants: Array<{ language: string }> }>
    assert.deepEqual(listed.map((row) => row.name), ['Closure'])
    assert.deepEqual(listed[0]!.fields, ['first_name'])
    assert.deepEqual(listed[0]!.variants.map((row) => row.language), ['cs'])
    const whatsapp = JSON.parse((await runClientsTemplateListTool(context, { channel: 'whatsapp' })).outputPreview) as
      Array<{ variants: Array<{ approvalState: string }> }>
    assert.equal(whatsapp[0]!.variants[0]!.approvalState, 'submitted')
    assert.match((await runClientsTemplateListTool(context, { language: 'de' })).outputPreview, /no message templates/u)
  })
})
