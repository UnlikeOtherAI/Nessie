import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [inventoryFile, priorSelectionFile, subset, ...extra] = process.argv.slice(2)
if (!inventoryFile || !priorSelectionFile || extra.length || subset && !['chat-and-continuation','weekly-destination'].includes(subset)) {
  throw new Error('Usage: node select-306835dc-next.mjs INVENTORY_306 CURRENT_60_SELECTION')
}
const sourceRevision = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const sourceTree = 'd066bc1dc3322b42ceebf34f015627808bbbba74'
const inventorySha256 = 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
const priorSelectionSha256 = '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const shown = path => git('show', sourceRevision + ':' + path)
const verify = (file, digest) => {
  const bytes = readFileSync(file)
  if (hash(bytes) !== digest) throw new Error('Unexpected bytes in ' + file)
  return JSON.parse(bytes)
}
const inventory = verify(inventoryFile, inventorySha256)
const prior = verify(priorSelectionFile, priorSelectionSha256)
if (inventory.sourceRevision !== sourceRevision || prior.sourceRevision !== sourceRevision
  || git('rev-parse', sourceRevision + '^{tree}').trim() !== sourceTree) throw new Error('Wrong product')
const axes = ['entry','transport','principalMode','operation','stage','audience']
const key = row => axes.map(axis => row[axis])
const rows = new Map(inventory.cases.map(row => [JSON.stringify(key(row)),row]))
const reserved = new Set(prior.cases.map(row => JSON.stringify(row.key)))
if (rows.size !== 1304 || rows.size !== inventory.cases.length || reserved.size !== 60) throw new Error('Wrong cardinality')
const anchorCache = new Map()
function anchor([file, marker]) {
  if (!anchorCache.has(file)) anchorCache.set(file, shown(file))
  if (marker && !anchorCache.get(file).includes(marker)) throw new Error('Missing source anchor ' + file + '#' + marker)
}
const pages = 'api/src/routes/knowledge-page-reads.ts'
const reads = 'worker/src/run/pa-tools/knowledge.ts'
const chatFixture = 'worker/test-harness/chat-continuation-bulk.eval.ts'
const weeklyFixture = 'api/test/fixtures/weekly-publication-matrix.mjs'
const mcp = 'api/src/mcp/tools/channels-inbox.ts'
const threadRead = ['api/src/routes/thread-replies.ts','/api/threads/:threadId/messages/:messageId']
const pair = (method, route, api, engine, projection) => ({ method, route, api, engine, projection })
const protectedOps = {
  'read-source-page': pair('GET','/api/knowledge-base/pages/:pageId',pages,[reads,'runKbPageReadTool'],'exact version and protected content'),
  'read-source-attachment': pair('GET','/api/knowledge-base/pages/:pageId/versions/:versionId/download',
    'api/src/routes/knowledge-base-files.ts',[reads,'runKbPageReadTool'],'exact version bytes and absent storage read in denied arm'),
  'list-entitled-items': pair('GET','/api/knowledge-base/spaces/:spaceId/pages',pages,
    [reads,'runKbListTool'],'returned explicit page IDs and separately confirmed denied fixture existence'),
  'search-entitled-items': pair('POST','/api/knowledge-base/search',pages,[reads,'runKbSearchTool'],'exact query and selected space; compare repository IDs'),
  'read-preview': pair('POST','/api/knowledge-base/search',pages,[reads,'runKbSearchTool'],'exact query, selected space and protected snippet bytes'),
  'read-conversation': pair('GET','/api/threads/:threadId/messages','api/src/routes/threads.ts',
    ['worker/src/run/pa-tools/message-history.ts','runMessageHistoryTool'],'exact approved plain-text history and absent denied target content'),
  'read-configured-source-as-live-authorizer': pair('GET',threadRead[1],threadRead[0],
    ['worker/src/run/execute/channel-policy-admission.ts'],'same saved manager/user, provider sees exact governed source only in allow arm'),
  'read-assigned-item': pair('GET','/api/task-sets/:id/items/:itemId','api/src/routes/task-sets.ts',
    ['worker/src/task-sets/processor.ts'],'same task-set owner, original assigned item/source and retained journal evidence'),
}
const ingress = {
  '01.02': ['worker/src/run/orchestrate.ts','executeOrchestrateDecideJob'],
  '01.03/http': ['api/src/routes/agent-conversations.ts','registerAgentConversationRoutes'],
  '01.03/mcp': [mcp,'nessie_channels_message_send'],
  '01.04': ['worker/src/run/orchestrate.ts','resolveConversationDecisions'],
  '01.07': ['worker/src/run/orchestrate.ts','executeOrchestrateDecideJob'],
  '02.02': ['worker/src/run/execute/channel-policy-admission.ts'],
  '15.01': ['worker/src/task-sets/processor.ts'],
  '16.01': ['api/src/routes/runs.ts','/api/runs/:runId/restart'],
  '16.02': ['worker/src/run/execute/continuation.ts','startAutoContinuation'],
  '16.05': ['worker/src/run/execute/conversation-arrivals.ts'],
}
const adoption = {
  '01.03/mcp': 'Preflight ordinary paired sponsor, real signed MCP ingress and same selected team. Earlier evidence lacked separate ingress witnesses on some arms.',
  '01.07/mcp': 'Bind exact ordinary signed MCP source to the actual native run admission; keep the worker transport as its own key.',
  '15.01': 'Measure the admitted item-input read. A journal hit, source admission and a physical provider start have separate evidence.',
  '16.01': 'Calibrate the true signed restart from an ordinary verified predecessor with intact current scope and attribution.',
  '16.02': 'Requires an independently admitted predecessor and real automatic evidence bridge. Do not classify a DB-seeded checkpoint as successful ordinary continuation.',
  '16.05': 'Capture original pending sequence/message and author before withdrawal or drain, then the actual successor and current grant.',
}
const chat = JSON.parse(shown('docs/testing/agent-permissions/bff1fa9e-chat-continuation-tranche.json'))
const committed = ['read-released-integer','read-released-copy-after-grant-withdrawal','read-copy-after-membership-change']
const weekly = {
  'quote-committed-count-in-original-post-thread': pair('POST','/api/threads/:threadId/messages',
    'api/src/routes/thread-message-create.ts',[mcp,'nessie_channels_message_send'],'exact persisted root, author, quote and terminal causal orchestrate.decide'),
  'quote-each-released-count-in-permitted-ticket': pair('POST','/api/tasks/:taskId/comments',
    'api/src/routes/task-comments.ts',['api/src/mcp/tools/task-activity.ts','nessie_task_comment_add'],
    'exact persisted excerpts and current authorized ticket author under live boards_write'),
  'retain-excerpt-read-after-ticket-write-withdrawal': pair('GET','/api/tasks/:taskId/comments',
    'api/src/routes/task-comments.ts',['api/src/mcp/tools/task-activity.ts','nessie_task_comment_list'],
    'committed excerpt and current ticket ACL under active boards_read, independently distinguish revoked writer credential'),
}
for (const op of committed) weekly[op] = pair('GET',threadRead[1],threadRead[0],[mcp,'nessie_channels_messages_read'],
  'exact committed message, destination member, source consent and destination membership tracked independently')
const specimens = [
  ...chat.cases.filter(row => !['16.03','17.01'].includes(row.entry)).map(row => ({ key: row.key, group: 'chat-and-continuation' })),
  ...inventory.cases.filter(row => ['01.12','01.13'].includes(row.entry) && Object.hasOwn(weekly,row.operation)
    && (row.entry === '01.12' || row.transport === 'mcp-ticket-comment')).map(row => ({ key: key(row), group: 'weekly-destination' })),
]
const seen = new Set()
const cases = specimens.map(({key,group}) => {
  const id = JSON.stringify(key)
  const row = rows.get(id)
  if (!row || reserved.has(id) || seen.has(id)) throw new Error('Missing, overlapping or repeated tuple ' + id)
  seen.add(id)
  const channelWeekly = group === 'weekly-destination'
  const comparator = (channelWeekly ? weekly : protectedOps)[row.operation]
  if (!comparator) throw new Error('No comparator for ' + id)
  const lane = row.entry + '/' + row.transport
  const entrySource = channelWeekly ? comparator.engine : ingress[lane] ?? ingress[row.entry]
  const fixture = channelWeekly ? weeklyFixture
    : row.entry === '02.02' ? 'worker/test-harness/channel-policy-route-evidence.eval.ts'
      : row.entry === '15.01' ? 'worker/test/db/task-set-resource-comparison.test.ts' : chatFixture
  for (const boundary of [entrySource,[comparator.api,comparator.route],comparator.engine,[fixture]]) anchor(boundary)
  return { key, group, source: row.source, entrySource, fixture, comparator,
    preflight: adoption[lane] ?? adoption[row.entry] ?? (channelWeekly
      ? 'Use the same signed and paired human within the selected team. Record both actual authority states separately.'
      : 'Record the original attributed human and live grant in both independently observed resource arms.') }
})
if (cases.length !== 51) throw new Error('Expected 51 distinct comparisons')
const countBy = list => Object.fromEntries([...new Set(list)].sort().map(value => [value,list.filter(item => item === value).length]))
const result = { sourceRevision, sourceTree, inventorySha256, priorSelectionSha256, axes, caseCount: cases.length,
  byEntry: countBy(cases.map(row => row.key[0])), byOperation: countBy(cases.map(row => row.key[3])), cases,
  open: [
    { keys: chat.cases.filter(row => row.entry === '16.03').map(row => row.key), reason: 'Signed Approval resolution is reachable. A six-view retained resource comparison still needs a calibrated predecessor and assignment-safe resume.' },
    { keys: chat.cases.filter(row => row.entry === '17.01').map(row => row.key), reason: 'Live Goal attachment validates a different boundary. Do not assume it supplies six matched ordinary continuation resource observations.' },
    { keys: inventory.cases.filter(row => ['withhold-quote-after-destination-membership-withdrawal',
      'withhold-ticket-quote-while-channel-read-persists'].includes(row.operation)).map(key),
      reason: 'Departed-member and withdrawn-programme modes have no same-principal opposite authorization arm for the exact operation.' },
    { scope: 'autonomous team-agent, requester-free Fern, provider input or independent source effects',
      reason: 'Human-signed REST cannot be substituted for autonomous actor authority. Scope-only, provider and chronological observations need exact dedicated witnesses.' },
  ],
  note: 'Prospective selection. Existing evidence calibrates scope and interfaces. Capture fresh exact-revision matched results; do not reclassify older captures.' }
const full = JSON.stringify(result) + '\n'
if (subset) {
  const selected = cases.filter(row => row.group === subset)
  process.stdout.write(JSON.stringify({ sourceRevision, sourceTree, inventorySha256,
    sourceSelectionSha256: hash(full), axes, caseCount: selected.length, cases: selected }) + '\n')
} else process.stdout.write(full)
