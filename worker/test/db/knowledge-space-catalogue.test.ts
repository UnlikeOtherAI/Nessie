import assert from 'node:assert/strict'

import { dispatchKbTool } from '../../src/run/kb-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-document-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-document-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// A new project has no documents space until somebody opens its Docs. An agent
// that writes a project's documents finds the space through `kb_list`
// (docs/standards/project-kickoff.md).
runDatabaseTest('an agent answering a person in a new project finds that project’s documents', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'space-catalogue')
  const seeded = await seedRun(prisma, scope, 'Vyzpovídej mě k tomuto projektu.')
  try {
    const project = await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
    const channel = { ...await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } }), owningTeamId: scope.teamId }
    const context = { actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared', channel, prisma,
      realtimeTransport: pipeline.deps.realtimeTransport,
      run: { id: seeded.runId, threadId: seeded.threadId, originatingUserId: scope.userId },
    } as unknown as BuiltinToolRuntimeContext
    const list = async (over: Partial<BuiltinToolRuntimeContext> = {}) => {
      const result = await dispatchKbTool('kb_list', {}, { ...context, ...over }, 'kb_list')
      assert.equal(result?.success, true, result?.output)
      return result!.output
    }
    const spaces = () => prisma.knowledgeSpace.findMany({ where: { projectId: scope.projectId, visibility: 'project', deletedAt: null } })
    assert.deepEqual(await spaces(), [])

    const actor = { ...seeded.payload.actorContext, actor: { actorType: 'agent', actorId: scope.agentId, roles: [] },
      actionContext: { ...seeded.payload.actorContext.actionContext, effectiveUserId: undefined } }
    await list({ actorContext: actor as unknown as BuiltinToolRuntimeContext['actorContext'] })
    assert.deepEqual(await spaces(), [], 'a run nobody asked for creates nothing')

    const listed = await list()
    const [space, ...others] = await spaces()
    assert.deepEqual(others, [])
    assert.equal(space?.createdBy, scope.userId)
    assert.ok(listed.includes(`spaceId=${space!.id}, visibility=project, project=${JSON.stringify(project.name)}, this conversation’s project`), listed)
    await list()
    assert.equal((await spaces()).length, 1)

    // After an answered card a new run no longer has the ids, and names a space from memory.
    for (const spaceId of [undefined, 'Project Documents', project.id]) {
      for (const [tool, args] of [
        ['kb_document_compose', { markdown: '# Zadání' }], ['kb_draft_write', { body: '<p>Zadání</p>' }],
      ] as const) {
        const refused = await dispatchKbTool(tool, { ...args, spaceId, title: 'project-brief' }, context, tool)
        assert.equal(refused?.success, false)
        assert.equal(refused?.correctable, true, 'a wrong space must not switch the tool off for the run')
        assert.ok(refused!.output.includes(`spaceId=${space!.id}, visibility=project`), refused!.output)
      }
    }
    assert.equal(await prisma.knowledgePage.count({ where: { projectId: scope.projectId } }), 0)
  } finally {
    await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId])
    await pipeline.stop()
  }
})
