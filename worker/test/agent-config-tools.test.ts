import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { readCanonicalAgentCore } from '@nessie/knowledge'

import { fileServiceFor } from '../src/run/file-service.js'
import {
  runAgentAvatarGenerateTool,
  runAgentAvatarUpdateTool,
  runAgentReadTool,
  runAgentToolCatalogTool,
  runAgentUpdateTool,
} from '../src/run/pa-tools/agent-config.js'
import { withAgentConfigFixture } from './helpers/agent-config-fixture.js'

/**
 * The Agent Designer's configuration tools, driven against a real database.
 *
 * These tools exist to do from chat exactly what a person does by clicking, so
 * what matters is that they inherit the SAME refusals — `canEditAgent` and its
 * two narrower field gates, the blueprint-managed refusal, the protected
 * policy-key gate — rather than a second rule that agrees today. A cast Prisma
 * fake would prove the query shape and nothing about the rule.
 *
 * Every case uses fresh product rows under real issued UOA sessions. No test
 * writes local identity or hierarchy rows, and canonical bytes stay in an
 * ephemeral system-temporary directory rather than this checkout.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
let storagePath: string | undefined
const priorStoragePath = process.env.NESSIE_STORAGE_LOCAL_PATH
before(async () => {
  storagePath = await mkdtemp(path.join(tmpdir(), 'nessie-agent-config-test-'))
  process.env.NESSIE_STORAGE_LOCAL_PATH = storagePath
})
after(async () => {
  if (priorStoragePath === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
  else process.env.NESSIE_STORAGE_LOCAL_PATH = priorStoragePath
  if (storagePath) await rm(storagePath, { recursive: true, force: true })
})

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected the tool to refuse')
}

dbTest('agent_read returns configuration and stamps the agent scope', async () => {
  await withAgentConfigFixture(async (f) => {
    const context = f.buildContext(f.ids.otherMember)
    const result = await f.as(f.ids.otherMember, () => runAgentReadTool(context, {
      agentId: f.agentIds.personOwned,
    }))
    assert.match(result.outputPreview, /Original instructions\./)
    assert.match(result.outputPreview, /owner: .+ \(active\)/)
    // The read is a scoped source: what the Designer says next inherits it.
    assert.deepEqual(context.consumedSources?.list(), [
      { scopeId: f.agentIds.personOwned, scopeType: 'agent' },
    ])
  })
})

dbTest('agent_read on a blueprint agent answers config-only', async () => {
  await withAgentConfigFixture(async (f) => {
    const result = await f.as(f.ids.otherMember, () => runAgentReadTool(f.buildContext(f.ids.otherMember), {
      agentId: f.agentIds.designer,
    }))
    assert.match(result.outputPreview, /Agent Designer/)
    assert.match(result.outputPreview, /managed by Nessie itself/)
    // Activity and other people's channels are not in the projection at all.
    assert.doesNotMatch(result.outputPreview, /channels:/)
  })
})

dbTest('agent_read cannot reach an agent the person could not list', async () => {
  await withAgentConfigFixture(async (f) => {
    const hiddenId = f.agentIds.hidden
    await f.as(f.ids.designer, async () => {
      await f.prisma.agent.create({ data: {
        id: hiddenId,
        name: 'Private hidden fixture',
        organizationId: f.organizationId,
        ownerUserId: f.ids.steward,
        role: 'assistant',
        teamId: f.teamId,
        visibility: 'private',
      } })
    })
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentReadTool(f.buildContext(f.ids.otherMember), { agentId: hiddenId })),
      ),
      /not found/i,
    )
  })
})

dbTest('agent_update rewrites only the fields it was given', async () => {
  await withAgentConfigFixture(async (f) => {
    const result = await f.as(f.ids.steward, () => runAgentUpdateTool(f.buildContext(f.ids.steward), {
      agentId: f.agentIds.personOwned,
      systemPrompt: 'Rewritten instructions.',
    }))
    assert.match(result.outputPreview, /Updated agent/)
    // Instructions are canonical core documents now; the agent row no longer
    // carries them, so the rewrite is read back through the core reader.
    const core = await f.as(f.ids.steward, () => readCanonicalAgentCore(f.prisma, fileServiceFor(f.prisma), {
      agentId: f.agentIds.personOwned,
      organizationId: f.organizationId,
    }))
    assert.equal(core?.systemPrompt, 'Rewritten instructions.')
    const stored = await f.as(f.ids.steward, () => f.prisma.agent.findUniqueOrThrow({
      where: { id: f.agentIds.personOwned },
    }))
    assert.equal(stored.name, 'Person owned fixture')
    assert.equal(stored.role, 'assistant')
  })
})

dbTest('agent_update inherits every refusal canEditAgent makes', async () => {
  await withAgentConfigFixture(async (f) => {
    // Not this person's agent, and they are not an organisation owner.
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentUpdateTool(f.buildContext(f.ids.otherMember), {
          agentId: f.agentIds.personOwned, name: 'Hijacked',
        })),
      ),
      /owned by another person/,
    )

    // A team-owned agent IS editable by an entitled member — the deliberate
    // widening — but claiming it is not.
    await f.as(f.ids.otherMember, () => runAgentUpdateTool(f.buildContext(f.ids.otherMember), {
      agentId: f.agentIds.teamOwned,
      role: 'analyst',
    }))
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentUpdateTool(f.buildContext(f.ids.otherMember), {
          agentId: f.agentIds.teamOwned, ownerUserId: f.ids.otherMember,
        })),
      ),
      /owner or an organisation owner/,
    )

    // `todosEnabled` keeps its narrower organisation-owner gate.
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentUpdateTool(f.buildContext(f.ids.otherMember), {
          agentId: f.agentIds.teamOwned,
          todosEnabled: true,
        })),
      ),
      /organisation owners/,
    )

    // Explicit-grant keys are server-owned for every editor, owners included.
    assert.match(
      await refusal(
        f.as(f.ids.designer, () => runAgentUpdateTool(f.buildContext(f.ids.designer), {
          agentId: f.agentIds.teamOwned,
          toolPolicy: { deep_water_run_update: true },
        })),
      ),
      /deep_water_run_update|explicit/i,
    )

    // A blueprint-managed agent is refused in words, not as a crash.
    const systemRefusal = await refusal(
      f.as(f.ids.designer, () => runAgentUpdateTool(f.buildContext(f.ids.designer), {
        agentId: f.agentIds.designer,
        name: 'Rebranded',
      })),
    )
    assert.match(systemRefusal, /built-in agents/)
    assert.match(systemRefusal, /nobody/)
  })
})

dbTest('agent_avatar_update follows the same edit authority', async () => {
  await withAgentConfigFixture(async (f) => {
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentAvatarUpdateTool(f.buildContext(f.ids.otherMember), {
          agentId: f.agentIds.personOwned,
          avatarAttachmentId: null,
        })),
      ),
      /owned by another person/,
    )
    const cleared = await f.as(f.ids.steward, () => runAgentAvatarUpdateTool(f.buildContext(f.ids.steward), {
      agentId: f.agentIds.personOwned,
      avatarAttachmentId: null,
    }))
    assert.match(cleared.outputPreview, /Cleared the portrait/)
    assert.match(
      await refusal(
        f.as(f.ids.designer, () => runAgentAvatarUpdateTool(f.buildContext(f.ids.designer), {
          agentId: f.agentIds.designer,
          avatarAttachmentId: null,
        })),
      ),
      /managed by Nessie itself/,
    )
  })
})

dbTest('agent_tool_catalog distinguishes direct toggles from protected and unavailable tools', async () => {
  await withAgentConfigFixture(async (f) => {
    const result = await f.as(f.ids.otherMember, () => runAgentToolCatalogTool(f.buildContext(f.ids.otherMember), {}))
    assert.match(result.outputPreview, /key=web_search/)
    assert.match(result.outputPreview, /dedicated protected-access control/)
    assert.match(result.outputPreview, /reserved for Nessie’s built-in specialists/)
    assert.match(result.outputPreview, /delegated assistant operation/)
    assert.match(result.outputPreview, /Special access and unavailable tools/)
    const held = await f.as(f.ids.otherMember, () => runAgentToolCatalogTool({
      ...f.buildContext(f.ids.otherMember),
      resolvedBuiltinToolIds: new Set(['executor_agent_grant_prepare']),
    }, { query: 'executor_agent_grant_prepare' }))
    assert.match(held.outputPreview, /you can call this operation here/)
    assert.doesNotMatch(held.outputPreview, /only a person’s own Personal Assistant/)
    // A narrowing query filters an already-authorized list.
    const narrowed = await f.as(f.ids.otherMember, () => runAgentToolCatalogTool(
      f.buildContext(f.ids.otherMember),
      { query: 'web_search' },
    ))
    assert.match(narrowed.outputPreview, /key=web_search/)
    assert.doesNotMatch(narrowed.outputPreview, /key=card_post/)
  })
})

dbTest('a deactivated member gets nothing, read tools included', async () => {
  await withAgentConfigFixture(async (f) => {
    f.deactivate(f.ids.otherMember)
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentReadTool(f.buildContext(f.ids.otherMember), {
          agentId: f.agentIds.teamOwned,
        })),
      ),
      /not active/,
    )
    assert.match(
      await refusal(
        f.as(f.ids.otherMember, () => runAgentToolCatalogTool(f.buildContext(f.ids.otherMember), {})),
      ),
      /not active/,
    )
  })
})

dbTest('agent_avatar_generate asks the edit question before it spends anything', async () => {
  await withAgentConfigFixture(async (f) => {
    // Drawing a portrait is a billed Ledger call, so the authority check has to
    // come first — the same order `POST /api/agents/:id/avatar/generate` uses.
    // Each of these refusals happens with a model client present, so what stops
    // them is authority and not a missing dependency.
    const withModel = (userId: string) => {
      const context = f.buildContext(userId)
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
        f.as(f.ids.otherMember, () => runAgentAvatarGenerateTool(withModel(f.ids.otherMember), {
          agentId: f.agentIds.personOwned,
        })),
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
        f.as(f.ids.designer, () => runAgentAvatarGenerateTool(withModel(f.ids.designer), {
          agentId: f.agentIds.designer,
        })),
      ),
      /Agent not found/,
    )
    // An agent in another organisation is not found, never "you may not".
    assert.match(
      await refusal(
        f.as(f.ids.steward, () => runAgentAvatarGenerateTool(withModel(f.ids.steward), {
          agentId: '00000000-0000-4000-8000-ffff00000001',
        })),
      ),
      /Agent not found/,
    )
  })
})

dbTest('agent_avatar_generate says a deployment cannot draw rather than failing quietly', async () => {
  await withAgentConfigFixture(async (f) => {
    // The steward may edit this agent, so the only thing left to refuse on is
    // the missing image capability — and the person hears why.
    const message = await refusal(
      f.as(f.ids.steward, () => runAgentAvatarGenerateTool(f.buildContext(f.ids.steward), {
        agentId: f.agentIds.personOwned,
      })),
    )
    assert.match(message, /Image generation is not configured/)
    const unchanged = await f.as(f.ids.steward, () => f.prisma.agent.findUnique({
      where: { id: f.agentIds.personOwned },
      select: { avatarAttachmentId: true },
    }))
    assert.equal(unchanged?.avatarAttachmentId, null)
  })
})
