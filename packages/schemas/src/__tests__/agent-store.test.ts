import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_STORE_AUDIENCES,
  AGENT_STORE_DETECTOR_CLASS,
  AGENT_STORE_DETECTORS,
  AGENT_STORE_FINDING_CLASSES,
  agentStoreAudienceReaches,
  agentStoreDetectorRequirement,
  agentStoreFindingRequirement,
  evaluateAgentStoreGate,
  isJudgedAgentStoreDetector,
  type AgentStoreDetector,
  type AgentStoreFindingDecision,
} from '../agent-store-findings.js'
import {
  AGENT_STORE_ITEM_KINDS,
  AgentInstallBodySchema,
  agentStoreItemGroup,
  AgentStoreListQuerySchema,
  isEditableAgentListingVersion,
} from '../agent-store.js'
import {
  AgentStoreDraftBodySchema,
  AgentStoreItemPatchSchema,
  AgentStoreReviewDecisionBodySchema,
} from '../agent-store-publish.js'

const kept: AgentStoreFindingDecision = { byViewer: true, keptAt: '2026-10-05T10:00:00.000Z' }
const finding = (detector: AgentStoreDetector, decision: AgentStoreFindingDecision | null = null) =>
  ({ decision, detector })
const item = (findings: ReturnType<typeof finding>[], overrides: { checked?: boolean; included?: boolean } = {}) =>
  ({ checked: true, findings, included: true, ...overrides })
const gate = (
  audience: (typeof AGENT_STORE_AUDIENCES)[number],
  items: ReturnType<typeof item>[],
  overrides: { audienceAllowed?: boolean; listingComplete?: boolean; preparing?: boolean } = {},
) => evaluateAgentStoreGate({
  audience,
  audienceAllowed: true,
  items,
  listingComplete: true,
  preparing: false,
  ...overrides,
})

test('each audience reaches itself and every narrower one', () => {
  assert.equal(agentStoreAudienceReaches('global', 'team'), true)
  assert.equal(agentStoreAudienceReaches('organization', 'organization'), true)
  assert.equal(agentStoreAudienceReaches('team', 'organization'), false)
})

test('every detector has a class, and every class a requirement at every audience', () => {
  for (const detector of AGENT_STORE_DETECTORS) {
    assert.ok(AGENT_STORE_FINDING_CLASSES.includes(AGENT_STORE_DETECTOR_CLASS[detector]), detector)
    for (const audience of AGENT_STORE_AUDIENCES) {
      assert.ok(['fix', 'decide', 'note'].includes(agentStoreDetectorRequirement(detector, audience)))
    }
  }
})

test('a blocker is fixed at every audience and a note never gates', () => {
  for (const audience of AGENT_STORE_AUDIENCES) {
    assert.equal(agentStoreFindingRequirement('block', audience), 'fix')
    assert.equal(agentStoreFindingRequirement('note', audience), 'note')
  }
})

test('an exact name is the team\'s own to keep and never leaves it', () => {
  assert.equal(agentStoreDetectorRequirement('private.identifier', 'team'), 'decide')
  assert.equal(agentStoreDetectorRequirement('private.identifier', 'organization'), 'fix')
  assert.equal(agentStoreDetectorRequirement('private.identifier', 'global'), 'fix')
})

test('what a model flagged is fixed where nobody reads it and decided where somebody does', () => {
  assert.equal(agentStoreDetectorRequirement('intent.exfiltration', 'team'), 'decide')
  assert.equal(agentStoreDetectorRequirement('intent.exfiltration', 'organization'), 'fix')
  assert.equal(agentStoreDetectorRequirement('intent.exfiltration', 'global'), 'decide')
})

test('a link is a blocker everywhere', () => {
  for (const audience of AGENT_STORE_AUDIENCES) {
    assert.equal(agentStoreDetectorRequirement('link.external', audience), 'fix')
  }
})

test('structural and judged detectors are told apart', () => {
  assert.equal(isJudgedAgentStoreDetector('intent.override'), true)
  assert.equal(isJudgedAgentStoreDetector('enc.bidi'), false)
})

test('a version with nothing found is ready', () => {
  assert.deepEqual(gate('global', [item([]), item([])]), {
    blockers: [],
    ready: true,
    toDecide: 0,
    toFix: 0,
    unchecked: 0,
  })
})

test('a finding to fix blocks, and leaving its item out unblocks', () => {
  const blocked = gate('team', [item([finding('secret.material')])])
  assert.equal(blocked.ready, false)
  assert.equal(blocked.toFix, 1)
  assert.deepEqual(blocked.blockers, ['findings_to_fix'])
  assert.equal(gate('team', [item([finding('secret.material')], { included: false })]).ready, true)
})

test('a finding to decide blocks until it is kept', () => {
  const open = gate('team', [item([finding('intent.concealment')])])
  assert.equal(open.toDecide, 1)
  assert.deepEqual(open.blockers, ['findings_to_decide'])
  assert.equal(gate('team', [item([finding('intent.concealment', kept)])]).ready, true)
})

test('keeping a finding publishes nothing where it must be fixed', () => {
  const organisation = gate('organization', [item([finding('intent.concealment', kept)])])
  assert.equal(organisation.ready, false)
  assert.equal(organisation.toFix, 1)
})

test('the same findings gate differently per audience', () => {
  const items = [item([finding('private.possible'), finding('private.identifier', kept)])]
  assert.equal(gate('team', items).ready, true)
  const wide = gate('global', items)
  assert.equal(wide.toFix, 1)
  assert.equal(wide.toDecide, 1)
})

test('an unchecked item is not passed, and a version still preparing is not ready', () => {
  assert.deepEqual(gate('team', [item([], { checked: false })]).blockers, ['unchecked_items'])
  assert.deepEqual(gate('team', [item([])], { preparing: true }).blockers, ['still_preparing'])
})

test('an audience the publisher may not use and an incomplete listing each block', () => {
  assert.deepEqual(gate('global', [item([])], { audienceAllowed: false }).blockers, ['audience_not_allowed'])
  assert.deepEqual(gate('team', [item([])], { listingComplete: false }).blockers, ['listing_incomplete'])
})

test('every item kind has a group, and instructions share one', () => {
  for (const kind of AGENT_STORE_ITEM_KINDS) assert.equal(typeof agentStoreItemGroup(kind), 'string')
  assert.equal(agentStoreItemGroup('identity'), 'instructions')
  assert.equal(agentStoreItemGroup('working_rules'), 'instructions')
  assert.equal(agentStoreItemGroup('memory'), 'learned')
})

test('only a draft and a version sent back are editable', () => {
  assert.equal(isEditableAgentListingVersion('draft'), true)
  assert.equal(isEditableAgentListingVersion('changes_requested'), true)
  assert.equal(isEditableAgentListingVersion('in_review'), false)
  assert.equal(isEditableAgentListingVersion('published'), false)
})

test('the list query defaults to every audience and refuses an unknown field', () => {
  assert.equal(AgentStoreListQuerySchema.parse({}).audience, 'all')
  assert.equal(AgentStoreListQuerySchema.safeParse({ ownerEmail: 'a@b.c' }).success, false)
})

test('an install names its own model and refuses an unknown field', () => {
  const body = {
    apps: [],
    include: { checklists: true, documents: true, learned: true, schedules: false },
    model: 'gpt-5-mini',
    name: 'Refund Desk',
    provider: 'openai',
    tools: ['web_search'],
    visibility: 'team',
  }
  assert.equal(AgentInstallBodySchema.parse(body).modelSubscriptionId, null)
  assert.equal(AgentInstallBodySchema.safeParse({ ...body, ownerUserId: 'x' }).success, false)
  assert.equal(AgentInstallBodySchema.safeParse({ ...body, model: '' }).success, false)
})

test('a draft has no field for a person, an organisation or a credential', () => {
  const draft = {
    audience: 'team',
    listing: {
      category: 'support',
      changeNote: null,
      description: 'Handles refunds.',
      name: 'Refund Desk',
      role: 'Support specialist',
      summary: 'Handles refund requests end to end.',
    },
    selection: {
      checklistIds: [],
      documentIds: [],
      memoryIds: [],
      picture: false,
      pictureAffirmed: false,
      scheduleIds: [],
    },
    showPublisher: false,
  }
  assert.equal(AgentStoreDraftBodySchema.safeParse(draft).success, true)
  assert.equal(AgentStoreDraftBodySchema.safeParse({ ...draft, organizationId: 'x' }).success, false)
  assert.equal(
    AgentStoreDraftBodySchema.safeParse({ ...draft, selection: { ...draft.selection, credentialRef: 'x' } }).success,
    false,
  )
})

test('an item change is exactly one change', () => {
  assert.equal(AgentStoreItemPatchSchema.safeParse({ included: false }).success, true)
  assert.equal(AgentStoreItemPatchSchema.safeParse({ restart: true }).success, true)
  assert.equal(AgentStoreItemPatchSchema.safeParse({}).success, false)
  assert.equal(AgentStoreItemPatchSchema.safeParse({ included: true, preparedText: 'x' }).success, false)
})

test('asking for changes or rejecting needs a note; approving does not', () => {
  assert.equal(AgentStoreReviewDecisionBodySchema.safeParse({ decision: 'approve', note: null }).success, true)
  assert.equal(AgentStoreReviewDecisionBodySchema.safeParse({ decision: 'reject', note: null }).success, false)
  assert.equal(AgentStoreReviewDecisionBodySchema.safeParse({ decision: 'request_changes', note: ' ' }).success, false)
  assert.equal(
    AgentStoreReviewDecisionBodySchema.safeParse({ decision: 'request_changes', note: 'Remove the address.' }).success,
    true,
  )
})
