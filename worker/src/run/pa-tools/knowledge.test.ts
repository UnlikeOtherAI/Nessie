import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, type FileService, type ProviderToolCall } from '@nessie/runtime'
import { ToolCircuitBreaker } from '../circuit-breaker.js'
import { dispatchKbTool } from '../kb-tool-dispatch.js'
import { executeToolBatch } from '../tool-batch.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { ToolArgumentsError } from '../tool-util.js'
import { computeReplyBasis, createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { runAttachmentReadTool } from './attachments.js'
import { readPreparedDocument } from './document-sections.js'
import { mergeCurrentWorkerVersionDisclosure } from './knowledge-provider.js'
import {
  clampKbSearchLimit,
  runKbListTool,
  runKbPageReadTool,
  runKbSearchTool,
} from './knowledge.js'

import { buildFakePrisma, buildPageRow, buildSpaceRow, makeContext } from './knowledge-fixture.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'

test('clampKbSearchLimit clamps to the 1-8 range and falls back to 5', () => {
  assert.equal(clampKbSearchLimit(undefined), 5)
  assert.equal(clampKbSearchLimit('not-a-number'), 5)
  assert.equal(clampKbSearchLimit(0), 1)
  assert.equal(clampKbSearchLimit(-3), 1)
  assert.equal(clampKbSearchLimit(3), 3)
  assert.equal(clampKbSearchLimit(20), 8)
  assert.equal(clampKbSearchLimit(8), 8)
})

test('kb_search degrades to lexical-only search when no modelClient is present', async () => {
  const prisma = buildFakePrisma()
  const context = makeContext(prisma) // no modelClient set

  const result = await runKbSearchTool(context, { query: 'deployment runbook', limit: 20 })

  assert.equal(result.toolName, 'kb_search')
  assert.match(result.outputPreview, /No knowledge-base pages matched/)
})

test('kb_search degrades to lexical-only search when embed() throws', async () => {
  const prisma = buildFakePrisma()
  const failingModelClient = {
    embed: async () => {
      throw new Error('embedding provider unavailable')
    },
  }
  const context = makeContext(prisma, {
    modelClient: failingModelClient as unknown as BuiltinToolRuntimeContext['modelClient'],
  })

  const result = await runKbSearchTool(context, { query: 'deployment runbook' })

  assert.equal(result.toolName, 'kb_search')
  assert.match(result.outputPreview, /No knowledge-base pages matched/)
})

test('empty search distinguishes an unscoped search from a scoped miss without claiming absence', async () => {
  const context = makeContext(buildFakePrisma())
  const broad = await runKbSearchTool(context, { query: 'missing memo' })
  assert.match(broad.outputPreview, /across spaces; no space, project or ticket filter/i)
  assert.match(broad.outputPreview, /not proof that no document exists/)
  const scoped = await runKbSearchTool(context, { query: 'missing memo', spaceId: 'space-1', taskId: 'task-1' })
  assert.match(scoped.outputPreview, /filters: space, ticket/)
  assert.doesNotMatch(scoped.outputPreview, /across spaces/)
})

test('kb_page_read denies an agent viewer when the page itself is restricted', async () => {
  const page = buildPageRow({ sensitivityTier: 'restricted' })
  const space = buildSpaceRow({ visibility: 'organization' })
  // Space is org-visibility and the agent is org-bound, so the space itself is
  // readable — the denial must come from the page's own restricted tier.
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await runKbPageReadTool(context, { pageId: 'page-1' })

  assert.equal(result.toolName, 'kb_page_read')
  assert.equal(result.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_page_read denies an agent viewer when the page is privately scoped to a different agent', async () => {
  const page = buildPageRow({ privateToAgentId: 'agent-other' })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await runKbPageReadTool(context, { pageId: 'page-1' })

  assert.equal(result.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_page_read returns the page body when the agent is allowed to read it', async () => {
  const page = buildPageRow({ body: '<p>Restart the service, then check logs.</p>' })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await runKbPageReadTool(context, { pageId: 'page-1' })

  assert.match(result.outputPreview, /Title: \[Runbook\]/)
  assert.match(result.outputPreview, /\[Runbook\]\(\/knowledge-base\/spaces\/space-1\?pageId=page-1\)/)
  assert.match(result.outputPreview, /Restart the service, then check logs\./)
  assert.match(result.outputPreview, /versionId=version-1 versionNumber=1/)
})

test('kb_page_read pins an exact version and continues by character offset', async () => {
  const page = buildPageRow({ body: '<p>new revision</p>', publishedVersionId: 'version-2' })
  page.versions = [
    {
      ...page.versions[0]!,
      body: '<p>older stable text</p>',
      id: 'version-1',
      versionNumber: 1,
    },
    {
      ...page.versions[0]!,
      body: '<p>new revision</p>',
      id: 'version-2',
      versionNumber: 2,
    },
  ]
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const result = await runKbPageReadTool(makeContext(prisma), {
    limit: 6,
    offset: 6,
    pageId: 'page-1',
    versionId: 'version-1',
  })

  assert.match(result.outputPreview, /versionId=version-1 versionNumber=1/)
  assert.match(result.outputPreview, /characters=6-12 of 17 nextOffset=12/)
  assert.match(result.outputPreview, /stable/)
  assert.doesNotMatch(result.outputPreview, /new revision/)
})

test('an explicit read action opens a native page and keeps versioned character pagination', async () => {
  const prisma = buildFakePrisma({
    page: buildPageRow({ body: '<p>First stable text</p>' }),
    space: buildSpaceRow({ visibility: 'organization' }),
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const result = await runKbPageReadTool(makeContext(prisma), {
    pageId: 'page-1', versionId: 'version-1', action: 'read', offset: 6, limit: 6,
  })
  assert.match(result.outputPreview, /versionId=version-1/)
  assert.match(result.outputPreview, /characters=6-12 of 17 nextOffset=12/)
  assert.match(result.outputPreview, /stable/)
  await assert.rejects(runKbPageReadTool(makeContext(prisma), {
    pageId: 'page-1', action: 'research', question: 'Summarize the whole file',
  }), (error: unknown) => error instanceof ToolArgumentsError
    && /offset=0; omit action, section/.test(error.message))
})

test('three parallel native-page section searches stay correctable and never trip kb_page_read', async () => {
  const prisma = buildFakePrisma({
    page: buildPageRow({ body: '<p>Native page guidance text.</p>' }),
    space: buildSpaceRow({ visibility: 'organization' }),
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)
  const breaker = new ToolCircuitBreaker()
  const callbacks = { onToolCallEnd: async () => undefined, onToolCallStart: async () => undefined }
  const failureKinds: Array<string | undefined> = []
  const executeTool = async (name: string, args: Record<string, unknown>) => {
    const result = await dispatchKbTool(name, args, context, `pageId=${String(args.pageId ?? '')}`)
    assert.ok(result)
    if (!result.success) failureKinds.push(result.failureKind)
    return result
  }
  const wrongCalls: ProviderToolCall[] = ['one', 'two', 'three'].map((query, index) => ({
    arguments: { action: 'search', pageId: 'page-1', query },
    toolCallId: `kb-wrong-${index}`,
    toolName: 'kb_page_read',
  }))
  const wrongBatch = await executeToolBatch({
    callbacks, circuitBreaker: breaker, executeTool, signatureCounts: new Map(), toolCalls: wrongCalls,
  })
  assert.equal(wrongBatch.results.length, 3)
  assert.deepEqual(failureKinds, ['invalid_arguments', 'invalid_arguments', 'invalid_arguments'])
  for (const failure of wrongBatch.results) {
    assert.equal(failure.success, false)
    assert.equal(failure.correctable, true)
  }
  assert.equal(breaker.isTripped('kb_page_read'), false)
  const correctedBatch = await executeToolBatch({
    callbacks, circuitBreaker: breaker, executeTool, signatureCounts: new Map(),
    toolCalls: [{ arguments: { offset: 0, pageId: 'page-1' }, toolCallId: 'kb-ok', toolName: 'kb_page_read' }],
  })
  assert.equal(correctedBatch.results[0]?.success, true)
  assert.match(correctedBatch.results[0]?.output ?? '', /Native page guidance text\./)
})

test('kb_page_read documents uploaded-file controls and marks malformed section args correctable', async () => {
  const kbPageRead = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === 'kb_page_read')
  assert.ok(kbPageRead)
  assert.match(kbPageRead.description, /Native pages use offset and limit/)
  assert.match(kbPageRead.description, /pass all three back to continue/)
  assert.match(kbPageRead.description, /Defaults to the published version when available/)
  assert.match(kbPageRead.description, /Agents cannot approve this release/)
  assert.match(kbPageRead.description, /pages with an uploaded file/)
  assert.match(kbPageRead.description, /To read an entire uploaded file/)
  const actionProp = kbPageRead.parameters.properties.action as { description?: string } | undefined
  assert.match(actionProp?.description ?? '', /Uploaded files only/)

  const context = makeContext(buildFakePrisma())
  const fakeFile = { id: 'att-1' } as never
  const fakeSource = { kind: 'attachment' } as never
  await assert.rejects(
    readPreparedDocument(context, fakeFile, fakeSource, { action: 'search' }),
    (error: unknown) => error instanceof ToolArgumentsError && /literal phrase or keyword/i.test(error.message),
  )
  await assert.rejects(
    readPreparedDocument(context, fakeFile, fakeSource, { action: 'notes' }),
    (error: unknown) => error instanceof ToolArgumentsError && /researchId is required/i.test(error.message),
  )
  await assert.rejects(
    readPreparedDocument(context, fakeFile, fakeSource, { action: 'invalid' as never }),
    (error: unknown) => error instanceof ToolArgumentsError && /\baction:/i.test(error.message),
  )
  await assert.rejects(
    readPreparedDocument(context, fakeFile, fakeSource, { section: '2' as never }),
    (error: unknown) => error instanceof ToolArgumentsError && /\bsection:/i.test(error.message),
  )
  await assert.rejects(
    runKbPageReadTool(context, { pageId: '   ' }),
    (error: unknown) => error instanceof ToolArgumentsError && /pageId is required/.test(error.message),
  )
  await assert.rejects(
    runKbSearchTool(context, { query: '   ' }),
    (error: unknown) => error instanceof ToolArgumentsError && /query is required/.test(error.message),
  )
  await assert.rejects(
    runAttachmentReadTool(context, { id: '   ' }),
    (error: unknown) => error instanceof ToolArgumentsError && /id is required/.test(error.message),
  )
})

test('kb_page_read explains when a stored file has no readable extraction', async () => {
  const page = buildPageRow({ attachmentId: 'attachment-pdf', body: null })
  const prisma = buildFakePrisma({
    attachment: { filename: 'brief.pdf', mime: 'application/pdf', organizationId: 'org-1' },
    page,
    space: buildSpaceRow({ visibility: 'organization' }),
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const result = await runKbPageReadTool(makeContext(prisma), { pageId: 'page-1' }, {
    files: { openStream: async () => null } as unknown as FileService,
  })

  assert.match(result.outputPreview, /Document attachment bytes are unavailable/)
})

test('kb_page_read lets a subtask child read its parent agent\'s space only', async () => {
  const page = buildPageRow({ body: '<p>Parent-owned working notes.</p>' })
  const space = buildSpaceRow({ visibility: 'private', ownerAgentId: 'agent-parent' })
  const agents = [
    { id: 'agent-child', organizationId: 'org-1', parentAgentId: 'agent-parent' },
    { id: 'agent-unrelated', organizationId: 'org-1', parentAgentId: null },
    // The same child id in another organization proves the fake honours the
    // organization predicate as well as the id predicate.
    { id: 'agent-child', organizationId: 'org-other', parentAgentId: null },
  ]
  const prisma = buildFakePrisma({ agents, page, space })
  const childContext = makeContext(prisma, {
    agentId: 'agent-child',
    actorContext: {
      actor: { actorId: 'agent-child', actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: 'org-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })
  const unrelatedContext = makeContext(prisma, {
    agentId: 'agent-unrelated',
    actorContext: {
      actor: { actorId: 'agent-unrelated', actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: 'org-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })

  const childResult = await runKbPageReadTool(childContext, { pageId: 'page-1' })
  const unrelatedResult = await runKbPageReadTool(unrelatedContext, { pageId: 'page-1' })

  assert.match(childResult.outputPreview, /Parent-owned working notes\./)
  assert.equal(unrelatedResult.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_search passes taskId through to the hybrid search as a chunk filter', async () => {
  const queries: Array<{ sql: string }> = []
  const prisma = buildFakePrisma({ onQueryRaw: (query) => queries.push(query) })
  const context = makeContext(prisma)

  await runKbSearchTool(context, { query: 'deployment runbook', taskId: 'task-1' })

  assert.match(queries[0]?.sql ?? '', /AND c\.task_id = /)
})

test('kb_search omits the taskId filter when not supplied', async () => {
  const queries: Array<{ sql: string }> = []
  const prisma = buildFakePrisma({ onQueryRaw: (query) => queries.push(query) })
  const context = makeContext(prisma)

  await runKbSearchTool(context, { query: 'deployment runbook' })

  assert.doesNotMatch(queries[0]?.sql ?? '', /c\.task_id/)
})

test('kb_list lists a ticket\'s accessible documents when taskId is supplied', async () => {
  const page = buildPageRow({ id: 'page-1', spaceId: 'space-1', title: 'Design notes', taskId: 'task-1' })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await runKbListTool(context, { taskId: 'task-1' })

  assert.equal(result.toolName, 'kb_list')
  assert.match(result.outputPreview, /Design notes/)
  assert.match(result.outputPreview, /\[Design notes\]\(\/knowledge-base\/spaces\/space-1\?pageId=page-1\)/)
})

test('kb_list hides ticket documents whose space the agent cannot read', async () => {
  const page = buildPageRow({ id: 'page-1', spaceId: 'space-1', taskId: 'task-1' })
  const space = buildSpaceRow({ visibility: 'team', teamId: 'team-x' })
  const prisma = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  const result = await runKbListTool(context, { taskId: 'task-1' })

  assert.equal(result.outputPreview, 'No accessible documents are filed under this ticket.')
})

test('kb_list denies access to a space the agent cannot read', async () => {
  const space = buildSpaceRow({ visibility: 'team', teamId: 'team-x' })
  // Agent has no bindings at all, so it is not org-bound and not a member of
  // team-x — team-visibility space must be denied.
  const prisma = buildFakePrisma({ space })
  const context = makeContext(prisma)

  const result = await runKbListTool(context, { spaceId: 'space-1' })

  assert.equal(result.toolName, 'kb_list')
  assert.equal(result.outputPreview, 'You do not have access to this knowledge space.')
})

test('a bare kb_list catalogue leaves a following shared-channel reply unrestricted', async () => {
  const consumedSources = createConsumedSourceSink()
  const space = buildSpaceRow({ userId: 'user-1', visibility: 'private' })
  const prisma = buildFakePrisma({ space })
  const context = makeContext(prisma, {
    actorContext: {
      actor: { actorId: 'user-1', actorType: 'user', roles: [] },
      actionContext: {},
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
    consumedSources,
  })

  context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)
  const result = await runKbListTool(context, {})

  assert.match(result.outputPreview, /Engineering/)
  assert.deepEqual(consumedSources.list(), [])
  assert.deepEqual(computeReplyBasis(consumedSources.list(), {
    channelId: 'channel-1',
    organizationId: 'org-1',
    projectId: 'project-1',
    teamId: 'team-1',
  }, ['agent-1']), [])
})

test('a delegated bare kb_list catalogue includes the acting user\'s My Docs', async () => {
  const listCalls: Array<{ where: Record<string, unknown> }> = []
  const prisma = buildFakePrisma({
    onListSpaces: (args) => {
      // Disclosure also looks up private space IDs. Only the catalogue reads a page.
      if ('take' in args) listCalls.push(args)
    },
    space: buildSpaceRow({ userId: 'user-1', visibility: 'private' }),
  })
  const context = makeContext(prisma, {
    actorContext: {
      actor: { actorId: 'agent-1', actorType: 'agent', roles: [] },
      actionContext: { effectiveUserId: 'user-1' },
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })

  context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)
  const result = await runKbListTool(context, {})

  assert.match(result.outputPreview, /Engineering/)
  assert.equal(listCalls.length, 1)
  const filters = listCalls[0]?.where?.AND
  assert.ok(Array.isArray(filters))
  assert.equal(filters.length, 1)
})

test('a worker version mutation sees sources read after its provider was constructed', () => {
  const consumedSources = createConsumedSourceSink()
  const context = { consumedSources } as Pick<BuiltinToolRuntimeContext, 'consumedSources'>

  // Provider construction is intentionally before the page read in several
  // tools. The source acquired by that later read must still reach the version.
  consumedSources.add({ scopeId: 'private-channel', scopeType: 'channel' })
  consumedSources.addPrivateConversationSource({
    sourceAuthorUserId: 'source-user',
    sourceChannelId: 'private-channel',
  })

  assert.deepEqual(mergeCurrentWorkerVersionDisclosure(context, {}), {
    basisScopes: [{ scopeId: 'private-channel', scopeType: 'channel' }],
    disclosureSources: [{
      sourceAuthorUserId: 'source-user',
      sourceChannelId: 'private-channel',
    }],
  })
})
