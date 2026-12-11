import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [inventoryFile, firstFile, secondFile, ...extra] = process.argv.slice(2)
if (!inventoryFile || !firstFile || !secondFile || extra.length) {
  throw new Error('Usage: select-306835dc-third.mjs INVENTORY FIRST_60 SECOND_51')
}
const sourceRevision = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const sourceTree = 'd066bc1dc3322b42ceebf34f015627808bbbba74'
const inventorySha256 = 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
const firstSha256 = '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c'
const secondSha256 = 'd9cd738773a8636fcdf73ab4a18b6dfca9c33bb8bde4a8555d37148198baaa12'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
function load(file, pinned) {
  const bytes = readFileSync(file)
  if (sha(bytes) !== pinned) throw Error('Unpinned input ' + file)
  const parsed = JSON.parse(bytes)
  if (parsed.sourceRevision !== sourceRevision) throw Error('Unexpected revision')
  return parsed
}
const inventory = load(inventoryFile, inventorySha256)
const first = load(firstFile, firstSha256)
const second = load(secondFile, secondSha256)
if (git('rev-parse', sourceRevision + '^{tree}').trim() !== sourceTree) throw Error('Unexpected product tree')
const axes = ['entry','transport','principalMode','operation','stage','audience']
const keyOf = row => axes.map(axis => row[axis])
const id = key => JSON.stringify(key)
const expected = new Map(inventory.cases.map(row => [id(keyOf(row)), row]))
const reserved = new Set([...first.cases, ...second.cases, ...first.chronology].map(row => id(row.key)))
if (expected.size !== 1304 || reserved.size !== 121) throw Error('Unexpected frozen coverage')
const sourceCache = new Map()
function anchor(path, marker) {
  if (!sourceCache.has(path)) sourceCache.set(path, git('show', sourceRevision + ':' + path))
  if (marker && !sourceCache.get(path).includes(marker)) throw Error('Missing source anchor ' + path + '#' + marker)
}
const selected = []
const sidecars = []
const seen = new Set()
function add(group, key, fixture, api, worker, observation, status = 'fixture-backed') {
  const row = expected.get(id(key))
  if (!row || reserved.has(id(key)) || seen.has(id(key))) throw Error('Unregistered, overlapping or repeated ' + id(key))
  seen.add(id(key))
  for (const path of [fixture,api[0],worker[0],row.source.split('#')[0]]) anchor(path)
  anchor(...api)
  anchor(...worker)
  const item = { key, group, fixture, api, worker, source: row.source, observation, status }
  if (status === 'component') sidecars.push(item)
  else selected.push(item)
}
const explicit = 'worker/test-harness/explicit-resource-evidence.test.ts'
const chat = 'worker/test/db/run-chat-entry-resources.test.ts'
const page = ['api/src/routes/knowledge-page-reads.ts','/api/knowledge-base/pages/:pageId']
const native = ['worker/src/run/pa-tools/knowledge.ts','runKbPageReadTool']
for (const [entry,operation,destination] of [
  ['04.01','read-source-page','configured-destination'],
  ['04.05','read-source-page','personal-assistant-conversation'],
  ['04.07','read-source-page','project-manager-conversation'],
  ['04.08','read-authorized-handoff-input','design-conversation'],
  ['04.09','read-authorized-handoff-input','agent-mailbox'],
]) add('explicit human launches',[entry,'http','human-invoker',operation,'read',destination],
  explicit,page,native,'Match the signed invoker, ordinary launch, exact page/version and worker effect. For design/mailbox also join the actual kickoff page reference.')
for (const [entry, transport, principal, audience] of [
  ['01.06','worker','human-invoker','channel'],
  ['16.05','worker-steer','inherited-run','origin-conversation'],
  ['18.02','http-voice-handoff','voice-session-owner','origin-conversation'],
]) add('chat action variations',[entry,transport,principal,'read-source-page','read',audience],
  chat,page,native,'Match explicit structured personal recipient, exact active steer, or signed voice occurrence as applicable. Use the human who actually reaches kb_page_read. Preflight current normal dispatch and durable origin rather than adopting the old component label.')
const pending = 'worker/test-harness/private-trigger-bulk.test.ts'
for (const [operation, path, tool] of [
  ['list-entitled-items','/api/knowledge-base/spaces/:spaceId/pages','runKbListTool'],
  ['search-entitled-items','/api/knowledge-base/search','runKbSearchTool'],
  ['read-preview','/api/knowledge-base/search','runKbSearchTool'],
]) add('pending webhook discovery',['16.06','worker','private-owner',operation,'discovery','configured-destination'],
  pending,[page[0],path],[native[0],tool],
  'Extend the pending lane with its existing ordinary discovery probe. Freeze exact original retained delivery, queue and actor, then compare IDs or exact snippets separately after drain.',
  'fixture-adapter')
add('exact-space source',['09.05','agent-tool','exact-space-authorized-member','retain-page-version-and-placement','read','exact-space-scoped-context'],
  'worker/test-harness/exact-space-reply-publication.test.ts',page,native,
  'Pin matching latest exact page/version and space, sign the same source-effective human, and join native retained-source placement. Keep publication and engine egress out of this read.',
  'fixture-adapter')
add('mixed-lineage recipient',['09.05','http-thread-read','destination-member','retain-direct-source-requirement-for-mixed-space-and-conversation-lineage','retrieval','authorized-reply-destination'],
  'worker/test-harness/mixed-reply-recipient.test.ts',['api/src/routes/thread-replies.ts','registerThreadReplyRoutes'],
  ['worker/src/run/pa-tools/message-history.ts','runMessageHistoryTool'],
  'Match same destination reader and exact mixed-source committed reply through signed retrieval and native history. No independent start from HTTP retrieval.')
add('Computer command custody',['04.04','http','session-owner','dispatch-scoped-session-command','write','session'],
  explicit,['api/src/services/executor-session-starts.ts','startExecutorSession'],['worker/src/run/coding-session-tools.ts'],
  'Signed owner option/launch and exact executor command queue can be observed. Current fixture ends without attached native provider and cannot supply that effect.','component')
add('DeepWater source authority',['17.24','worker-run','original-agent-with-current-source-authority','reauthorize-research-parent-before-protected-effect','resume','origin-research-conversation'],
  'api/test/fixtures/deepwater-wake-execution-pair.ts',['api/src/routes/integrations/research-runs.ts','registerResearchRunRoutes'],
  ['worker/src/run/execute/deepwater-wake-admission.ts'],
  'Repeat the original signed requester GET and same live source gate before wake. The GET alone gives neither a worker resume comparator nor an equivalent actor-authored reply.','component')
add('CRM private notice',['19.05','http-thread-read','watch-notice-recipient','read-committed-me-notice','retrieval','watcher-private-assistant-thread'],
  'worker/test-harness/output-recipient-permissions.test.ts',['api/src/routes/thread-replies.ts','registerThreadReplyRoutes'],
  ['worker/src/control/crm-record-watch-delivery.ts','deliverCrmRecordWatch'],
  'Repeat signed recipient reads and notice persistence with zero starts. The configured watcher or bounded feed worker is a different actor; no paired same-recipient tool read in the existing fixture.','component')
add('retained call alert',['20.03','http-alert-read','formerly-invited-room-member','withhold-missed-call-alert-after-room-membership-withdrawal','retrieval','eligible-call-recipient'],
  'worker/test-harness/output-recipient-permissions.test.ts',['api/src/routes/alerts.ts'],
  ['packages/db/src/user-alerts.ts','visibleUserAlertWhere'],
  'Use current signed alert read and independently retain existence. A previously invited departed member has no comparable allowed arm for this exact withholding key. Realtime invite is a distinct product operation.','component')
const blockers = []
function limit(group, fixture, source, reason, filter) {
  anchor(fixture)
  anchor(source)
  const keys = inventory.cases.filter(row => !reserved.has(id(keyOf(row))) && !seen.has(id(keyOf(row))) && filter(row)).map(keyOf)
  blockers.push({ group, fixture, source, reason, keys })
}
const views = ['list-entitled-items','search-entitled-items','read-preview','read-conversation','read-source-page','read-source-attachment']
limit('Outbox return','api/test/outbox-routes-db.test.ts','worker/src/run/orchestrate-outbox.ts',
  'Normal structural wake is registered. Existing route fixture does not bind an act-as-requesting-user worker and same-person protected read. Calibrate those before expanding views.',
  row => row.entry === '01.11' && views.includes(row.operation))
limit('Approval resume','api/test/approval-resume.test.ts','api/src/routes/approvals.ts',
  'Normal POST resolve needs a genuine admitted predecessor, usable assignment and retained resource scope. 01.09 aliases must be reconciled with 16.03 before counting.',
  row => ['01.09','16.03'].includes(row.entry) && views.includes(row.operation))
limit('Personal connected mailbox','worker/test/db/email-trigger-reply-context.test.ts','api/src/routes/connected-mail.ts',
  'Ordinary signed mailbox and attachment routes exist. Demonstrate same account, owner, retained trigger and exact normal body/attachment read in the triggered tool. Metadata, download versus save, and sending are different.',
  row => row.entry === '11.03' && ['read-mail-thread','read-mail-attachment'].includes(row.operation))
limit('Autonomous nested delivery','worker/test/db/nested-workflow-event.test.ts','worker/src/run/execute/nested-sponsored-authority.ts',
  'Parent, sponsor and publisher attest provenance; they cannot sign as the child resource actor. Need exact matched child resource API before adding a comparison.',
  row => ['13.01','13.02','13.03','13.04','14.03'].includes(row.entry) && row.operation === 'read-authorized-handoff-input')
limit('Task-set generated views','worker/test/db/task-set-resource-comparison.test.ts','worker/src/task-sets/processor.ts',
  'The processor catalog is limited to configured research, with the assigned item supplied as input. No ordinary built-in Knowledge/history views during these stages.',
  row => ['15.02','15.03'].includes(row.entry) && views.includes(row.operation))
limit('Remaining committed copies','worker/test-harness/private-trigger-bulk.test.ts','api/src/routes/thread-replies.ts',
  'Destination API alone cannot prove native retained retrieval under the same reader. Require a fixture with ordinary follow-up History, exact output basis and current grant for each candidate lane before counting.',
  row => row.operation === 'read-committed-copy' && row.principalMode === 'private-owner')
if (selected.length !== 13 || sidecars.length !== 4) throw Error('Unexpected matching-case count')
const byEntry = Object.fromEntries([...new Set(selected.map(row => row.key[0]))].sort()
  .map(entry => [entry, selected.filter(row => row.key[0] === entry).length]))
process.stdout.write(JSON.stringify({ sourceRevision, sourceTree, inventorySha256, firstSha256, secondSha256,
  axes, caseCount: selected.length, byEntry, cases: selected, components: sidecars, blockers,
  note: 'Prospective source selection. Fixture adapters are required where marked. No new case result or claim of 50.' }) + '\n')
