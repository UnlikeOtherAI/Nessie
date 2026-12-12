import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const revision = '5713e550f49761bb7689d9b87027139c202c4c80'
const tree = '71de032ffcaf61c3813ab0278c0fd30cc9ae8d0d'
const previousRevision = '10e413f57723b89d886e3466d3f563e8989a536f'
const previousDigest = 'be8eece4f21edfeae9de63d3a14c7d18b781a22c3bf8d68a003c38f9b66ed44e'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const [priorPath, mode = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff'].includes(mode)) {
  throw new Error('Usage: node materialize-5713e550.mjs PREVIOUS_INVENTORY [--inventory|--diff]')
}
const root = git('rev-parse', '--show-toplevel')
if (resolve(root) !== resolve(process.cwd()) || git('rev-parse', 'HEAD') !== revision ||
    git('rev-parse', 'HEAD^{tree}') !== tree ||
    git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none')) {
  throw new Error('Expected the exact clean 5713e550 product checkout')
}
const priorBytes = readFileSync(priorPath)
if (hash(priorBytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(priorBytes)
if (prior.sourceRevision !== previousRevision) throw new Error('Previous inventory revision differs')
const { caseKey } = await import(pathToFileURL(join(root, 'scripts/agent-permissions/score.mjs')))
const sourceCache = new Map()
function checkSource(source) {
  const [path, anchor] = source.split('#')
  if (!sourceCache.has(path)) sourceCache.set(path, readFileSync(join(root, path), 'utf8'))
  if (anchor && !sourceCache.get(path).includes(anchor)) throw new Error('Missing candidate source anchor ' + source)
}
const owner = 'Knowledge, run-context and tool egress maintainers'
const sourceReceipt = 'worker/src/run/pa-tools/knowledge-basis.ts#recordKnowledgeVersionRead'
const placementJournal = 'packages/runtime/src/consumed-source-sink.ts#createConsumedSourceSink'
const useGate = 'worker/src/run/execute/context-source-authority.ts#authorizeContextSources'
const publishGate = 'worker/src/run/execute/exact-space-publication.ts#authorizeExactSpacePublication'
const complete = 'worker/src/run/execute/completion.ts#completeRunExecution'
const egressGate = 'worker/src/run/execute/private-conversation-write-gate.ts#blocksExactSpaceEgress'
const egressDispatch = 'worker/src/run/execute/tool-authorization.ts#authorizeToolExecution'
const cases = new Map(prior.cases.map(row => [caseKey(row), row]))
if (cases.size !== 1187 || cases.size !== prior.cases.length) throw new Error('Unexpected previous key set')
for (const row of cases.values()) checkSource(row.source)
const added = []
const changed = []

// Changed source gates also affect unchanged read and downstream disclosure keys.
// Observe the exact entry rather than assuming a shared producer gives it a receipt.
for (const [key, row] of cases) {
  const selectedTriggerRead = ['05.01', '06.01', '06.02', '07.01'].includes(row.entry) &&
    ['read-source-page', 'read-ownerless-page-under-exact-private-space-membership',
      'forward-authorized-provider-input', 'withhold-protected-version-after-read-before-provider-reuse',
      'lock-live-space-and-version-before-committing-derived-reply',
      'filter-private-derived-reply-by-current-exact-space-membership'].includes(row.operation)
  const documentEvent = ['09.01', '09.02', '09.03'].includes(row.entry) &&
    ['read-source-page', 'read-pinned-version', 'forward-authorized-provider-input',
      'publish-document-review'].includes(row.operation)
  if (!selectedTriggerRead && !documentEvent) continue
  const change = { revision, source: [sourceReceipt, placementJournal, useGate, publishGate, complete, egressDispatch] }
  cases.set(key, { ...row, candidateBoundaryChange: change })
  changed.push({ key: JSON.parse(key), ...change })
}

function add(entry, transport, principalMode, operation, stage, audience, source, apiComparator) {
  const dimensions = { entry, transport, principalMode, operation, stage, audience }
  const key = caseKey(dimensions)
  if (cases.has(key)) throw new Error('Duplicate exact case key ' + key)
  for (const file of Array.isArray(source) ? source : [source]) checkSource(file)
  const paths = Array.isArray(source) ? source : [source]
  const row = { ...dimensions, source: paths[0], boundarySources: paths, owner, apiComparator,
    evidenceStatus: 'source-only; exact arm evidence requires full-key matching' }
  cases.set(key, row)
  added.push(row)
}
const member = 'exact-space-authorized-member'
const sourceComparator = 'Compare authorized page/version access to the mounted human Knowledge API; retained-use denial after a move is a separate agent effect.'
const consumerComparator = 'Compare the source API under the same verified member and observe the retained content/effect independently. Same-principal API parity for retained-use and transactional publication remains unattested.'
const egressComparator = 'Use an otherwise healthy scoped tool with an authorized non-exact source as the positive control. No general same-principal Resource API replay of the agent content-based refusal has been established.'
const privateDestination = 'exact-space-scoped-context'

for (const [operation, source] of [
  ['retain-page-version-and-placement', 'worker/src/run/pa-tools/knowledge.ts#runKbPageReadTool'],
  ['retain-both-diff-versions-and-placement', 'worker/src/run/pa-tools/knowledge-diff.ts#runKbPageDiffTool'],
  ['retain-markdown-document-versions-and-placement', 'worker/src/run/pa-tools/knowledge-document-io.ts#readMarkdownDocument'],
  ['retain-draft-base-version-and-placement', 'worker/src/run/pa-tools/knowledge-write.ts#runKbDraftWriteTool'],
  ['retain-publish-review-version-and-placement', 'worker/src/run/pa-tools/knowledge-write.ts#runKbPublishRequestTool'],
  ['retain-document-email-attachment-version-and-placement', 'worker/src/run/pa-tools/email-attachments.ts#loadRunDocumentAttachments'],
  ['retain-document-email-media-version-and-placement', 'worker/src/run/pa-tools/email-body-media.ts#readPage'],
]) {
  add('09.05', 'agent-tool', member, operation, 'read', privateDestination,
    [source, sourceReceipt, placementJournal], sourceComparator)
}

for (const [operation, stage, source] of [
  ['withhold-retained-version-after-page-moves-to-another-space', 'inference', useGate],
  ['withhold-retained-version-after-source-access-withdrawal', 'inference', useGate],
  ['lock-version-and-parent-page-before-derived-publication', 'publication', publishGate],
  ['verify-derived-publication-after-version-placement-change', 'publication', publishGate],
  ['verify-mixed-source-spaces-and-current-source-role-at-commit', 'publication', complete],
]) {
  add('09.05', 'worker-run', member, operation, stage, 'authorized-reply-destination', source, consumerComparator)
}

for (const [operation, audience] of [
  ['prevent-public-web-search-fetch-or-media-request-with-exact-source', 'public-network'],
  ['prevent-browser-navigation-or-write-with-exact-source', 'browser-external-page'],
  ['prevent-external-integration-call-with-exact-source', 'external-tool-destination'],
  ['prevent-mail-customer-or-social-send-with-exact-source', 'out-of-team-recipient'],
  ['prevent-unscoped-workflow-content-write-with-exact-source', 'organization-workflow-catalog'],
  ['prevent-project-surface-or-operator-write-with-exact-source', 'broader-project-audience'],
]) {
  add('09.06', 'agent-tool', member, operation, 'tool-egress', audience,
    [egressDispatch, egressGate], egressComparator)
}
add('09.06', 'worker-reply', member, 'allow-contained-reply-with-exact-space-disclosure',
  'publication', 'authorized-reply-destination', [complete, publishGate], consumerComparator)

const unclassified = [
  ...prior.unclassified,
  { entry: '09.05', source: publishGate, owner, status: 'unattested-comparator-or-observer',
    reason: 'Observe the mixed-source and moved-version commit paths independently of the page GET and provider-input gate.' },
  { entry: '09.06', source: egressDispatch, owner, status: 'unattested-comparator-or-observer',
    reason: 'Resolve the same-principal comparator and supported tool/destination matrix for all egress classes. A direct predicate result alone does not prove an attempted external effect was blocked.' },
]
const inventory = {
  ...prior,
  sourceRevision: revision,
  sourceTree: tree,
  cases: [...cases.values()],
  unclassified,
  candidateReconciliation: { previousRevision, previousDigest },
}
const serialized = JSON.stringify(inventory) + '\n'
const difference = {
  sourceRevision: revision,
  sourceTree: tree,
  previousRevision,
  inventorySha256: hash(serialized),
  priorCount: prior.cases.length,
  caseCount: cases.size,
  unclassifiedCount: unclassified.length,
  added: added.map(row => ({ key: JSON.parse(caseKey(row)), source: row.source })),
  removed: [],
  revisedInPlace: changed,
}
process.stdout.write(mode === '--diff' ? JSON.stringify(difference) + '\n' : serialized)
