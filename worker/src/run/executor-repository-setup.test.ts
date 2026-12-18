import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { canonicalExecutorJson, type RepositorySetup } from '@nessie/schemas'
import { HostFailure, repositoryRefusal, type HostRequest } from '../repository-hooks/host.js'
import { inspect, install } from '../repository-hooks/sender.js'
import { offerRepositoryComputer, repositoryComputer } from './repository-computer.js'
import { connectRepository } from './pa-tools/repository-setup.js'

const setup: RepositorySetup = { action: 'connect', host: 'github.com', provider: 'github',
  repository: 'org/repo', pr: 5, ticketId: randomUUID() }
const origin = 'https://api.example'
const url = origin + '/api/triggers/' + randomUUID() + '/webhook'
const actor = { actor: 'owner', repositoryId: '3', generation: randomUUID(),
  plan: { action: 'connect' as const, target: randomUUID(), interrupted: [] } }
const unrelated = { name: 'web', id: 10, active: true, events: ['push'], config: { url: 'https://example.net' } }
const read: HostRequest = async path => {
  if (path === '/user') return { login: actor.actor }
  if (path === '/repos/org/repo') return { id: 3, full_name: setup.repository }
  if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [unrelated]
  throw new Error('Unexpected read')
}

test('missing hook rights and revoked sign-in return repair instructions without host output or writes', async () => {
  for (const [status, remedy] of [[403, /webhook read and write/], [401, /Sign in again/]] as const) {
    const sensitive = randomUUID()
    const request: HostRequest = async (path, method) => {
      assert.equal(method, undefined)
      if (path.includes('/hooks?')) throw Object.assign(new HostFailure(status), { message: sensitive })
      return read(path)
    }
    const result = await connectRepository({} as never, {} as never, setup, async () => {
      try { await inspect(request, setup) } catch (error) { return repositoryRefusal(error) }
      throw new Error('Expected a refusal')
    }, origin, async () => { throw new Error('Inspection must fail before reserving a trigger') })
    assert.ok(!result.includes(sensitive))
    assert.match(result, remedy)
  }
})

test('refused hook creation never patches a neighbour or exposes the rejected body', async () => {
  const sensitive = randomUUID()
  const writes: string[] = []
  const request: HostRequest = async (path, method, body) => {
    if (!method) return read(path)
    writes.push(method + ' ' + path)
    throw Object.assign(new HostFailure(403), { message: JSON.stringify(body) })
  }
  const result = await install(request, setup, actor, url, sensitive).catch(repositoryRefusal)
  assert.ok(!JSON.stringify(result).includes(sensitive))
  assert.deepEqual(result, { kind: 'refused', reason: 'rights' })
  assert.deepEqual(writes, ['POST /repos/org/repo/hooks'])
  writes.length = 0
  assert.deepEqual(await install(request, { ...setup, action: 'repair' },
    { ...actor, hookId: String(unrelated.id) }, url, sensitive).catch(repositoryRefusal),
  { kind: 'refused', reason: 'conflict' })
  assert.deepEqual(writes, [])
})

test('a different hook cannot take over a confirmed callback or forge an interrupted attempt', async () => {
  for (const marker of [actor.plan.target, randomUUID()]) {
    const request: HostRequest = async (path, method) => {
      assert.equal(method, undefined)
      if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [
        { ...unrelated, type: 'forgejo', config: { url: url + '?attempt=' + marker, content_type: 'json' },
          events: ['pull_request'] },
      ]
      return read(path)
    }
    const result = await install(request, { ...setup, provider: 'forgejo', host: 'forge.example' },
      { ...actor, hookId: '12', callbackId: actor.plan.target }, url, randomUUID()).catch(repositoryRefusal)
    assert.deepEqual(result, { kind: 'refused', reason: 'conflict' })
  }
})

test('only the owner can use the reviewed app and malformed or offline responses stay private', async () => {
  const id = randomUUID()
  const bad = randomUUID()
  const target = { bindingId: id, operationKey: 'mcp.call', sessionId: null, sessionProfile: null, codingSessionsServer: null }
  const dispatch = async () => ({ kind: 'result' as const, result: { output: bad, inputSummary: '', success: false } })
  const finish = async () => {}
  assert.equal(offerRepositoryComputer([{ id, operationKey: 'mcp.call', executorId: id,
    executor: { pairingOwnerUserId: randomUUID() }, capabilityRevision: { descriptor: {} } }],
  randomUUID(), () => ['nessie-repository'], dispatch, finish), undefined)
  const computer = repositoryComputer(target, id, dispatch, finish)
  const result = await connectRepository({} as never, {} as never, setup, computer, origin, async () => {})
  assert.ok(!result.includes(bad))
  assert.match(result, /Computer owner to reconnect/)
  assert.deepEqual(await computer({ setup: { ...setup, executorId: randomUUID() }, attemptId: randomUUID() }), { kind: 'refused', reason: 'offline' })
})

test('expired setup finishes its command record exactly once', async () => {
  const finished: [string, boolean][] = []
  const target = { bindingId: 'binding', operationKey: 'mcp.call', sessionId: null, sessionProfile: null,
    codingSessionsServer: null }
  const computer = repositoryComputer(target, 'computer', async () =>
    ({ kind: 'expired', capped: false, toolCallRecordId: 'record' }), async (id, ok) => { finished.push([id, ok]) })
  assert.deepEqual(await computer({ setup, attemptId: randomUUID() }), { kind: 'refused', reason: 'uncertain' })
  assert.deepEqual(finished, [['record', false]])
})

test('only eligible Computers are offered and an unambiguous one needs no executorId', async () => {
  const { combineExecutorToolsets } = await import('./executor-machine-toolset.js')
  const { buildExecutorReachBlock, loadExecutorReachFacts } = await import('./execute/executor-reach-facts.js')
  const called: string[] = []
  const machine = (executorId: string, eligible = true) => ({
    executorId, label: 'Computer ' + executorId,
    toolset: { descriptors: [], handledNames: new Set(), ...(eligible ? { repositorySetup: async () => {
      called.push(executorId)
      return { kind: 'refused', reason: 'rights' }
    } } : {}) } as unknown as import('./executor-toolset.js').ExecutorToolset,
  })
  const a = machine(randomUUID())
  const b = machine(randomUUID())
  const other = machine(randomUUID(), false)
  const one = combineExecutorToolsets([other, a])
  await one.repositorySetup!({ setup, attemptId: randomUUID() })
  assert.deepEqual(called, [a.executorId])
  const both = combineExecutorToolsets([a, b, other])
  const choice = await connectRepository({} as never, {} as never, setup, both.repositorySetup!, origin, async () => {})
  assert.ok(choice.includes(a.executorId) && choice.includes(b.executorId) && !choice.includes(other.executorId))
  assert.deepEqual(called, [a.executorId])
  await both.repositorySetup!({ setup: { ...setup, executorId: b.executorId }, attemptId: randomUUID() })
  assert.deepEqual(called, [a.executorId, b.executorId])
  const facts = await loadExecutorReachFacts({ executorBinding: { findFirst: async () => null } } as never,
    { machines: both.machines?.slice(0, 2), lease: { kind: 'already_bound' }, toolNames: both.handledNames,
      personUserId: null, runId: 'run', agentId: 'agent', channelId: 'channel', organizationId: 'org' } as never)
  const block = buildExecutorReachBlock(facts) ?? ''
  assert.ok(block.includes(a.executorId) && block.includes('agent_trigger_create'))
  assert.equal(both.descriptors.length, 0)
})

test('unrelated null events and provider config do not block Forgejo action subscriptions', async () => {
  let events: string[] = []
  const request: HostRequest = async (path, method, body) => {
    if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [
      { ...unrelated, events: null, config: { ...unrelated.config, extra: {} } },
      { id: 14, config: null, events: null },
      ...(events.length ? [{ id: 11, type: 'forgejo', config: { url: url + '?attempt=' + actor.plan.target, content_type: 'json' }, active: true, events }] : []),
    ]
    if (method === 'POST' && body) { events = (body as { events: string[] }).events; return null }
    if (method === 'POST' && path.includes('/tests')) return null
    return read(path)
  }
  const result = await install(request, { ...setup, host: 'forge.example', provider: 'forgejo' }, actor, url, randomUUID())
  assert.deepEqual(events.filter(e => e.startsWith('action_run_')).sort(),
    ['action_run_failure', 'action_run_recover', 'action_run_success'])
  assert.ok(result.kind === 'installed' && result.subscribed.includes('checks'))
})

test('GitHub hiding the hook list at install time means the account needs hook rights', async () => {
  const request: HostRequest = async path => {
    if (path.includes('/hooks?')) throw new HostFailure(404)
    return read(path)
  }
  assert.deepEqual(await install(request, setup, actor, url, randomUUID()).catch(repositoryRefusal),
    { kind: 'refused', reason: 'rights' })
})

test('Forgejo authorisation failure tells the owner how to install an application token privately', async () => {
  const result = await connectRepository({} as never, {} as never, { ...setup, provider: 'forgejo', host: 'forge.example' },
    async () => ({ kind: 'refused', reason: 'signIn' }), origin, async () => {})
  assert.match(result, /fj auth add-token/)
  assert.match(result, /stdin/)
  assert.doesNotMatch(result, /fj auth login/)
})

test('a malformed daemon failure after install dispatch leaves the outcome uncertain', async () => {
  const target = { bindingId: 'binding', operationKey: 'mcp.call', sessionId: null, sessionProfile: null,
    codingSessionsServer: null }
  const dispatch = async () => ({ kind: 'result' as const, result: {
    output: JSON.stringify({ success: false, code: 'EXECUTOR_MCP_CALL_FAILED' }), inputSummary: '', success: false,
  } })
  const computer = repositoryComputer(target, 'computer', dispatch, async () => {})
  const result = await computer({ setup, attemptId: actor.generation, sender: {
    ...actor, sealed: '', triggerId: randomUUID(), expiresAt: Date.now() + 50_000,
  } })
  assert.deepEqual(result, { kind: 'refused', reason: 'uncertain' })
})

test('a timed-out Forgejo create landing during a retry leaves one exact callback and every neighbour intact', async () => {
  const forge = { ...setup, provider: 'forgejo' as const, host: 'forge.example' }
  const hook = (id: number, address: string) => ({ id, type: 'forgejo', active: true,
    config: { url: address, content_type: 'json' }, events: ['pull_request', 'pull_request_comment'] })
  const neighbours = [hook(3, url + '/other'), hook(4, url + '?other=1'),
    hook(5, url.replace('api.example', 'another.example')), hook(6, url + '?attempt=x&other=1')]
  const hooks: typeof neighbours = []
  let delayed: ReturnType<typeof hook> | undefined
  const request: HostRequest = async (path, method, data) => {
    if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [...hooks]
    if (path.includes('/tests?')) return null
    if (path.endsWith('/hooks') && method === 'POST') {
      const address = (data as { config: { url: string } }).config.url
      if (!delayed) { delayed = hook(11, address); throw new HostFailure(0) }
      hooks.push(...neighbours, delayed, hook(12, address))
      return null
    }
    if (path.includes('/hooks/')) {
      const index = hooks.findIndex(row => path.endsWith('/' + row.id))
      assert.ok(index >= 0)
      if (!method) return hooks[index]
      assert.equal(method, 'DELETE')
      assert.ok(hooks[index]!.id > 10)
      hooks.splice(index, 1)
      return null
    }
    return read(path)
  }
  const first = await install(request, forge, actor, url, randomUUID()).catch(repositoryRefusal)
  assert.deepEqual(first, { kind: 'refused', reason: 'uncertain' })
  const retry = { ...actor, generation: randomUUID(),
    plan: { ...actor.plan, target: randomUUID(), interrupted: [actor.plan.target] } }
  const second = await install(request, forge, retry, url, randomUUID()).catch(repositoryRefusal)
  assert.equal(second.kind, 'installed')
  assert.equal(hooks.length, neighbours.length + 1)
  assert.deepEqual(hooks.slice(0, neighbours.length), neighbours)
  assert.equal(hooks.at(-1)?.id, 12)
})

for (const suffix of ['?attempt=manual', '?attempt=', '?attempt=' + randomUUID(), '']) {
  test('an unissued Forgejo callback conflicts without deletion: ' + (suffix || 'bare path'), async () => {
    const hook = (id: number, suffix: string) => ({ id, type: 'forgejo', active: true,
      config: { url: url + suffix, content_type: 'json' }, events: ['pull_request'] })
    const hooks = [hook(11, '?attempt=' + actor.plan.target), hook(12, suffix)]
    const writes: string[] = []
    const request: HostRequest = async (path, method) => {
      if (method) writes.push(method)
      if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : hooks
      if (path.endsWith('/12')) return hooks[1]
      return read(path)
    }
    const result = await install(request, { ...setup, provider: 'forgejo', host: 'forge.example' },
      { ...actor, hookId: '11', callbackId: actor.plan.target }, url, randomUUID()).catch(repositoryRefusal)
    assert.deepEqual(writes, [])
    assert.deepEqual(result, { kind: 'refused', reason: 'conflict' })
  })
}

test('a Forgejo create landing after final readback requires reconciliation before success', async () => {
  const forge = { ...setup, provider: 'forgejo' as const, host: 'forge.example' }
  const hook = (id: number, address: string) => ({ id, type: 'forgejo', active: true,
    config: { url: address, content_type: 'json' }, events: ['pull_request'] })
  const hooks: ReturnType<typeof hook>[] = []
  let delayed: ReturnType<typeof hook> | undefined
  const request: HostRequest = async (path, method, data) => {
    if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [...hooks]
    if (path.endsWith('/hooks') && method === 'POST') {
      const address = (data as { config: { url: string } }).config.url
      if (!delayed) { delayed = hook(11, address); throw new HostFailure(0) }
      hooks.push(hook(12, address))
      return null
    }
    if (path.includes('/tests?')) return null
    if (path.includes('/hooks/')) {
      const index = hooks.findIndex(row => path.endsWith('/' + row.id))
      if (!method) return hooks[index]
      assert.equal(method, 'DELETE')
      hooks.splice(index, 1)
      return null
    }
    return read(path)
  }
  const key = randomUUID()
  await install(request, forge, actor, url, key).catch(repositoryRefusal)
  const retry = { ...actor, generation: randomUUID(), plan: { ...actor.plan, reconcileUntil: Date.now() + 30_000 } }
  const result = await install(request, forge, retry, url, key).catch(repositoryRefusal)
  assert.equal(hooks.length, 0)
  hooks.push(delayed!)
  assert.deepEqual(result, { kind: 'refused', reason: 'reconciling' })
  const final = await install(request, forge, { ...actor, generation: randomUUID() }, url, key)
  assert.equal(final.kind, 'installed')
  assert.deepEqual(hooks.map(item => item.id), [11])
})

test('repository setup command payloads stay canonicalizable when hookId and callbackId are unset', async () => {
  const target = { bindingId: 'binding', operationKey: 'mcp.call', sessionId: null, sessionProfile: null,
    codingSessionsServer: null }
  const seen: string[] = []
  const computer = repositoryComputer(target, 'computer', async (_t, _tool, args) => {
    seen.push(canonicalExecutorJson({ args, runId: 'run-1' }))
    return { kind: 'result' as const, result: {
      output: JSON.stringify({ success: true, content: [{ type: 'text', text: JSON.stringify({ kind: 'observed', hook: null }) }] }),
      inputSummary: 'Repository setup', success: true,
    } }
  }, async () => {})
  const readback = await computer({
    setup, attemptId: actor.generation,
    readback: {
      actor: actor.actor, repositoryId: actor.repositoryId, triggerId: randomUUID(),
      hookId: undefined, callbackId: undefined,
      plan: { action: 'connect', target: actor.plan.target, interrupted: undefined },
    },
  })
  assert.deepEqual(readback, { kind: 'observed', hook: null })
  const sender = await computer({
    setup, attemptId: actor.generation,
    sender: {
      actor: actor.actor, repositoryId: actor.repositoryId, triggerId: randomUUID(),
      generation: actor.generation, expiresAt: Date.now() + 50_000, sealed: 'abc',
      callbackId: undefined,
      plan: { action: 'connect', target: actor.plan.target, interrupted: undefined },
    },
  })
  assert.deepEqual(sender, { kind: 'observed', hook: null })
  assert.equal(seen.length, 2)
  assert.ok(!seen[0]!.includes('hookId') && !seen[0]!.includes('callbackId'))
  assert.ok(!seen[1]!.includes('callbackId'))
})
