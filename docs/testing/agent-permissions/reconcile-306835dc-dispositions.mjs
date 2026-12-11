import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const sourceRevision = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const digest = 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
const hash = value => createHash('sha256').update(value).digest('hex')
const file = process.argv[2]
if (!file || process.argv.length !== 3) throw new Error('Usage: reconcile-306835dc-dispositions.mjs INVENTORY')
const bytes = readFileSync(file)
const inventory = JSON.parse(bytes)
if (hash(bytes) !== digest || inventory.sourceRevision !== sourceRevision || inventory.cases.length !== 1304) {
  throw new Error('Candidate inventory changed')
}
const prior = JSON.parse(readFileSync(new URL('candidate-bff1fa9e-dispositions.json', import.meta.url)))
const axes = ['entry','transport','principalMode','operation','stage','audience']
const publicCases = row => axes.map(axis => row[axis])
const sources = new Set(execFileSync('git',['ls-tree','-r','--name-only',sourceRevision],
  { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim().split(/\r?\n/))
const groups = []
const classified = { unclassified: new Set(), unsupported: new Set() }

function group(name, open, unsupported, status, source, note, find = () => false) {
  for (const path of source) if (!sources.has(path)) throw new Error('Missing exact source ' + path)
  const rows = Object.fromEntries(Object.entries({ unclassified: open, unsupported }).map(([kind, numbers]) => [
    kind, numbers.map(ordinal => {
      const row = inventory[kind][ordinal]
      if (!row || classified[kind].has(ordinal)) throw new Error('Duplicate or absent disposition ' + ordinal)
      classified[kind].add(ordinal)
      const frozenRowSha256 = hash(JSON.stringify(row))
      const historical = kind === 'unclassified' ? prior.rows.find(record => record.ordinal === ordinal) : null
      if (historical && historical.frozenRowSha256 !== frozenRowSha256) throw new Error('Historical row differs ' + ordinal)
      return { ordinal, entry: row.entry, frozenRowSha256,
        owner: row.owner ?? historical?.owner, historicalSource: row.source,
        normalEntry: historical?.normalEntry, operation: historical?.operation, principal: historical?.principal,
        historicalLabel: row.variant ?? row.operation, frozenReason: row.reason }
    }),
  ]))
  const keys = inventory.cases.filter(find).map(publicCases)
  groups.push({ name, status, source, note, rows, exactAdjacentKeyCount: keys.length, exactAdjacentKeys: keys })
}
const entry = (...entries) => row => entries.includes(row.entry)
const op = (...ops) => row => ops.includes(row.operation)
const both = (...predicates) => row => predicates.every(predicate => predicate(row))
const mode = (...modes) => row => modes.includes(row.principalMode)
const transport = (...transports) => row => transports.includes(row.transport)
const views = ['read-source-page','read-source-attachment','list-entitled-items','search-entitled-items','read-preview','read-conversation']

group('memory search and consolidation', [0,1,9,10,11], [], 'aliases or fixture names; separate normal reads available',
  ['api/src/routes/agent-memories.ts','api/src/routes/knowledge-page-reads.ts','packages/runtime/src/search-query-embedding.ts',
    'worker/src/run/memory-consolidation.ts','worker/test-harness/learning/heldout.ts','worker/test-harness/learning/live-retention.ts'],
  'Registered selected-team memory list/revision read and Knowledge search cover their actual protected results. The embedding miss is internal to search. Consolidation creates memory candidates, while held-out and retention names refer to fixture controllers. No separate ranked export or consolidation ticket writer is registered. Keep native ticket quotes on their own named entry.',
  both(entry('17.02','17.10','17.15'),op('quote-destination-excerpt-in-ticket','read-pinned-lesson')))

group('weekly committed copy and native source', [3,4,13], [10], 'same-human matched subset available; autonomous authority separate',
  ['api/src/routes/team-calendar.ts','api/src/routes/thread-replies.ts','api/src/mcp/tools/calendar.ts',
    'api/src/mcp/tools/task-activity.ts','worker/src/run/execute/completion.ts','worker/src/run/pa-tools/ticket-member.ts'],
  'Execute the ten registered same-human destination/ticket pairs in the 306 next tranche. Source calendar owner and recipient are separate roles. Requester-free completion can quote to the bound room, and native read observes that actor; signed or paired human Calendar/ticket rules cannot stand in for it. The exact requester-free native ticket quote is unsupported.',
  both(entry('01.12','01.13'),op('read-released-integer','read-released-copy-after-grant-withdrawal','read-copy-after-membership-change',
    'quote-committed-count-in-original-post-thread','quote-each-released-count-in-permitted-ticket',
    'retain-excerpt-read-after-ticket-write-withdrawal','withhold-ticket-quote-without-acting-member-or-supported-ticket-run',
    'withhold-explicit-send-without-acting-user','read-private-calendar-source','read-omitted-event-fields','read-later-window')))

group('team-agent Trigger resource credentials', [5,6,7,8], [6], 'cross-track comparator unavailable',
  ['api/src/routes/trigger-intake.ts','api/src/routes/knowledge-page-reads.ts','worker/src/control/trigger-run-admission.ts'],
  'Scheduler, bearer and signed webhook, and authenticated open event all admit distinct configured team-agent resource effects. Intake credentials and sponsor/publisher identity do not supply a signed REST credential for that autonomous resource principal. Continue the private-owner pairs and independent team-agent control/effect receipts separately.',
  both(entry('05.01','06.01','06.02','07.01'),mode('team-agent'),op(...views)))

group('workflow actor writes and publisher or child scopes', [16,17,38,40], [], 'normal workflow write; exact authority comparator remains open',
  ['worker/src/control/workflow-message-send.ts','worker/src/run/workflow-builtin-tools.ts','worker/src/control/workflow-trigger-run.ts',
    'worker/src/run/execute/nested-event-publishers.ts','api/src/routes/trigger-intake.ts'],
  '14.06 and 20.07 refer to the same durable workflow writer. Record it once with separate recipient reads and start observations. Human-starter, scoped agent and service writers remain distinct. Authorized publisher intake can compare its own admission only; a child effect requires its own effective principal.',
  row => ['14.06','20.07'].includes(row.entry) || row.entry === '07.02'
    && ['read-installation','read-step-input','commit-step-effect','commit-workflow-output'].includes(row.operation))

group('channel policy decisions and gated follow-ups', [12,18,19,20,21], [], 'matched saved-human source available; provider controls separate',
  ['worker/src/run/orchestrate-context.ts','worker/src/run/orchestrate-policy.ts','worker/src/run/orchestrate-publications.ts',
    'worker/src/run/execute/run-model-snapshot.ts','worker/test-harness/channel-policy-route-evidence.test.ts'],
  'Execute exact signed configured source as the saved current authorizer. A signed decision-viewer source projection may compare only matching current audience and fields. Provider lane selection comes after follow-up admission; provider payload, agent reaction and quiet abstention need separate decision/effect observers. Human reaction REST does not establish the configured agent reaction.',
  both(entry('02.01','02.02','02.03','02.04'),op('read-policy-input','read-configured-source-as-live-authorizer',
    'forward-policy-context','publish-reaction','observe-zero-visible-effects')))

group('shared Personal Assistant room', [44], [], 'registered dual-human and refusal controls',
  ['worker/src/run/tool-policy.ts','worker/src/run/execute/disclosure-viewer.ts','worker/src/run/execute/shared-presence-authority.ts',
    'worker/src/run/execute/completion.ts'],
  'Read requester-side entitlement independently as the requester, check placement owner and all contributors, and observe the normal scoped reply. The shared presence withholds kb_page_read even if the owner can read via REST. A single human API receipt cannot compare both principals or substitute for the withheld tool.',
  both(entry('01.08'),op('read-source-page-as-requester-independent-of-pa-owner','withhold-private-page-tool-in-shared-presence',
    'admit-original-requester-against-live-owner-placement','recheck-owner-and-all-requester-contributors-before-reply')))

group('structured addressing and ordinary text', [], [0,1,7,8], 'historical unsupported input modes',
  ['api/src/mcp/tools/channels-inbox.ts','api/src/routes/thread-message-create.ts','packages/runtime/src/orchestrator.ts',
    'api/src/services/agent-invite-reply.ts'],
  'HTTP structured references or stored invitation selections supply explicit agent identity. The paired MCP send input has ordinary text without structured agentMentions. Scoped policy may respond to raw text, but no deterministic name shortcut or text-only invitation replay supplies authority.',
  both(entry('01.05','01.06','01.07','01.10'),op('submit-entitled-structured-mention',
    'send-unstructured-text-to-permitted-engagement','replay-authorized-structured-invitation',
    'withhold-invitation-replay-without-stored-structured-selection')))

group('restart and checkpoint lineage', [22,32], [], 'matched human resource cases selected; exact lifecycle controls separate',
  ['api/src/routes/runs.ts','packages/team-admin/src/run-resume-core.ts','packages/db/src/independent-run-admission.ts',
    'worker/test-harness/chat-continuation-bulk.test.ts'],
  'Use the next tranche for signed Restart and automatic checkpoint resource comparisons after ordinary admitted predecessor calibration. Record original and current invokers separately and match the effective resource person. The HTTP Continue checkpoint claim, automatic continuation and managed Computer input are different operations.',
  both(entry('16.01','16.02'),op(...views,'authorize-restarting-person-separately-from-historical-invoker',
    'preserve-origin-occurrence-on-checkpoint-resume','claim-authorized-stopped-run-checkpoint-once')))

group('reminder sponsor and autonomous effect', [25,26], [], 'ready component fixtures; same-agent resource API unavailable',
  ['worker/src/control/agent-reminder-fire.ts','api/test/conversation-reminder-protected.eval.ts','api/test/ticket-reminder-protected.eval.ts',
    'docs/testing/agent-reminder-admission.md'],
  'Use the due conversation and Ticket Work fixtures for original sponsor and lineage, exact resource reach, and zero-start controls. The direct signed reader is human, while the queued work acts as a team agent. Existing protected observations do not close same-principal parity.',
  both(entry('05.11','05.12'),op('read-current-conversation-scope-as-agent','read-current-ticket-scope',
    'claim-due-conversation-reminder','claim-due-ticket-reminder-under-current-work-policy')))

group('DeepWater source and wake', [30], [], 'matched original requester source check available',
  ['api/src/routes/integrations/research-runs.ts','worker/src/control/deepwater-wake.ts',
    'api/test/fixtures/deepwater-wake-permission-pair.ts','api/test/fixtures/deepwater-wake-execution-pair.ts'],
  'Freshly compare exact original signed requester and retained source-room grant on research GET and worker wake admission. The execution extension can independently observe actual worker start and output. The originating agent reply still has no matched original-requester REST write.',
  both(entry('17.24'),op('reauthorize-research-parent-before-protected-effect')))

group('CRM watch feed, notice and admitted agent', [15], [], 'recipient comparator available; independent scoped agent read open',
  ['worker/src/control/crm-record-watch-delivery.ts','worker/src/run/execute/crm-watch-run-admission.ts','api/src/routes/thread-replies.ts'],
  'Read the exact committed me-target notice through normal signed thread retrieval as its recipient with a separate zero-start witness. The configured human feed check and the admitted agent DeepCRM record read have distinct scope and authority. No matched same-principal record read established for the latter.',
  both(entry('19.05'),op('read-current-record-feed-after-live-authority','read-committed-me-notice',
    'read-selected-team-deepcrm-record-as-admitted-agent')))

group('guest SMS and booking', [14,29], [], 'guest and account owner cannot substitute',
  ['worker/src/control/personal-sms-guest-turn.ts','packages/team-admin/src/personal-guest-booking.ts'],
  'Bound guest responder reads limited history and windows and records a request under verified guest proof. Owner review may admit its own action. No guest-only signed REST history/calendar or equivalent direct guest booking-write comparator established. Collect verified channel, guest source and zero premature calendar write separately.',
  both(entry('12.08','12.11'),op('read-guest-only-sms-history','read-bounded-owner-availability','enqueue-owner-booking-request',
    'start-owner-review-from-current-guest-receipt','withhold-duplicate-owner-review-and-unapproved-calendar-write')))

group('Clients service and response recovery', [27,28,39], [], 'native effect and signed authority surfaces differ',
  ['worker/src/control/clients-service-start.ts','worker/src/control/clients-question-recovery.ts',
    'worker/src/run/execute/nested-sponsored-authority.ts'],
  'Standing grantor or approving manager contributes current provenance to the admitted service, continuation or nested child. A separate output/SMTP witness can measure exact answer delivery and recovery; it cannot establish signed same-worker capability to submit that result. No human equivalent result writer identified.',
  entry('12.09','12.10'))

group('Computer launch, managed action and native tools', [23,31,42,43], [2,3,4,5,9], 'registered managed boundaries; unsupported public substitutes',
  ['api/src/routes/mcp-agent-t3-launch-grants.ts','api/src/routes/executor-session-views.ts',
    'api/src/services/executor-session-starts.ts','api/src/services/executor-run-launch.ts',
    'packages/executor-manage/src/executor-session-actions.ts','packages/executor-manage/src/executor-session-authority-check.ts',
    'worker/src/run/coding-session-tools.ts','worker/src/run/coding-session-wait.ts'],
  'Separate private owner options and intent, approved scoped paired launch, signed daemon offer/authority, and actual provider traffic. Public/paired grants cannot administer a personal sponsor. The two frozen standalone resume records describe the same absent verb. Managed input is live; HTTP views never substitute daemon or provider effect. Bound steer has no observed positive provider effect and worker polling has no same-actor HTTP wait.',
  both(entry('04.04','17.03','17.04','17.05','17.07'),op('admit-owned-computer-start',
    'start-provider-session-under-current-executor-grant','offer-managed-action-under-live-original-session-authority',
    'recheck-exact-managed-action-at-signed-effect','reject-standalone-resume-without-action-or-run',
    'apply-scoped-steer','read-turn-status','read-turn-result')))

group('Site, browser voice and carrier transitions', [2,24,33,34,35], [], 'buyer/voice occurrence and worker effects need separate protocol witnesses',
  ['api/src/routes/site-agent-conversation.ts','api/src/routes/voice.ts','api/src/routes/voice-stream.ts',
    'api/src/services/voice/voice-transcript-batches.ts','api/src/services/voice/telephony/phone-paid-admission.ts',
    'worker/src/run/execute/conversation-voice-authority.ts'],
  'Member Site and same-owner voice-to-chat can use signed resource reads only if the admitted effect preserves that actor and scope. A sponsored public caller and signed carrier are distinct. Provider credential mint, media, transcript compaction and nested handoff require their own observations; no generic same-principal compaction or paid-carrier REST equivalent established.',
  both(entry('18.01','18.02','18.03','18.05','18.07'),op('read-source-page','read-customer-conversation',
    'compact-entitled-transcript-for-record','verify-bound-media-occurrence-before-opening-provider',
    'read-entitled-assistant-replies-during-call','consume-chat-parent-and-voice-root-before-child-effect')))

group('exact-space reads, recipients and tool egress', [36,37], [], 'match signed source or recipient reads; separately gate sinks',
  ['api/src/routes/knowledge-page-reads.ts','api/src/routes/thread-replies.ts',
    'worker/src/run/execute/exact-space-publication.ts','worker/src/run/execute/tool-authorization.ts'],
  'Match ordinary exact-version source retrieval under the same human and compare exact recipient access under its own current room and space grants. Publication requires live locked placement and source, and egress needs real scoped sink observation. Neither direct predicate nor signed Knowledge GET establishes browser/provider/external mutation parity.',
  row => row.entry === '09.06' || row.entry === '09.05' && [
    'retain-page-version-and-placement','lock-version-and-parent-page-before-derived-publication',
    'verify-mixed-source-spaces-and-current-source-role-at-commit',
    'retain-direct-source-requirement-for-mixed-space-and-conversation-lineage'].includes(row.operation))

group('live call invitation and persisted alert', [41], [], 'registered output control; different realtime and stored effects',
  ['api/src/realtime/delivery-entitlements.ts','api/src/routes/alerts.ts','docs/testing/calls.md'],
  'Calibrate actual signed current inviter/invitee realtime receipts and ordinary authenticated alert retrieval for each corresponding effect. An open connection or stored missed alert cannot establish current access to a live event. Keep environment-specific current-audience observations separate.',
  entry('20.03'))

for (const kind of Object.keys(classified)) {
  if (classified[kind].size !== inventory[kind].length) throw new Error('Missing ' + kind + ' disposition')
}
process.stdout.write(JSON.stringify({ sourceRevision, inventorySha256: digest, axes,
  classificationRows: { unclassified: 45, unsupported: 11 }, groups,
  note: 'Adjacent full keys identify source scope and can appear in more than one group. Historical disposition identities are disjoint and exact. This is a source review, with no change to case status or runtime evidence.' }) + '\n')
