import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const revision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const tree = 'ee67e8fa3f1c8e7ad23ab00a78281841429e10d1'
const previousRevision = 'f686ed5ddea0d02221f4595f5551c07ff3d58832'
const previousDigest = '7de4c35b03ae40e1db0dc5d6f2264f78109d310c7becec7fab73250fe3b90cb2'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const [priorPath, view = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff'].includes(view)) {
  throw new Error('Usage: node materialize-bff1fa9e.mjs PRIOR_INVENTORY [--inventory|--diff]')
}
if (git('rev-parse', revision + '^{tree}').trim() !== tree) throw new Error('Product tree differs from pin')
const bytes = readFileSync(priorPath)
if (hash(bytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(bytes)
if (prior.sourceRevision !== previousRevision) throw new Error('Previous product revision differs')

const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
function caseKey(row) {
  const fields = axes.map(axis => row[axis])
  if (fields.some(value => typeof value !== 'string' || !value || value.trim() !== value)) {
    throw new Error('Invalid full case key')
  }
  return JSON.stringify(fields)
}
const sourcePaths = new Set(git('ls-tree', '-r', '--name-only', revision).split(/\r?\n/))
const sourceContents = new Map()
function checkSource(source, checkAnchor = true) {
  const [path, anchor] = source.split('#')
  if (!sourcePaths.has(path)) throw new Error('Source missing from product tree: ' + path)
  if (anchor && checkAnchor) {
    if (!sourceContents.has(path)) sourceContents.set(path, git('show', revision + ':' + path))
    if (!sourceContents.get(path).includes(anchor)) throw new Error('Source anchor missing: ' + source)
  }
}
const cases = new Map(prior.cases.map(row => [caseKey(row), row]))
if (cases.size !== 1267 || cases.size !== prior.cases.length) throw new Error('Unexpected previous case set')
const added = []
const replaced = []
const reviewed = []
const unsupported = [...prior.unsupported]
function add(entry, transport, principalMode, operation, stage, audience, source, owner, comparator) {
  const keyRow = { entry, transport, principalMode, operation, stage, audience }
  const key = caseKey(keyRow)
  if (cases.has(key)) throw new Error('Duplicate full key ' + key)
  const boundarySources = Array.isArray(source) ? source : [source]
  boundarySources.forEach(path => checkSource(path))
  const row = { ...keyRow, source: boundarySources[0], boundarySources, owner, comparator,
    qualification: 'source-defined; revision-matched independent evidence required' }
  cases.set(key, row)
  added.push({ key: JSON.parse(key), source: row.source, owner })
  return key
}
function replace(old, current, reason) {
  if (!cases.delete(JSON.stringify(old))) throw new Error('Missing replaced key ' + JSON.stringify(old))
  replaced.push({ old, current: current.map(JSON.parse), reason })
}

const paOwner = 'Shared Personal Assistant, Knowledge and chat publication maintainers'
const paAuthority = 'worker/src/run/execute/shared-presence-authority.ts#admitSharedPresence'
const paPlacement = 'packages/team-admin/src/personal-assistant-presence.ts#addPersonalAssistantPresence'
const paViewer = 'worker/src/run/execute/disclosure-viewer.ts#resolveDisclosureViewer'
const paToolAuthority = 'worker/src/run/run-live-authority.ts#resolveRunLiveEntitlements'
const paPublish = 'worker/src/run/execute/shared-presence-authority.ts#lockPresencePublication'
const complete = 'worker/src/run/execute/completion.ts#completeRunExecution'
const pageHttp = 'api/src/routes/knowledge-page-reads.ts'
const rowReader = 'worker/src/run/pa-tools/knowledge-access-viewers.ts#resolveKnowledgeAccessViewers'
const ownerWithRequester = 'pa-owner-with-live-room-requester'
const paComparator = 'Observe the exact requester admission and the separately signed-in owner’s actual resource access. The direct Knowledge tool resolves owner entitlements only after consuming both live proofs. The disclosure viewer intersects room/team/organization scope; the requester’s personal resource grants are not substituted.'
const ownerRead = add('01.08', 'worker', ownerWithRequester, 'read-source-page', 'read', 'shared-channel',
  [rowReader, paToolAuthority, paAuthority], paOwner, paComparator)
replace(['01.08','worker','another-owner-pa-presence','read-source-page','read','shared-channel'],
  [ownerRead], 'The source now requires the identified placement owner and independently verified original requester.')
add('01.08', 'http-placement', 'placing-pa-owner', 'authorize-shared-room-placement', 'write', 'shared-channel',
  ['api/src/routes/personal-assistant.ts#registerPersonalAssistantRoutes', paPlacement], paOwner,
  'Use the actual PA owner authenticated in the selected room. An unavailable current proof leaves no authorized placement.')
add('01.08', 'worker', 'requester-addressing-another-owner-pa', 'admit-original-requester-against-live-owner-placement', 'admission',
  'shared-channel', ['packages/db/src/conversation-message-admission.ts', paAuthority], paOwner,
  'Compare a permitted requester and denied requester against authenticated room access; use the same owner when changing the requester.')
add('01.08', 'http-resource', 'requester-addressing-another-owner-pa', 'read-source-page-as-requester-independent-of-pa-owner',
  'read', 'shared-channel', pageHttp, paOwner,
  'Separately sign in the requester to compare their own page right. The owner’s successful read does not establish the requester’s read.')
add('01.08', 'worker', ownerWithRequester, 'rebuild-room-disclosure-view-with-both-current-human-scopes', 'read',
  'shared-channel', [paViewer, paAuthority], paOwner, paComparator)
add('01.08', 'worker', ownerWithRequester, 'recheck-owner-and-all-requester-contributors-before-reply', 'publication',
  'shared-channel', [paPublish, complete], paOwner,
  'Observe a reply attributed to the owner in the original room. Withdraw owner or requester authority independently before the commit. Verify no widened audience or pending legacy placement adoption.')
for (const [principal, operation] of [
  ['requester-addressing-another-owner-pa', 'hold-reply-after-requester-room-authority-withdrawal'],
  ['placing-pa-owner', 'hold-reply-after-owner-proof-or-placement-withdrawal'],
  ['legacy-pa-placement-without-owner-proof', 'hold-reply-until-current-owner-reauthorizes-placement'],
]) {
  add('01.08', 'worker', principal, operation, 'control', 'shared-channel',
    [paAuthority, paPublish], paOwner, 'Keep the other principal and room fixture healthy where applicable. Observe the stage at which work stops and zero forbidden publication.')
}

const continuation = JSON.parse(git('show', revision + ':docs/testing/agent-permissions/coding-continuation-f686ed5d-disposition.json'))
if (continuation.sourceRevision !== previousRevision || continuation.frozenInventorySha256 !== previousDigest) {
  throw new Error('Coding continuation disposition is not for the previous frozen inventory')
}
for (const { key, source, observe } of continuation.add) {
  add(...key, source, continuation.owner, observe)
}
for (const row of continuation.unsupported) unsupported.push({ ...row, owner: continuation.owner })

const weeklyOwner = 'Weekly projection, channel and ticket authority maintainers'
const weeklyRead = 'api/src/mcp/tools/channels-inbox.ts#nessie_channels_messages_read'
const weeklySend = 'api/src/mcp/tools/channels-inbox.ts#nessie_channels_message_send'
const threadPost = 'api/src/routes/thread-message-create.ts'
const threadRead = 'api/src/routes/thread-replies.ts#registerThreadReplyRoutes'
const ticketWrite = 'api/src/mcp/tools/task-activity.ts#nessie_task_comment_add'
const ticketRead = 'api/src/mcp/tools/task-activity.ts#nessie_task_comment_list'
const nativeRead = 'worker/src/run/message-read-dispatch.ts#dispatchMessageReadTool'
const nativeSend = 'worker/src/run/pa-tools/message-delivery.ts'
const week = 'destination-channel'
const memberPair = 'paired-destination-human'
const receipt = 'Compare each exact committed message ID and its destination membership. Source calendar authority is a separate comparison.'
for (const [operation, stage] of [
  ['read-released-integer','retrieval'], ['read-released-copy-after-grant-withdrawal','retrieval'],
  ['read-copy-after-membership-change','retrieval'], ['reuse-released-integer','reuse'],
  ['reuse-released-copy-after-membership-change','reuse'],
]) {
  const current = add('01.12','mcp',memberPair,operation,stage,week,weeklyRead,weeklyOwner,
    'The paired credential acts as its authenticated selected-team human. A retained reviewer and departing paired member use their own credentials. ' + receipt)
  replace(['01.12','mcp','destination-member',operation,stage,week], [current],
    'Distinguish paired human authority from the direct browser session and requester-free native agent.')
}
for (const [transport, principal, source] of [
  ['http-thread-reply','destination-member',threadPost],
  ['mcp-channel-send',memberPair,weeklySend],
  ['native-message-tool','destination-agent',nativeSend],
]) {
  add(principal === 'destination-agent' ? '01.13' : '01.12', transport, principal,
    'quote-committed-count-in-original-post-thread', 'publication', week, [source, threadRead], weeklyOwner,
    'For each distinct committed root, compare the intended reply author and root ID, allowed same-room write and denied or withheld target separately. ' + receipt)
}
for (const [transport, principal, source] of [
  ['http-thread-reply','departed-destination-member',threadPost],
  ['mcp-channel-send','paired-departed-destination-member',weeklySend],
]) {
  add('01.12',transport,principal,'withhold-quote-after-destination-membership-withdrawal','control',week,
    source,weeklyOwner,'Attempt each original root using the departed actor without changing other rights. Observe zero reply writes and retain a separate eligible control.')
}
for (const transport of ['http-team-search','http-channel-search']) {
  add('01.12',transport,'destination-member','find-committed-count-and-exclude-hidden-twin','discovery',week,
    'api/src/routes/search.ts#registerSearchRoutes',weeklyOwner,'Use matching-value twins in a sibling channel and sibling team. Compare creator-visible existence and filtered member search.')
}
add('01.13','native-message-tool','destination-agent','retain-read-of-original-posts-after-other-member-leaves','retrieval',week,
  nativeRead,weeklyOwner,'Retain the native bound agent as a separate allowed principal. The removed member does not supply this positive control.')
add('01.13','mcp-ticket-comment','paired-human-ticket-writer','quote-each-released-count-in-permitted-ticket','write','destination-ticket',
  [weeklyRead,ticketWrite],weeklyOwner,'The same paired sponsor reads the post and writes the permitted ticket using boards_write. An allowed channel read alone is insufficient.')
add('01.13','mcp-ticket-comment','paired-human-ticket-reader','retain-excerpt-read-after-ticket-write-withdrawal','retrieval','destination-ticket',
  [weeklyRead,ticketRead],weeklyOwner,'Preserve channel and ticket read scope independently of write scope. Compare current ticket and source audiences.')
add('01.13','mcp-ticket-comment','paired-human-withdrawn-ticket-writer','withhold-ticket-quote-while-channel-read-persists','control','destination-ticket',
  [weeklyRead,ticketWrite],weeklyOwner,'Use the remaining read credential and verify both original comments remain unchanged after both refused writes.')
const noNativeTicket = add('01.13','agent-tool','destination-agent','withhold-ticket-quote-without-acting-member-or-supported-ticket-run','control',
  'destination-ticket','worker/src/run/pa-tools/ticket-member.ts#resolveTicketMember',weeklyOwner,
  'The requester-free destination chat agent is not in a ticket-work or supported board-issue run. Ordinary ticket writes require an acting member.')
replace(['01.13','agent-tool','destination-agent','quote-released-count-in-same-audience-ticket','publication','destination-ticket'],
  [noNativeTicket], 'Requester-free destination chat has no supported positive native ticket-write action. The separately admitted human-paired ticket operation stays distinct.')
unsupported.push({ entry: '01.13', transport: 'agent-tool', principalMode: 'destination-agent',
  operation: 'quote-released-count-in-same-audience-ticket', stage: 'publication', audience: 'destination-ticket',
  source: 'worker/src/run/pa-tools/ticket-member.ts#resolveTicketMember', status: 'unsupported-in-requester-free-destination-chat' })

const unclassified = prior.unclassified.filter(row => !(row.entry === '17.04' && row.variant === 'Coding session resume')
  && !(row.entry === '01.08' && row.status === 'unknown-comparator'))
for (const row of continuation.unknownComparators) unclassified.push({ ...row,
  status: 'unknown-comparator', source: 'packages/executor-manage/src/executor-session-actions.ts', owner: continuation.owner })
unclassified.push({ entry: '01.08', source: paViewer, owner: paOwner, status: 'unknown-comparator',
  reason: 'Both identities are now admitted by the product. A single signed human resource API call still cannot stand in for the dual-person room admission and owner resource effect. Compare the two human reads and reply audience independently.' })
const newKeys = new Set(added.map(row => JSON.stringify(row.key)))
for (const [key, row] of cases) {
  checkSource(row.source, false)
  if (newKeys.has(key)) continue
  const source = row.entry === '01.08' || row.entry === '01.06' && row.principalMode === 'private-owner'
    ? paAuthority : ['01.12','01.13'].includes(row.entry) ? weeklyRead : null
  if (!source) continue
  cases.set(key, { ...row, sourceScopeReview: { revision, source } })
  reviewed.push({ key: JSON.parse(key), source })
}
const inventory = { ...prior, sourceRevision: revision, sourceTree: tree, cases: [...cases.values()], unclassified, unsupported,
  candidateReconciliation: { previousRevision, previousDigest } }
const data = JSON.stringify(inventory) + '\n'
const delta = { sourceRevision: revision, sourceTree: tree, previousRevision, inventorySha256: hash(data),
  priorCount: prior.cases.length, caseCount: cases.size, unknownCount: unclassified.length, unsupportedCount: unsupported.length,
  added, replaced, reviewedInPlace: reviewed,
  missingFromPrior: added.map(row => row.key), extraInPrior: replaced.map(row => row.old) }
process.stdout.write(view === '--diff' ? JSON.stringify(delta) + '\n' : data)
