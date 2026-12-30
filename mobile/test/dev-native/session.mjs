// One T3 session with everything the phone can draw: a finished turn folded away, failed and long commands, an agent,
// more commands than their box holds, a compaction, a handoff, a turn at work, and the computer's model
// catalogue. The rows come from the same made-up session that T3's own rules are tested with
// (packages/t3-feed/tests/example.ts).
//
// DEV_NATIVE_SESSION names a file with another session, `{ session, detail, catalog }`, to look at the screen with a
// real one. Keep such a file out of the repository.
//
// DEV_NATIVE_OLD_COMPUTER=1 leaves the model catalogue out, as a Nessie Computer from before it does.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { exampleCatalog, exampleSession, linkedWork } from '../../../packages/t3-feed/tests/example.ts'

const ENVIRONMENT = '30000000-0000-4000-8000-000000000002'
const reply = [
  '## What changed', '',
  'The cart now adds the discount **before** tax. See [`cart/total.ts:42`](/studio/store/cart/total.ts:42) and '
    + '[pull request #218](https://github.com/example/store/pull/218).', '',
  '1. `sum()` reads the discount once.', '2. An empty cart costs **0**, not `NaN`.', '',
  '```ts', "export const total = (cart: Cart) => cart.lines.reduce((sum, line) => sum + line.price, 0)", '```', '',
  '| Case | Before | After |', '| --- | --- | --- |', '| Two books | 21.60 | 19.44 |', '| Empty | NaN | 0.00 |', '',
  '> The shipping price is not part of this change.',
].join('\n')

/** The turn at work ran more commands than their box holds, of many heights once they are opened, and then spoke. */
const manyCommands = items => {
  const command = items.find(({ item }) => item.type === 'command_execution' && item.status === 'completed')
  const words = items.at(-1)
  const next = (row, index, item) => {
    const position = items.length + index + 1
    const id = `item-${position}`
    return { ...row, position, sourceItemId: id,
      item: { ...row.item, id, runId: words.item.runId, nodeId: words.item.nodeId, providerTurnId: words.item.providerTurnId,
        ordinal: position, startedAt: words.item.startedAt, completedAt: words.item.completedAt, ...item } }
  }
  const ran = Array.from({ length: 24 }, (_, index) => next(command, index, {
    input: `pnpm test cart/case-${index + 1}.test.ts`,
    output: Array.from({ length: 1 + index * 3 }, (__, line) => `case ${index + 1}.${line + 1} passed`).join('\n') }))
  return [...ran, next(words, ran.length, { messageId: 'message-tested', text: 'Every case of the cart passes.' })]
}

const entries = [
  ...['cart', 'cart/total.ts', 'cart/total.test.ts', 'cart/pages', 'cart/pages/checkout.tsx', 'node_modules', 'README.md',
    'package.json'].map(path => ({ path, kind: path.includes('.') ? 'file' : 'directory',
    ...(path === 'node_modules' ? { ignored: true } : {}) })),
]
const diff = `diff --git a/cart/total.ts b/cart/total.ts
--- a/cart/total.ts
+++ b/cart/total.ts
@@ -1,4 +1,6 @@ import { sum } from '../sum'
 export const total = (cart: Cart) => {
-  return sum(cart.lines) * (1 + cart.taxRate) - cart.discount
+  // The discount goes before tax, and an empty cart costs nothing.
+  const net = Math.max(0, sum(cart.lines) - cart.discount)
+  return net * (1 + cart.taxRate)
 }
diff --git a/cart/total.test.ts b/cart/total.test.ts
--- /dev/null
+++ b/cart/total.test.ts
@@ -0,0 +1,240 @@
${Array.from({ length: 240 }, (_, index) => `+test('case ${index + 1}', () => assert.equal(total(carts[${index}]), ${index}))`).join('\n')}
`

const example = () => {
  const { items, runs } = exampleSession()
  const end = items.findIndex(({ item }) => item.type === 'assistant_message' && item.phase === 'final_answer')
  items[end] = { ...items[end], item: { ...items[end].item, text: reply } }
  const review = items.find(({ item }) => item.type === 'subagent')
  Object.assign(review.item, { childThreadId: 'basket', title: 'Check the cart total', result: 'The totals agree.' })
  items.push(...manyCommands(items))
  items.push(...linkedWork(items, '30000000-0000-4000-8000-000000000001'))
  return {
    session: {
      id: 'handoff', title: 'Fix the cart total after a discount', projectTitle: 'Store', projectMonogram: 'ST',
      branch: 'fix/cart-total', updatedAt: '2026-12-28T09:13:05.000Z', running: true, section: 'active',
      status: 'working', provider: 'claudeAgent', model: 'claude-opus-5-6', pullRequestCount: 1, canOrganize: true,
    },
    detail: {
      thread: {
        id: 'handoff', title: 'Fix the cart total after a discount', projectId: 'store', branch: 'fix/cart-total',
        worktreePath: '/studio/store', providerInstanceId: 'claude-work', runtimeMode: 'full-access',
        modelSelection: { instanceId: 'claude-work', model: 'claude-opus-5-6', options: [{ id: 'effort', value: 'xhigh' }] },
      },
      items, runs,
    },
    catalog: exampleCatalog(),
  }
}

export function createExampleSession(machine) {
  const file = process.env.DEV_NATIVE_SESSION
  const { session, detail, catalog } = file ? JSON.parse(readFileSync(file, 'utf8')) : example()
  const path = `/api/v1/executors/${machine.id}/t3-sessions/${session.id}`
  const keyOf = () => createHash('sha256').update(JSON.stringify(catalog)).digest('hex').slice(0, 32)
  const now = () => new Date().toISOString()
  const read = asked => {
    const catalogKey = keyOf()
    return {
      executorId: machine.id, machineLabel: machine.label, environmentId: ENVIRONMENT, threadId: session.id, session,
      messages: [], launchingAgent: null, canSend: true, bridgeReady: true, historyCursor: null, hasMoreHistory: false,
      providers: catalog.providers.map(({ instanceId, models }) => ({ provider: instanceId, models: models.map(({ slug }) => slug) })),
      ...detail, ...(asked === null || process.env.DEV_NATIVE_OLD_COMPUTER === '1' ? {} : { catalogKey, ...(asked === catalogKey ? {} : { catalog }) }),
    }
  }
  const say = ({ message, provider, model, options, mode, clientActionId }) => {
    const id = 'nessie-' + clientActionId
    if (!message || !clientActionId) return { status: 400, json: {} }
    if (provider && model) detail.thread.modelSelection = { instanceId: provider, model, options: options ?? [] }
    const at = now()
    const run = { id: 'run-' + id, ordinal: detail.runs.length + 1, status: mode === 'queue' ? 'queued' : 'running',
      requestedAt: at, startedAt: at, completedAt: null, modelSelection: detail.thread.modelSelection }
    detail.runs.push(run)
    detail.items.push({ position: detail.items.length + 1, visibility: 'local', sourceThreadId: session.id, sourceItemId: id,
      item: { id, threadId: session.id, runId: run.id, nodeId: id, providerThreadId: null, providerTurnId: null,
        nativeItemRef: null, parentItemId: null, ordinal: detail.items.length + 1, status: 'completed', title: null,
        startedAt: at, completedAt: at, updatedAt: at, type: 'user_message', messageId: id, text: message, streaming: false,
        createdBy: 'user', creationSource: 'nessie', inputIntent: 'turn_start', attachments: [] } })
    return { json: { data: { delivered: true } } }
  }
  const star = ({ changes }) => {
    for (const { provider, model, favorite } of changes) {
      const kept = catalog.settings.favorites.filter(entry => entry.provider !== provider || entry.model !== model)
      catalog.settings.favorites = favorite ? [...kept, { provider, model }] : kept
    }
    return { json: { data: { saved: true } } }
  }
  const choose = ({ provider, model, options }) => {
    detail.thread.modelSelection = { instanceId: provider, model, options: options ?? [] }
    return { json: { data: { saved: true } } }
  }
  const stop = () => {
    for (const run of detail.runs) if (run.status === 'running') Object.assign(run, { status: 'interrupted', completedAt: now() })
    return { json: { data: { interrupted: true } } }
  }
  const answer = ({ requestId }) => {
    detail.runtimeRequests = (detail.runtimeRequests ?? []).filter(request => request.id !== requestId)
    for (const { item } of detail.items) if (item.requestId === requestId) Object.assign(item, { status: 'completed', completedAt: now() })
    return { json: { data: { responded: true } } }
  }
  const actions = {
    'GET ': request => ({ json: { data: read(new URL(request.url()).searchParams.get('catalog')) } }),
    'POST /send': say, 'POST /favorites': star, 'PUT /model': choose, 'POST /interrupt': stop,
    'POST /respond': answer,
    'POST /inspect': ({ kind }) => ({ json: { data: { result: kind === 'diff' ? { diff } : { entries } } } }),
  }
  return {
    row: session,
    owns: address => address === path || address.startsWith(path + '/'),
    respond(address, request) {
      const act = actions[request.method() + ' ' + address.slice(path.length)]
      if (!act) return { status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } }
      return act(request.method() === 'GET' ? request : JSON.parse(request.postData() || '{}'))
    },
  }
}
