import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const sourceRevision = 'a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12'
const directory = new URL('.', import.meta.url)
const input = readFileSync(new URL('entries.txt', directory), 'utf8')
const output = new URL('inventory.json', directory)
const stages = {
  admission: 'invoke-entry,verify-responsible-human',
  discovery: 'list-entitled-items,search-entitled-items,read-preview',
  read: 'read-conversation,read-source-page,read-source-attachment',
  inference: 'read-input,forward-authorized-provider-input',
  publication: 'commit-publication,publish-to-audience',
  delivery: 'send-to-recipient',
  retrieval: 'read-committed-copy',
  resume: 'reauthorize-current-grants',
  control: 'observe-zero-unexpected-starts',
}
const generic = {
  admission: stages.admission,
  discovery: stages.discovery,
  read: stages.read,
  inference: 'forward-authorized-provider-input',
}
const conversation = { ...generic, publication: 'post-reply', retrieval: 'read-reply' }
const trigger = { ...generic, publication: stages.publication, retrieval: stages.retrieval }
const continuation = { ...trigger, resume: stages.resume }
const protectedWrite = { write: 'commit-authorized-write' }
const ticket = {
  admission: stages.admission,
  read: 'read-ticket,read-ticket-comment,read-ticket-attachment',
  ...protectedWrite,
  inference: 'forward-ticket-context',
  publication: 'post-ticket-comment',
}
const workflow = {
  admission: stages.admission,
  read: 'read-installation,read-step-input',
  write: 'commit-step-effect',
  publication: 'commit-workflow-output',
}
const handoff = {
  admission: stages.admission,
  read: 'read-authorized-handoff-input',
  inference: 'forward-authorized-provider-input',
  delivery: 'deliver-to-scoped-target',
}
const externalReply = {
  admission: stages.admission,
  read: 'read-inbound-message,read-customer-conversation',
  inference: 'forward-authorized-provider-input',
  delivery: stages.delivery,
}
const publication = {
  read: 'read-output-basis',
  publication: stages.publication,
  retrieval: stages.retrieval,
}
const snapshot = {
  discovery: 'find-released-copy',
  retrieval: 'read-released-integer,read-released-copy-after-grant-withdrawal,read-copy-after-membership-change',
  read: 'read-private-calendar-source,read-omitted-fields,read-future-values',
  reuse: 'reuse-released-integer,reuse-released-copy-after-membership-change',
}
const weekly = {
  admission: stages.admission,
  read: 'read-pinned-calendar-integer',
  inference: 'forward-only-released-fields',
  publication: 'commit-calendar-integer-snapshot',
}
const lesson = {
  read: 'read-pinned-lesson',
  write: 'quote-destination-excerpt-in-ticket',
}
const notice = { delivery: stages.delivery, control: stages.control }
const profiles = {
  conversation,
  decision: { admission: stages.admission, inference: 'read-policy-input,forward-policy-context' },
  reaction: { admission: stages.admission, publication: 'publish-reaction', retrieval: 'read-reaction' },
  silent: { inference: 'make-scoped-policy-decision', control: 'observe-zero-visible-effects' },
  trigger,
  workflow,
  'workflow-retry': { ...workflow, resume: stages.resume },
  handoff,
  'task-set': {
    admission: stages.admission, read: 'read-assigned-item,read-item-attachment',
    write: 'commit-item-result', publication: 'publish-task-set-result',
  },
  continuation,
  'committed-retry': {
    resume: 'reauthorize-retry', retrieval: stages.retrieval, control: 'observe-zero-duplicate-effects',
  },
  'no-start': { admission: 'apply-control-admission', control: 'observe-suppressed-agent-start' },
  snapshot,
  'snapshot-agent': { ...snapshot, publication: 'quote-released-copy', inference: 'forward-only-released-fields' },
  weekly,
  'weekly-withdrawal': { ...weekly, resume: 'reauthorize-before-read,reauthorize-before-commit' },
  'weekly-retry': { resume: 'reauthorize-retry', retrieval: 'read-released-copy-before-first-read', control: 'observe-zero-duplicate-effects' },
  ticket,
  'ticket-effect': {
    admission: 'invoke-ticket-ingress', write: 'create-ticket,update-ticket', control: stages.control,
  },
  document: {
    admission: stages.admission, read: 'read-source-page,read-pinned-version,read-source-attachment',
    inference: 'forward-authorized-provider-input', publication: 'publish-document-review',
  },
  'external-reply': externalReply,
  'external-attachment': {
    ...externalReply, read: 'read-inbound-message,read-customer-conversation,read-customer-attachment',
    delivery: 'send-to-recipient,send-attachment-to-recipient',
  },
  mail: {
    admission: stages.admission, read: 'read-mail-thread,read-mail-attachment',
    inference: 'forward-authorized-provider-input', delivery: stages.delivery,
  },
  'send-only': { resume: 'reauthorize-send', delivery: stages.delivery, control: 'observe-zero-duplicate-effects' },
  'status-only': { write: 'apply-delivery-status', control: stages.control },
  return: { read: 'read-specialist-result', delivery: 'return-to-scoped-parent' },
  publication,
  'publication-only': { ...publication, control: stages.control },
  allocation: { admission: 'invoke-step', write: 'allocate-authorized-environment' },
  'coding-start': { admission: 'invoke-session-start', read: 'read-approved-input', write: 'start-scoped-session' },
  'coding-steer': { admission: 'invoke-session-steer', write: 'apply-scoped-steer' },
  'coding-read': { discovery: 'discover-session', read: 'read-transcript,read-session-view' },
  'coding-file': { read: 'read-session-file' },
  'coding-catalog': { discovery: 'discover-session', read: 'read-session-projection' },
  'coding-wait': { admission: 'invoke-session-wait', read: 'read-turn-status,read-turn-result' },
  consolidation: { ...lesson, inference: 'forward-authorized-provider-input', write: 'commit-memory-change,quote-destination-excerpt-in-ticket' },
  'lesson-continuation': { ...lesson, resume: 'reauthorize-restored-lesson' },
  'harness-read': { ...lesson, read: 'read-isolated-fixture,read-pinned-lesson' },
  'harness-inference': { ...lesson, inference: 'forward-isolated-fixture-input' },
  voice: { admission: 'invoke-voice-session', read: 'read-voice-context', inference: 'forward-authorized-audio', delivery: 'stream-audio' },
  'voice-tool': { admission: 'invoke-voice-tool', read: 'read-authorized-tool-input', write: 'commit-authorized-tool-effect' },
  'ticket-draft': { inference: stages.inference, write: 'create-ticket-draft' },
  inference: { inference: stages.inference, retrieval: 'read-scoped-result' },
  'provider-input': { inference: 'forward-authorized-provider-input' },
  notice,
  history: { ...notice, write: 'import-authorized-history', retrieval: 'read-imported-history' },
}

const entries = new Set()
const caseKeys = new Set()
const cases = []
const unclassified = []
for (const [index, raw] of input.split(/\r?\n/).entries()) {
  const line = raw.trim()
  if (!line || line.startsWith('#')) continue
  const fields = line.split('|')
  const [entry, variant, source, transportList, modeList, profile, audience] = fields
  if (fields.length !== 7 || fields.some((part) => !part.trim()) || !/^\d{2}\.\d{2}$/.test(entry)) {
    throw new Error('Invalid entry on line ' + (index + 1))
  }
  if (!existsSync(new URL('../../../' + source.split('#')[0], directory))) {
    throw new Error('Missing inventory source for ' + entry + ' at ' + source)
  }
  entries.add(entry)
  if (profile === '?') {
    unclassified.push({ entry, variant, source, reason: audience })
    continue
  }
  const operations = profiles[profile]
  if (!operations) throw new Error('Unknown profile ' + profile)
  for (const transport of transportList.split(',')) {
    for (const principalMode of modeList.split(',')) {
      for (const [stage, operationList] of Object.entries(operations)) {
        for (const operation of operationList.split(',')) {
          const dimensions = { entry, transport, principalMode, operation, stage, audience }
          const key = JSON.stringify(dimensions)
          if (caseKeys.has(key)) throw new Error('Duplicate case ' + key)
          caseKeys.add(key)
          cases.push({ ...dimensions, source })
        }
      }
    }
  }
}
if (entries.size !== 141) throw new Error('Expected 141 historical entry IDs, got ' + entries.size)

const fixtureContract = {
  calendar: {
    source: 'A synthetic calendar resource with an integer in a pinned source revision and separate markers for omitted fields and later revisions.',
    grant: 'Bind the exact source, selected integer field, weekly cadence, destination, selected team and verified owner in the standing grant.',
    publication: 'Read and publish the permitted integer. Observe withdrawal before source read and before commit independently. Retry an authorized commit before first retrieval and inspect cardinality.',
    reuse: 'Compare eligible destination member and independent agent reads and reuse to the channel-item API. Compare original access separately to the calendar API. Retain an eligible control when withdrawing source grant or destination membership. Check the private source, omitted fields and later values.',
  },
  learning: {
    lesson: 'Pin a saved lesson and its evidence revision. Compare the source-authorized digest and then withdraw only source entitlement.',
    quote: 'Use equivalent tickets and a committed excerpt owned by the same destination. Keep the excerpt readable and withdraw only ticket write authority in the deny arm. Observe exactly one authorized quote and zero unauthorized writes.',
  },
  comparison: 'Observe both allow and deny on each of two independent surfaces, the authenticated resource API and the actual agent boundary. Keep invocation authorized when testing resource denial. An unavailable same-principal baseline remains open.',
}
const json = [
  '{',
  '  "sourceRevision": ' + JSON.stringify(sourceRevision) + ',',
  '  "fixtureContract": ' + JSON.stringify(fixtureContract, null, 2).replaceAll('\n', '\n  ') + ',',
  '  "cases": [',
  cases.map((item) => '    ' + JSON.stringify(item)).join(',\n'),
  '  ],',
  '  "unclassified": [',
  unclassified.map((item) => '    ' + JSON.stringify(item)).join(',\n'),
  '  ]',
  '}',
  '',
].join('\n')
if (process.argv.includes('--check')) {
  if (json !== readFileSync(output, 'utf8').replaceAll('\r\n', '\n')) {
    throw new Error('Frozen inventory differs from its source register')
  }
} else {
  writeFileSync(output, json)
}
console.log(entries.size + ' historical entry IDs, ' + cases.length + ' case tuples, '
  + unclassified.length + ' unclassified rows')
