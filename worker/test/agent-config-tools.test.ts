import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { createNativeKnowledgeProvider, reconcileAgentCoreDocument } from '@nessie/knowledge'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { admitRunAgentCore } from '../src/run/execute/agent-core-admission.js'
import { fileServiceFor } from '../src/run/file-service.js'

import {
  runAgentAvatarGenerateTool,
  runAgentAvatarUpdateTool,
  runAgentReadTool,
  runAgentToolCatalogTool,
  runAgentUpdateTool,
} from '../src/run/pa-tools/agent-config.js'
import {
  suite, orgId, teamId, threadId, otherTeamId, stewardUserId,
  otherMemberUserId, orgOwnerUserId, personOwnedAgentId, teamOwnedAgentId, designerAgentId, withDb, buildContext,
} from './agent-config-fixture.js'

/**
 * The Agent Designer's configuration tools, driven against a real database.
 *
 * These tools exist to do from chat exactly what a person does by clicking, so
 * what matters is that they inherit the SAME refusals — `canEditAgent` and its
 * two narrower field gates, the blueprint-managed refusal, the protected
 * policy-key gate — rather than a second rule that agrees today. A cast Prisma
 * fake would prove the query shape and nothing about the rule.
 *
 * Seed-scoped: this database is shared with concurrently-running suites, so
 * nothing here deletes or counts globally, and the tools touch no queue.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected the tool to refuse')
}

dbTest('agent_read returns configuration and stamps the agent scope', async () => {
  await withDb(async (prisma) => {
    const context = await buildContext(prisma, otherMemberUserId)
    const result = await runAgentReadTool(context, { agentId: personOwnedAgentId })
    assert.match(result.outputPreview, /Original instructions\./)
    assert.match(result.outputPreview, /owner: Designer tools 0 \(active\)/)
    // The read is a scoped source: what the Designer says next inherits it.
    assert.deepEqual(context.consumedSources?.list(), [
      { scopeId: personOwnedAgentId, scopeType: 'agent' },
    ])
  })
})

dbTest('agent_read on a blueprint agent answers config-only', async () => {
  await withDb(async (prisma) => {
    const result = await runAgentReadTool(await buildContext(prisma, otherMemberUserId), {
      agentId: designerAgentId,
    })
    assert.match(result.outputPreview, /Blueprint instructions\./)
    assert.match(result.outputPreview, /managed by Nessie itself/)
    // Activity and other people's channels are not in the projection at all.
    assert.doesNotMatch(result.outputPreview, /channels:/)
  })
})

dbTest('agent_read cannot reach an agent the person could not list', async () => {
  await withDb(async (prisma) => {
    const hidden = await prisma.agent.create({
      data: {
        name: `Private ${suite}`,
        organizationId: orgId,
        ownerUserId: stewardUserId,
        role: 'assistant',
        visibility: 'private',
      },
    })
    assert.match(
      await refusal(
        runAgentReadTool(await buildContext(prisma, otherMemberUserId), { agentId: hidden.id }),
      ),
      /not found/i,
    )
  })
})

dbTest('agent_update cannot publish core instructions with the owner’s acting proof', async () => {
  await withDb(async prisma => {
    const before = await prisma.agent.findUniqueOrThrow({ where: { id: personOwnedAgentId } })
    const result = await runAgentUpdateTool(await buildContext(prisma, stewardUserId), {
      agentId: personOwnedAgentId, systemPrompt: 'Rewritten instructions.', name: 'Changed',
    })
    assert.match(result.outputPreview, /AGENT_CORE_HUMAN_REQUIRED/)
    assert.deepEqual(await prisma.agent.findUniqueOrThrow({ where: { id: personOwnedAgentId } }), before)
  })
})

dbTest('agent_update cannot activate a team computer model on behalf of its owner', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(runAgentUpdateTool(await buildContext(prisma, stewardUserId), {
      agentId: personOwnedAgentId, localInferenceBindingId: personOwnedAgentId,
    }), /computer owner must connect/)
  })
})

dbTest('agent_update inherits every refusal canEditAgent makes', async () => {
  await withDb(async (prisma) => {
    // Not this person's agent, and they are not an organisation owner.
    assert.match(
      await refusal(
        runAgentUpdateTool(await buildContext(prisma, otherMemberUserId), {
          agentId: personOwnedAgentId,
          name: 'Hijacked',
        }),
      ),
      /owned by another person/,
    )

    // A team-owned agent IS editable by an entitled member — the deliberate
    // widening — but claiming it is not.
    await runAgentUpdateTool(await buildContext(prisma, otherMemberUserId), {
      agentId: teamOwnedAgentId,
      role: 'analyst',
    })
    assert.match(
      await refusal(
        runAgentUpdateTool(await buildContext(prisma, otherMemberUserId), {
          agentId: teamOwnedAgentId,
          ownerUserId: otherMemberUserId,
        }),
      ),
      /owner or an organisation owner/,
    )

    // `todosEnabled` keeps its narrower organisation-owner gate.
    assert.match(
      await refusal(
        runAgentUpdateTool(await buildContext(prisma, otherMemberUserId), {
          agentId: teamOwnedAgentId,
          todosEnabled: true,
        }),
      ),
      /organisation owners/,
    )

    // Explicit-grant keys are server-owned for every editor, owners included.
    assert.match(
      await refusal(
        runAgentUpdateTool(await buildContext(prisma, orgOwnerUserId), {
          agentId: teamOwnedAgentId,
          toolPolicy: { deep_water_run_update: true },
        }),
      ),
      /deep_water_run_update|explicit/i,
    )

    // A blueprint-managed agent is refused in words, not as a crash.
    const systemRefusal = await refusal(
      runAgentUpdateTool(await buildContext(prisma, orgOwnerUserId), {
        agentId: designerAgentId,
        name: 'Rebranded',
      }),
    )
    assert.match(systemRefusal, /built-in agents/)
    assert.match(systemRefusal, /nobody/)
  })
})

dbTest('agent_avatar_update follows the same edit authority', async () => {
  await withDb(async (prisma) => {
    assert.match(
      await refusal(
        runAgentAvatarUpdateTool(await buildContext(prisma, otherMemberUserId), {
          agentId: personOwnedAgentId,
          avatarAttachmentId: null,
        }),
      ),
      /owned by another person/,
    )
    const cleared = await runAgentAvatarUpdateTool(await buildContext(prisma, stewardUserId), {
      agentId: personOwnedAgentId,
      avatarAttachmentId: null,
    })
    assert.match(cleared.outputPreview, /Cleared the portrait/)
    assert.match(
      await refusal(
        runAgentAvatarUpdateTool(await buildContext(prisma, orgOwnerUserId), {
          agentId: designerAgentId,
          avatarAttachmentId: null,
        }),
      ),
      /managed by Nessie itself/,
    )
  })
})

/**
 * The team is the data boundary (docs/standards/team-model.md). Run in another
 * team of the organisation, the tool finds no agent of this one — for an
 * organisation owner too, whose edit authority reaches every agent of the team
 * they stand in and no other — and answers as it does for an unknown id.
 */
dbTest('agent_avatar_update from another team finds no agent, for an organisation owner too', async () => {
  await withDb(async (prisma) => {
    const before = await prisma.agent.findUniqueOrThrow({
      where: { id: personOwnedAgentId },
      select: { avatarBackgroundColor: true },
    })
    const inOtherTeam = await buildContext(prisma, orgOwnerUserId, otherTeamId)
    for (const agentId of [personOwnedAgentId, teamOwnedAgentId]) {
      assert.match(
        await refusal(runAgentAvatarUpdateTool(inOtherTeam, {
          agentId,
          avatarAttachmentId: null,
          avatarBackgroundColor: '#F8D7DA',
        })),
        /^Agent not found\.$/,
      )
    }
    assert.match(
      await refusal(runAgentAvatarUpdateTool(inOtherTeam, {
        agentId: '00000000-0000-4000-8000-ffff00000002',
        avatarAttachmentId: null,
      })),
      /^Agent not found\.$/,
      'the same answer as an id that names nothing',
    )
    const after = await prisma.agent.findUniqueOrThrow({
      where: { id: personOwnedAgentId },
      select: { avatarBackgroundColor: true },
    })
    assert.equal(after.avatarBackgroundColor, before.avatarBackgroundColor, 'the portrait is untouched')

    // Standing in the agent's own team, the same owner sets it as before.
    const set = await runAgentAvatarUpdateTool(await buildContext(prisma, orgOwnerUserId), {
      agentId: personOwnedAgentId,
      avatarAttachmentId: null,
      avatarBackgroundColor: '#F8D7DA',
    })
    assert.match(set.outputPreview, /Cleared the portrait/)
    const saved = await prisma.agent.findUniqueOrThrow({
      where: { id: personOwnedAgentId },
      select: { avatarBackgroundColor: true },
    })
    assert.equal(saved.avatarBackgroundColor, '#F8D7DA')
  })
})

dbTest('agent_tool_catalog distinguishes direct toggles from protected and unavailable tools', async () => {
  await withDb(async (prisma) => {
    const result = await runAgentToolCatalogTool(await buildContext(prisma, otherMemberUserId), {})
    assert.match(result.outputPreview, /key=web_search/)
    assert.match(result.outputPreview, /dedicated protected-access control/)
    assert.match(result.outputPreview, /reserved for Nessie’s built-in specialists/)
    assert.match(result.outputPreview, /delegated assistant operation/)
    assert.match(result.outputPreview, /Special access and unavailable tools/)
    const held = await runAgentToolCatalogTool({
      ...(await buildContext(prisma, otherMemberUserId)),
      resolvedBuiltinToolIds: new Set(['executor_agent_grant_prepare']),
    }, { query: 'executor_agent_grant_prepare' })
    assert.match(held.outputPreview, /you can call this operation here/)
    assert.doesNotMatch(held.outputPreview, /only a person’s own Personal Assistant/)
    // A narrowing query filters an already-authorized list.
    const narrowed = await runAgentToolCatalogTool(
      await buildContext(prisma, otherMemberUserId),
      { query: 'web_search' },
    )
    assert.match(narrowed.outputPreview, /key=web_search/)
    assert.doesNotMatch(narrowed.outputPreview, /key=card_post/)
  })
})

dbTest('a deactivated member gets nothing, read tools included', async () => {
  await withDb(async (prisma) => {
    const context = await buildContext(prisma, otherMemberUserId)
    await prisma.organizationMember.update({
      data: { deactivatedAt: new Date() },
      where: {
        organizationId_userId: { organizationId: orgId, userId: otherMemberUserId },
      },
    })
    assert.match(
      await refusal(
        runAgentReadTool(context, {
          agentId: teamOwnedAgentId,
        }),
      ),
      /not active/,
    )
    assert.match(
      await refusal(
        runAgentToolCatalogTool(context, {}),
      ),
      /not active/,
    )
  })
})

dbTest('agent_avatar_generate asks the edit question before it spends anything', async () => {
  await withDb(async (prisma) => {
    // Drawing a portrait is a billed Ledger call, so the authority check has to
    // come first — the same order `POST /api/v1/agents/:id/avatar/generate` uses.
    // Each of these refusals happens with a model client present, so what stops
    // them is authority and not a missing dependency.
    const withModel = async (userId: string) => {
      const context = await buildContext(prisma, userId)
      return Object.assign(context, {
        modelClient: {
          chat: async () => {
            throw new Error('no generation may be attempted here')
          },
        },
      })
    }

    assert.match(
      await refusal(
        runAgentAvatarGenerateTool(await withModel(otherMemberUserId), {
          agentId: personOwnedAgentId,
        }),
      ),
      /owned by another person/,
    )
    // A built-in agent is `Agent not found` here, not the
    // "managed by Nessie itself" wording `agent_avatar_update` gives: the
    // generate route runs `isAgentAccessibleToActor` before it asks about
    // edit authority, and a system-managed agent fails that read. Mirroring
    // the route exactly — no weaker, no stronger — is the rule; agreeing with
    // the sibling tool's phrasing is not.
    assert.match(
      await refusal(
        runAgentAvatarGenerateTool(await withModel(orgOwnerUserId), {
          agentId: designerAgentId,
        }),
      ),
      /Agent not found/,
    )
    // An agent in another organisation is not found, never "you may not".
    assert.match(
      await refusal(
        runAgentAvatarGenerateTool(await withModel(stewardUserId), {
          agentId: '00000000-0000-4000-8000-ffff00000001',
        }),
      ),
      /Agent not found/,
    )
  })
})

dbTest('agent_avatar_generate says a deployment cannot draw rather than failing quietly', async () => {
  await withDb(async (prisma) => {
    // The steward may edit this agent, so the only thing left to refuse on is
    // the missing image capability — and the person hears why.
    const message = await refusal(
      runAgentAvatarGenerateTool(await buildContext(prisma, stewardUserId), {
        agentId: personOwnedAgentId,
      }),
    )
    assert.match(message, /Image generation is not configured/)
    const unchanged = await prisma.agent.findUnique({
      where: { id: personOwnedAgentId },
      select: { avatarAttachmentId: true },
    })
    assert.equal(unchanged?.avatarAttachmentId, null)
  })
})

for (const action of ['publish_draft', 'keep_published'] as const) {
  dbTest('admission pins the published instructions across ' + action, async () => {
    await withDb(async prisma => {
      const { actorContext } = await buildContext(prisma, stewardUserId)
      const files = fileServiceFor(prisma)
      const agentId = personOwnedAgentId
      const options = { readMarkdownAttachment: async (id: string, org: string) =>
        (await files.openStream(id, org))?.stream ?? null }
      const provider = createNativeKnowledgeProvider(prisma, options)
      const admit = async (runId?: string, viewer = actorContext) => {
        const run = runId ? await prisma.run.findUniqueOrThrow({ where: { id: runId }, include: { agent: true } })
          : await prisma.run.create({ data: { agentId, threadId, status: 'running' }, include: { agent: true } })
        const { coreDocuments } = await admitRunAgentCore({ organizationId: orgId, prisma, run,
          payload: { actorContext: viewer, runId: run.id } as RunExecuteJobPayload })
        return { runId: run.id, identity: coreDocuments!.find(d => d.role === 'identity')! }
      }
      const before = await admit()
      const { pageId } = await prisma.agentCoreDocument.findFirstOrThrow({ where: { agentId, role: 'identity' } })
      await prisma.knowledgePageVersion.update({ where: { id: before.identity.versionId }, data: { versionNumber: 4 } })
      await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: orgId,
        versionId: before.identity.versionId, scopeType: 'organization', scopeId: orgId } })
      const stored = await files.store({ attribution: { organizationId: orgId, actorType: 'user', actorId: stewardUserId },
        organizationId: orgId, uploaderId: stewardUserId, knowledgePageId: pageId, filename: 'AGENTS.md',
        mime: 'text/markdown', body: Readable.from([Buffer.from('Revised instructions.')]) })
      const draft = await provider.addFileVersion({ organizationId: orgId, pageId, attachmentId: stored.attachment.id,
        authorType: 'user', authorId: stewardUserId })
      assert.ok(draft)
      await prisma.knowledgePageVersion.update({ where: { id: draft.id }, data: { versionNumber: 9 } })
      await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: orgId, versionId: draft.id,
        scopeType: 'user', scopeId: stewardUserId } })
      const preview = await buildContext(prisma, stewardUserId)
      const refusal = await runAgentUpdateTool(preview, { agentId, systemPrompt: 'New instructions' })
      assert.match(refusal.outputPreview, /AGENT_CORE_DRAFT_PENDING.*v4.*v9/)
      const basis = preview.consumedSources!.list().map(scope => scope.scopeId)
      for (const id of [agentId, orgId, stewardUserId]) assert.ok(basis.includes(id))
      for (const patch of [{ status: 'archived' as const }, { status: 'draft' as const, deletedAt: new Date() }]) {
        await prisma.knowledgePage.update({ where: { id: pageId }, data: patch })
        const hidden = await runAgentUpdateTool(await buildContext(prisma, stewardUserId), { agentId, systemPrompt: 'x' })
        assert.doesNotMatch(hidden.outputPreview, /DRAFT_PENDING|v9/)
      }
      await prisma.knowledgePage.update({ where: { id: pageId }, data: { status: 'draft', deletedAt: null } })
      assert.equal((await admit()).identity.versionId, before.identity.versionId)
      await reconcileAgentCoreDocument(prisma, files, options, { organizationId: orgId, agentId,
        assertPublicationAllowed: async () => {},
        actor: { organizationId: orgId, teamId, userId: stewardUserId, sourceActor: actorContext },
        role: 'identity', pageId, action,
        expectedPublishedVersionId: before.identity.versionId, expectedLatestVersionId: draft.id })
      assert.equal((await admit(before.runId)).identity.versionId, before.identity.versionId)
      if (action === 'keep_published') {
        const teammate = await buildContext(prisma, otherMemberUserId)
        assert.equal((await admit(undefined, teammate.actorContext)).identity.markdown, 'Original instructions.')
      }
      const fresh = await admit()
      assert.notEqual(fresh.identity.versionId, before.identity.versionId)
      assert.equal(fresh.identity.markdown, action === 'publish_draft' ? 'Revised instructions.' : 'Original instructions.')
    })
  })
}

dbTest('missing blank instructions with a pending draft retain the worker recovery error', async () => {
  await withDb(async prisma => {
    const agentId = personOwnedAgentId
    const { actorContext } = await buildContext(prisma, stewardUserId)
    const files = fileServiceFor(prisma)
    const admit = async () => {
      const run = await prisma.run.create({ data: { agentId, threadId, status: 'running' }, include: { agent: true } })
      return admitRunAgentCore({ organizationId: orgId, prisma, run,
        payload: { actorContext, runId: run.id } as RunExecuteJobPayload })
    }
    await admit()
    const { pageId, page } = await prisma.agentCoreDocument.findFirstOrThrow({
      where: { agentId, role: 'working_rules' }, include: { page: { include: { publishedVersion: true } } } })
    const attribution = { organizationId: orgId, actorType: 'user' as const, actorId: stewardUserId }
    const stored = await files.store({ attribution, organizationId: orgId, uploaderId: stewardUserId,
      knowledgePageId: pageId, filename: 'personality.md', mime: 'text/markdown', body: Readable.from(['Brief']) })
    const provider = createNativeKnowledgeProvider(prisma, { readMarkdownAttachment: async (id, org) =>
      (await files.openStream(id, org))?.stream ?? null })
    await provider.addFileVersion({ organizationId: orgId, pageId, attachmentId: stored.attachment.id,
      authorType: 'user', authorId: stewardUserId })
    await files.delete(page.publishedVersion!.attachmentId!, orgId, attribution)
    await assert.rejects(admit(), { message: 'Markdown attachment bytes not found' })
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId } }), 2)
  })
})
