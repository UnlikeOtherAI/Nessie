import test from 'node:test'
import assert from 'node:assert/strict'
import { McpAuthError } from '@nessie/mcp-client'
import { DevT3Client } from '../src/dev-t3-client.js'
import { observeDevThread, publicThreadUrl } from '../src/dev-thread-log.js'

test('unrecognized T3 responses and foreign thread ids fail closed', async () => {
  const client = new DevT3Client(async () => ({ isError: false, content: [], structuredContent: {
    threadId: 'someone-else', status: 'idle', timedOut: false, runId: null,
  } }), async () => {})
  await assert.rejects(client.wait('mine', 10), { state: 'invalid_response' })
  await assert.rejects(client.projects(), { state: 'invalid_response' })
})
test('only a rejected credential signals signed out and records the credential failure', async () => {
  let recorded = 0
  for (const statusCode of [401, 403]) {
    const client = new DevT3Client(async () => { throw new McpAuthError('Denied', { statusCode }) },
      async () => { recorded++ })
    await assert.rejects(client.projects(), { state: statusCode === 401 ? 'signed_out' : 'unreachable' })
  }
  assert.equal(recorded, 1)
})

test('the activity cursor survives redaction of a forked thread', async () => {
  const at = '2026-12-07T12:00:00.000Z'
  const item = { runId: 'mine', sourceThreadId: 'ticket', visibility: 'local', itemId: 'message', position: 2,
    type: 'assistant_message', status: 'completed', title: null, text: 'Ready', textTruncated: false, updatedAt: at }
  const client = new DevT3Client(async (tool, args) => {
    assert.deepEqual([tool, args.view, args.afterPosition], ['t3_thread_read', 'activity', 0])
    return { isError: false, content: [], structuredContent: {
      thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'completed', archived: false,
        settled: false, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model', updatedAt: at },
      items: [{ ...item, sourceThreadId: 'private', visibility: 'inherited', position: 1 }, item],
      nextPosition: 2, hasMore: false,
    } }
  }, async () => {})
  const page = await client.read('ticket', { limit: 10, afterPosition: 0 })
  assert.deepEqual(page.items, [item])
  assert.equal(page.nextPosition, 2)
  assert.equal(publicThreadUrl('[Build](t3-thread://v2/env/ticket)'), 't3-thread://v2/env/ticket')
  assert.equal(publicThreadUrl('[Build](javascript:alert(1))'), null)
})

test('one project read separates repository matching from visibility and strips the remote', async () => {
  for (const [remoteUrl, repositoryMatches] of [
    ['git@github.com:Example/App.git', true], ['ssh://GitHub.COM/Example/App.git', true],
    ['https://github.com/other/app', false], ['https://user@github.com/Example/App.git', false], [null, false],
  ] as const) {
    let reads = 0
    const client = new DevT3Client(async (name, args) => {
      assert.equal(name, 't3_project_read')
      assert.deepEqual(args, { projectId: 'chosen' })
      reads++
      return { isError: false, content: [], structuredContent: { id: 'chosen', defaultModelSelection: null,
        repositoryIdentity: { locator: { source: 'git-remote', remoteUrl } } } }
    }, async () => {})
    const project = await client.projectRead('chosen', { owner: 'example', repository: 'app' })
    assert.deepEqual(project, { id: 'chosen', defaultModelSelection: null, repositoryMatches })
    assert.equal(reads, 1)
  }
})

test('T3 activity uses forward positions only and retains run identities across pages', async () => {
  const at = '2026-12-07T12:00:00.000Z'
  const client = new DevT3Client(async (_tool, args) => {
    assert.equal('beforePosition' in args, false)
    assert.equal(args.runLimit, 50)
    const position = args.afterPosition === undefined ? 1 : 2
    if (position === 2) assert.equal(args.afterPosition, 1)
    return { isError: false, content: [], structuredContent: {
      thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'completed', archived: false,
        settled: false, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model', updatedAt: at },
      recentRuns: ['a', 'b'].map(runId => ({ runId, status: 'completed', startedAt: at, providerInstanceId: 'codex', model: 'model' })),
      items: [{ sourceThreadId: 'ticket', runId: 'r' + position, visibility: 'local', itemId: 'm' + position,
        position, type: 'command_execution', status: 'completed', title: null, text: null, textTruncated: false, updatedAt: at }],
      nextPosition: position, hasMore: position === 1,
    } }
  }, async () => {})
  const tail = await client.read('ticket', { beforePosition: Number.MAX_SAFE_INTEGER, limit: 1 })
  assert.equal(tail.items[0]?.runId, 'r2')
  assert.equal(tail.recentRuns?.length, 2)
  assert.equal(tail.earlierPosition, 2)
  assert.equal((await client.read('ticket', { beforePosition: 2, limit: 1 })).items[0]?.runId, 'r1')
})

test('stock T3 launch preflight failures are definitive, delivery failures remain ambiguous', async () => {
  for (const code of ['invalid_request', 'model_unavailable', 'provider_unavailable', 'capability_denied',
    'runtime_mode_escalation_denied', 'orchestration_error']) {
    const failure = { _tag: 'OrchestratorMcpFailure', code, message: 'The launch was refused.' }
    const client = new DevT3Client(async () => ({ isError: true,
      content: [{ type: 'text', text: JSON.stringify(failure) }] }), async () => {})
    await assert.rejects(client.launch({ clientRequestId: 'unique', projectId: 'fixture', message: 'One turn',
      title: 'Ticket', modelSelection: { instanceId: 'codex', model: 'fixture', options: [] },
      workspaceStrategy: { type: 'worktree', baseRef: 'origin/main',
        branch: 'nessie/task/work', startFromOrigin: true } }),
    code === 'orchestration_error' ? { state: 'unreachable' } : { code })
  }
})

test('a ticket session starts with full access unless the T3 connection caps it lower', async () => {
  for (const capped of [false, true]) {
    const modes: unknown[] = []
    const client = new DevT3Client(async (_, args) => {
      modes.push(args.runtimeMode)
      return capped && args.runtimeMode === 'full-access'
        ? { isError: true, content: [], structuredContent: { code: 'runtime_mode_escalation_denied', message: 'Capped' } }
        : { isError: false, content: [], structuredContent: { threadId: 'thread', projectId: 'fixture', runId: 'run',
          status: 'running', modelSelection: { instanceId: 'codex', model: 'fixture' } } }
    }, async () => {})
    const launched = await client.launch({ clientRequestId: 'unique', projectId: 'fixture', message: 'One turn',
      title: 'Ticket', modelSelection: { instanceId: 'codex', model: 'fixture', options: [] },
      workspaceStrategy: { type: 'worktree', baseRef: 'origin/main', branch: 'nessie/task/work', startFromOrigin: true } })
    assert.equal(launched.threadId, 'thread')
    assert.deepEqual(modes, capped ? ['full-access', 'approval-required'] : ['full-access'])
  }
})

test('a lost launch is found by its title and its own branch', async () => {
  const at = '2026-12-25T12:00:00.000Z'
  const find = (branches: string[], nextCursor: number | null = null) => new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') {
      assert.deepEqual([args.projectId, args.titleContains], ['app', 'ERP: Login'])
      return { isError: false, content: [], structuredContent: { projectId: 'app', nextCursor,
        threads: branches.map((_, index) => ({ threadId: 'thread-' + index, title: 'ERP: Login', projectId: 'app' })) } }
    }
    const branch = branches[Number(String(args.threadId).slice('thread-'.length))]
    return { isError: false, content: [], structuredContent: { thread: { threadId: args.threadId, projectId: 'app',
      title: 'ERP: Login', status: 'running', archived: false, settled: false, pendingRequestCount: 0, branch,
      providerInstanceId: 'codex', model: 'model', updatedAt: at }, items: [], nextPosition: null, hasMore: false } }
  }, async () => {}).findLaunch('app', 'ERP: Login', 'nessie/task/work')
  assert.equal(await find(['nessie/task/other', 'nessie/task/work']), 'thread-1')
  assert.equal(await find(['nessie/task/other']), null)
  assert.equal(await find(['nessie/task/work', 'nessie/task/work']), null)
  assert.equal(await find(['nessie/task/work'], 50), null)
})

test('a session waiting for approval stays readable with the long item id T3 gives the request', async () => {
  const at = '2026-12-25T16:46:32.694Z'
  // The shape and length of a real Claude approval: run, attempt, turn and tool call ids, escaped once per level.
  const itemId = 'turn-item:runtime-request:' + 'runtime-request%252525253Athread'.repeat(13)
  assert.ok(itemId.length > 400)
  const client = new DevT3Client(async () => ({ isError: false, content: [], structuredContent: {
    thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'running', archived: false,
      settled: false, pendingRequestCount: 1, providerInstanceId: 'claudeAgent', model: 'model', updatedAt: at },
    items: [{ runId: 'run', sourceThreadId: 'ticket', visibility: 'local', itemId, messageId: null, position: 4,
      type: 'approval_request', status: 'waiting', title: null, text: 'git status', textTruncated: false, updatedAt: at }],
    nextPosition: 4, hasMore: false,
  } }), async () => {})
  const page = await client.read('ticket', { limit: 10, afterPosition: 1 })
  assert.deepEqual(observeDevThread({ remoteProjectId: 'app' }, page).requestIds, [itemId])
  assert.equal(observeDevThread({ remoteProjectId: 'app' }, page).snapshot.waitingKind, 'approval')
})

test('ticket coordination queues guidance and answers only the addressed user-input request', async () => {
  const calls: unknown[] = []
  const client = new DevT3Client(async (tool, args) => {
    calls.push({ tool, args })
    const reply = tool === 't3_thread_send'
      ? { threadId: 'writer', runId: 'run', messageId: 'message', status: 'queued', delivery: 'queued' }
      : args.action === 'read'
        ? { requestId: 'question', questions: [{ id: 'field', header: 'Fixture', question: 'Which pattern?', options: [] }] }
        : args.action === 'list' ? { requestIds: ['question'] } : { sequence: 9 }
    return { isError: false, content: [], structuredContent: reply }
  }, async () => {})
  await client.send('writer', 'Approved guidance', 'stable/turn', 'queue')
  assert.deepEqual(await client.pendingQuestions('writer'), ['question'])
  assert.deepEqual(calls[1], { tool: 't3_pending_request', args: { threadId: 'writer', action: 'list' } })
  const question = await client.readQuestion('writer', 'question')
  assert.equal(question.questions[0]?.id, 'field')
  await assert.rejects(client.readQuestion('writer', 'other'), { state: 'invalid_response' })
  await client.answerQuestion('writer', 'question', { field: 'Reuse the existing view.' })
  assert.deepEqual(calls[0], { tool: 't3_thread_send', args: {
    threadId: 'writer', message: 'Approved guidance', clientRequestId: 'stable/turn', mode: 'queue',
  } })
  assert.deepEqual(calls.at(-1), { tool: 't3_pending_request', args: {
    threadId: 'writer', requestId: 'question', action: 'respond', answers: { field: 'Reuse the existing view.' },
  } })
})

test('T3 group discovery gives a typed refusal on older servers', async () => {
  const client = new DevT3Client(async tool => {
    assert.equal(tool, 't3_environment_read')
    return { isError: false, content: [], structuredContent: {
      environmentId: 'env', label: 'Old computer', serverVersion: '0.1.15',
    } }
  }, async () => {},
    async () => [{ name: 't3_thread_organize' }])
  await assert.rejects(client.prepareOrganize({ action: 'ungroup' }), { code: 'groups_unsupported' })
})

test('T3 Connect distinguishes disabled groups from a connection without organization access', async () => {
  const client = (tools: { name: string }[]) => new DevT3Client(async tool => {
    assert.equal(tool, 't3_environment_read')
    return { isError: false, content: [], structuredContent: {
      environmentId: 'env', label: 'Computer', serverVersion: '0.1.16',
    } }
  }, async () => {}, async () => tools)
  await assert.rejects(client([{ name: 't3_thread_organize' }]).prepareOrganize({ action: 'ungroup' }),
    { code: 'groups_disabled' })
  await assert.rejects(client([]).prepareOrganize({ action: 'ungroup' }), { code: 'access_too_low' })
})

test('a group move clears the old group then assigns the exact T3 group', async () => {
  const calls: unknown[] = []
  const client = new DevT3Client(async (tool, args, timeoutMs) => {
    calls.push([tool, args, timeoutMs])
    return { isError: false, content: [], structuredContent: { sequence: 4 } }
  }, async () => {}, async () => [{ name: 't3_thread_group' }])
  await client.organizeThread('mine', { action: 'group', group: { id: 'new', name: 'Docs', color: 'blue' } },
    { id: 'old', name: 'Previous group' })
  await client.organizeThread('mine', { action: 'unarchive' })
  assert.deepEqual(calls, [
    ['t3_thread_group', { threadId: 'mine', action: 'ungroup' }, 6_000],
    ['t3_thread_group', { threadId: 'mine', action: 'group', group: { id: 'new', name: 'Docs' } }, 6_000],
    ['t3_thread_organize', { threadId: 'mine', action: 'unarchive' }, 15_000],
  ])
})

test('an invalid group icon fails before clearing the previous group', async () => {
  const client = new DevT3Client(async () => assert.fail('no upstream call'), async () => {})
  await assert.rejects(client.organizeThread('mine', { action: 'group', group: {
    id: 'new', name: 'Docs', icon: { kind: 'monogram', text: 'ABC', color: 'blue' },
  } }, { id: 'old', name: 'Previous group' }), /Use at most two characters/)
})

test('a typed text refusal during a move restores the previous group', async () => {
  const previousGroup = { id: 'old', name: 'Docs' }
  const attempted = { id: 'new', name: 'New docs' }
  const calls: unknown[] = []
  const client = new DevT3Client(async (_, args) => {
    calls.push(args)
    return calls.length === 2
      ? { isError: true, content: [{ type: 'text', text: JSON.stringify({
        code: 'runtime_mode_escalation_denied', message: 'Insufficient T3 access',
      }) }] }
      : { isError: false, content: [], structuredContent: { sequence: 4 } }
  }, async () => {})
  await assert.rejects(client.organizeThread('mine', { action: 'group', group: attempted }, previousGroup),
    { code: 'runtime_mode_escalation_denied' })
  assert.deepEqual(calls, [
    { threadId: 'mine', action: 'ungroup' },
    { threadId: 'mine', action: 'group', group: attempted },
    { threadId: 'mine', action: 'group', group: previousGroup },
  ])
})

test('t3_thread_configure sends options as an object, normalizes responses, and enforces thread identity', async () => {
  const calls: unknown[] = []
  const client = new DevT3Client(async (tool, args) => {
    calls.push([tool, args])
    if (args.threadId === 'foreign') {
      return { isError: false, content: [], structuredContent: {
        threadId: 'other', modelSelection: { instanceId: 'codex', model: 'gpt-5' },
      } }
    }
    if ((args.modelSelection as { model?: string } | undefined)?.model === 'missing') {
      return { isError: true, content: [], structuredContent: { code: 'model_unavailable', message: 'Missing' } }
    }
    return { isError: false, content: [], structuredContent: {
      threadId: args.threadId,
      modelSelection: args.modelSelection
        ? { instanceId: 'claudeAgent', model: 'claude-sonnet-4-6', options: [{ id: 'effort', value: 'high' }] }
        : { instanceId: 'codex', model: 'gpt-5', options: { effort: 'medium' } },
      runtimeMode: 'full-access', interactionMode: 'default',
    } }
  }, async () => {})
  const readOnly = await client.configure('mine')
  assert.deepEqual(readOnly.modelSelection, {
    instanceId: 'codex', model: 'gpt-5', options: [{ id: 'effort', value: 'medium' }],
  })
  const updated = await client.configure('mine', {
    instanceId: 'claudeAgent', model: 'claude-sonnet-4-6', options: [{ id: 'effort', value: 'high' }],
  })
  assert.deepEqual(updated.modelSelection, {
    instanceId: 'claudeAgent', model: 'claude-sonnet-4-6', options: [{ id: 'effort', value: 'high' }],
  })
  await assert.rejects(client.configure('foreign'), { state: 'invalid_response' })
  await assert.rejects(client.configure('mine', { instanceId: 'codex', model: 'missing', options: [] }),
    { code: 'model_unavailable' })
  assert.deepEqual(calls[0], ['t3_thread_configure', { threadId: 'mine' }])
  assert.deepEqual(calls[1], ['t3_thread_configure', {
    threadId: 'mine',
    modelSelection: { instanceId: 'claudeAgent', model: 'claude-sonnet-4-6', options: { effort: 'high' } },
  }])
  assert.deepEqual(calls[3], ['t3_thread_configure', {
    threadId: 'mine',
    modelSelection: { instanceId: 'codex', model: 'missing' },
  }])
})

test('findBranch locates a unique live thread on the issued branch and fails closed on ambiguity', async () => {
  const at = '2026-12-26T12:00:00.000Z'
  type Entry = { id: string; branch: string; archived?: boolean; settled?: boolean; readOnly?: true; missing?: boolean }
  const find = (entries: Entry[], nextCursor: number | null = null, exclude?: string) =>
    new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') {
      assert.equal(args.settled, false)
      const cursor = typeof args.cursor === 'number' ? args.cursor : 0
      const limit = typeof args.limit === 'number' ? args.limit : 50
      const slice = entries.slice(cursor, cursor + limit)
      const pageNext = cursor + slice.length < entries.length ? cursor + slice.length : nextCursor
      return { isError: false, content: [], structuredContent: {
        projectId: 'app', nextCursor: pageNext,
        threads: slice.map(entry => ({ threadId: entry.id, title: 'Ticket', projectId: 'app' })),
      } }
    }
    const entry = entries.find(item => item.id === args.threadId)!
    if (entry.missing) {
      return { isError: true, content: [], structuredContent: { code: 'thread_not_found', message: 'Gone' } }
    }
    return { isError: false, content: [], structuredContent: {
      thread: { threadId: entry.id, projectId: 'app', title: 'Ticket', status: 'idle',
        archived: Boolean(entry.archived), settled: Boolean(entry.settled), pendingRequestCount: 0,
        ...(entry.readOnly ? { readOnly: true } : {}),
        branch: entry.branch, worktreePath: '/wt/' + entry.id, providerInstanceId: 'codex', model: 'gpt-5',
        updatedAt: at },
      items: [], nextPosition: null, hasMore: false,
    } }
  }, async () => {}).findBranch('app', 'nessie/task/work', exclude)
  const hit = await find([
    { id: 't-archived', branch: 'nessie/task/work', archived: true },
    { id: 't-settled', branch: 'nessie/task/work', settled: true },
    { id: 't-readonly', branch: 'nessie/task/work', readOnly: true },
    { id: 't-gone', branch: 'nessie/task/work', missing: true },
    { id: 't-other', branch: 'nessie/other/work' },
    { id: 't-live', branch: 'nessie/task/work' },
  ])
  assert.equal(hit?.thread.threadId, 't-live')
  assert.equal(await find([{ id: 't-live', branch: 'nessie/task/work' }], null, 't-live'), null)
  assert.equal(await find([
    { id: 't-1', branch: 'nessie/task/work' },
    { id: 't-2', branch: 'nessie/task/work' },
  ]), null)
  const full = Array.from({ length: 200 }, (_, i) => ({ id: 't-' + i, branch: 'other' }))
  assert.equal(await find(full, 200), null)
})

test('child approval scan follows short pages and emits only verified, local pending approvals', async () => {
  const at = '2026-12-27T12:00:00.000Z'
  const child = { projectId: 'app', parentThreadId: 'parent', relationshipToParent: 'subagent',
    threadId: 'reviewer', title: 'Private reviewer' }
  const seen: string[] = []
  let latestRunId = 'first'
  let origin: string | undefined = latestRunId
  let conflicting = false
  let blocking = false
  let node = 'node:delegated-task:command%3Aone'
  const delegation = 'turn-item:delegated-task:command%3Aone'
  const lookups: unknown[] = []
  const client = new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') {
      assert.equal(args.includeSubagents, true)
      const first = args.cursor === 0
      return { isError: false, content: [], structuredContent: {
        projectId: 'app', nextCursor: first ? 1 : null, threads: first
          ? [{ ...child, threadId: 'fork', relationshipToParent: 'fork' }]
          : [child, { ...child, threadId: 'different-parent' }],
      } }
    }
    assert.equal(tool, 't3_thread_read')
    const threadId = String(args.threadId)
    if (threadId === 'parent' && args.itemId) lookups.push(args.itemId)
    if (threadId === 'parent') return { isError: false, content: [], structuredContent: {
      thread: { threadId, projectId: 'app', title: 'Parent', status: blocking ? 'running' : 'waiting',
        activeRunId: blocking ? latestRunId : null,
        latestRunId, pendingRequestCount: 0, archived: false, settled: false,
        providerInstanceId: 'codex', model: 'model', updatedAt: at,
        pendingBackgroundTasks: blocking ? undefined : ['reviewer', 'different-parent', 'fork'].flatMap(childId => [
          { kind: 'subagent', childThreadId: childId, runId: origin, description: 'Private reviewer' },
          ...(conflicting ? [{ kind: 'subagent', childThreadId: childId, runId: 'private' }] : []),
        ]) },
      items: args.itemId === delegation ? [{ sourceThreadId: threadId, visibility: 'local', itemId: delegation,
        subagentId: node, type: 'subagent', runId: origin, position: 5, status: 'running',
        title: null, text: null, textTruncated: false, updatedAt: at }] : [],
      hasMore: false, nextPosition: null,
    } }
    seen.push(threadId)
    const item = { sourceThreadId: threadId, visibility: 'local', itemId: 'approval', type: 'approval_request',
      runId: 'current', position: 0, status: 'waiting', title: null, text: 'Private command',
      textTruncated: false, updatedAt: at }
    return { isError: false, content: [], structuredContent: {
      thread: { ...child, threadId, parentThreadId: threadId === child.threadId ? 'parent' : 'other',
        status: 'running', activeRunId: 'current', pendingRequestCount: 2, archived: false, settled: false,
        providerInstanceId: 'codex', model: 'model', updatedAt: at },
      nextPosition: null, hasMore: false, items: [item,
        { ...item, itemId: 'secret', position: 1, type: 'secret_request' },
        { ...item, itemId: 'inherited', position: 2, visibility: 'inherited' },
        { ...item, itemId: 'previous', position: 3, runId: 'old' },
        { ...item, itemId: 'finished', position: 4, status: 'completed' }],
    } }
  }, async () => {})
  const scan = async () => client.childApprovalKeys((await client.read('parent', { limit: 1 })).thread)
  const keys = await scan()
  assert.deepEqual(seen.sort(), ['different-parent', 'reviewer'])
  assert.equal(keys.length, 1)
  assert.match(keys[0]!, /^[a-f0-9]{64}$/)
  assert.deepEqual(await scan(), keys)
  seen.length = 0
  latestRunId = 'later'
  assert.deepEqual(await scan(), [], 'the child stays pending across a parent turn change')
  origin = undefined
  assert.deepEqual(await scan(), [], 'missing origin does not imply the latest turn')
  origin = latestRunId
  conflicting = true
  assert.deepEqual(await scan(), [], 'conflicting parent evidence')
  assert.deepEqual(seen, [], 'do not read a child from another or unknown turn')
  blocking = true
  child.threadId = 'thread:delegated-task:command%3Aone'
  origin = 'first'
  assert.deepEqual(await scan(), [], 'a blocking delegation from an older turn stays private')
  assert.deepEqual(lookups, [delegation], 'request the exact activity even if it left the latest page')
  origin = latestRunId
  node = 'node:delegated-task:command%3Atwo'
  assert.deepEqual(await scan(), [], 'the delegated node must match the child')
  assert.deepEqual(seen, [])
  node = 'node:delegated-task:command%3Aone'
  assert.equal((await scan()).length, 1, 'a matching active delegation needs no pending task projection')
  assert.deepEqual(seen, [child.threadId])
})

test('long delegated IDs and invalid neighbours do not hide pending approvals', async () => {
  const command = encodeURIComponent('command:mcp:' + 'a'.repeat(36) + ':delegate-task:'
    + encodeURIComponent('読'.repeat(256)))
  const itemId = 'turn-item:delegated-task:' + command
  assert.ok(itemId.length > 2048)
  const ids = ['short', 'thread:delegated-task:' + command]
  const base = { projectId: 'app', title: 'Review', status: 'waiting', archived: false, settled: false,
    pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model', updatedAt: '2026-12-27T12:00:00.000Z' }
  const children = ids.map(threadId => ({ ...base, threadId, parentThreadId: 'parent',
    relationshipToParent: 'subagent' }))
  const client = new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') return { isError: false, content: [], structuredContent: {
      projectId: 'app', nextCursor: null, threads: [{ threadId: null }, ...children],
    } }
    assert.equal(tool, 't3_thread_read')
    if (args.threadId === 'parent') return { isError: false, content: [], structuredContent: {
      thread: { ...base, threadId: 'parent', latestRunId: 'turn', activeRunId: null,
        pendingBackgroundTasks: ids.map(childThreadId => ({ kind: 'subagent', childThreadId, runId: 'turn' })) },
      items: [{ sourceThreadId: 'parent', visibility: 'local', itemId, subagentId: 'node:delegated-task:' + command,
        runId: 'turn', type: 'subagent', position: 1, status: 'running', title: null, text: null,
        textTruncated: false, updatedAt: base.updatedAt }], hasMore: false, nextPosition: null,
    } }
    const child = children.find(c => c.threadId === args.threadId)!
    const runId = 'run:thread:' + encodeURIComponent(child.threadId) + ':ordinal:1'
    return { isError: false, content: [], structuredContent: {
      thread: { ...child, activeRunId: runId, latestRunId: runId, pendingRequestCount: 1 },
      items: [{ sourceThreadId: child.threadId, visibility: 'local', itemId: 'approval:' + runId,
        type: 'approval_request', status: 'pending', runId }], hasMore: false, nextPosition: null,
    } }
  }, async () => {})
  const parent = await client.read('parent', { limit: 1 })
  assert.equal(parent.items[0]?.itemId, itemId)
  let incomplete = false
  const keys = await client.childApprovalKeys(parent.thread, () => { incomplete = true })
  assert.equal(incomplete, true, 'an invalid neighbour leaves the signal due')
  assert.equal(new Set(keys).size, 2)
  assert.ok(keys.every(key => /^[a-f0-9]{64}$/.test(key)))
})

test('busy projects and large reviewer groups respect scan limits without forcing endless retries', async () => {
  const ids = Array.from({ length: 100 }, (_, i) => 'reviewer-' + i)
  const children = ids.map(threadId => ({ projectId: 'app', threadId, parentThreadId: 'parent',
    relationshipToParent: 'subagent', archived: false, settled: false, pendingRequestCount: 1 }))
  let reads = 0
  let retries = 0
  let partial = false
  const client = new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') return { isError: false, content: [], structuredContent: {
      projectId: 'app', nextCursor: 100, threads: children,
    } }
    if (args.threadId === 'parent') return { isError: false, content: [], structuredContent: {
      thread: { projectId: 'app', threadId: 'parent', title: 'Writer', status: 'waiting', archived: false,
        settled: false, latestRunId: 'turn', pendingRequestCount: 0, updatedAt: '2026-12-27T12:00:00.000Z',
        providerInstanceId: 'codex', model: 'test',
        pendingBackgroundTasks: ids.map(childThreadId => ({ kind: 'subagent', childThreadId, runId: 'turn' })) },
      items: [], hasMore: false, nextPosition: null,
    } }
    const thread = children.find(child => child.threadId === args.threadId)!
    reads++
    const next = args.afterPosition === 99
    if (partial && next && thread === children[0]) throw new Error('continuation failed')
    const changed = partial && next && thread === children[1]
    return { isError: false, content: [], structuredContent: {
      thread: { ...thread, pendingRequestCount: 2, activeRunId: changed ? 'replacement' : 'review' },
      hasMore: partial && next && thread === children[2] ? undefined : !next, nextPosition: next ? null : 99,
      items: next || partial ? [{ sourceThreadId: thread.threadId, visibility: 'local', runId: 'review',
        itemId: 'approval', type: 'approval_request', status: 'pending' }] : [],
    } }
  }, async () => {})
  const parent = await client.read('parent', { limit: 1 })
  const keys = await client.childApprovalKeys(parent.thread, () => { retries++ })
  assert.equal(new Set(keys).size, 8)
  assert.equal(reads, 16)
  assert.equal(retries, 0)
  partial = true
  const retained = await client.childApprovalKeys(parent.thread, () => { retries++ })
  assert.deepEqual(retained, keys.filter((_, i) => i !== 1), 'only a changed run invalidates a verified request')
  assert.equal(retries, 3, 'failed continuation, changed run and missing pagination flag')
})
