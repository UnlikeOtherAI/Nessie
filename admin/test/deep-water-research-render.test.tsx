import assert from 'node:assert/strict'
import test from 'node:test'

import { createElement } from 'react'
import i18n from '../src/i18n/i18n.js'
import { render, texts } from './deep-water-render-fixture.js'

import { BriefAnalysisSummary } from '../src/components/features/deep-water/BriefAnalysisSummary.js'
import { BriefConversation } from '../src/components/features/deep-water/BriefConversation.js'
import { BriefIdentityNotice } from '../src/components/features/deep-water/BriefIdentityNotice.js'
import { BriefOpenQuestions } from '../src/components/features/deep-water/BriefOpenQuestions.js'
import { BriefSettingsEditor } from '../src/components/features/deep-water/BriefSettingsEditor.js'
import { BriefStartBar } from '../src/components/features/deep-water/BriefStartBar.js'
import { ResearchArtifactActions } from '../src/components/features/deep-water/ResearchArtifactActions.js'
import {
  ResearchReadinessScreen,
  ResearchReadinessUnread,
} from '../src/components/features/deep-water/ResearchReadinessScreen.js'
import { ResearchRunOutcome } from '../src/components/features/deep-water/ResearchRunOutcome.js'
import { AGENT, COLLEAGUE, REQUESTER, completedRun, researchBrief, researchRun } from './deep-water-research-fixtures.js'


/**
 * What the research surfaces draw for a given view: the real components,
 * rendered to markup over a stubbed transport. The flows — typing, Start, the
 * clipboard fallback — are walked in the browser suite
 * (`e2e/research-brief/run.mjs`); this pins what each state shows.
 */

test('a finished research offers its report, sources, Copy markdown and nothing public by default', () => {
  const doc = render(createElement(ResearchArtifactActions, { run: completedRun() }))
  assert.deepEqual(texts(doc, '[data-testid="research-artifact-actions"] button, [data-testid="research-artifact-actions"] a'), [
    'Download report (.md)',
    'Download sources (.csv)',
    'Copy markdown',
  ])
})

test('a public report adds the link to research.deepwater.live, opening in a new tab', () => {
  const publicUrl = 'https://research.deepwater.live/heat-pumps-in-victorian-terraces-1a2b3c4d'
  const doc = render(createElement(ResearchArtifactActions, { run: completedRun({ publicUrl }) }))
  const link = doc.querySelector('a')
  assert.equal(link?.textContent?.trim(), 'Open on research.deepwater.live')
  assert.equal(link?.getAttribute('href'), publicUrl)
  assert.equal(link?.getAttribute('target'), '_blank')
  assert.equal(link?.getAttribute('rel'), 'noopener noreferrer')
})

test('a summary downloads as a summary, and a research with no stored artifacts offers none', () => {
  const summary = render(createElement(ResearchArtifactActions, { run: completedRun({ reportKind: 'summary' }) }))
  assert.ok(texts(summary, 'button').includes('Download summary (.md)'))
  const none = render(createElement(ResearchArtifactActions, { run: researchRun({ status: 'running' }) }))
  assert.equal(none.querySelector('[data-testid="research-artifact-actions"]'), null)
})

test('the outcome of a summary says so, and links the summary in Documents', () => {
  const doc = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER,
    onStartAgain: null,
    run: completedRun({ reportKind: 'summary', truncated: true }),
    shownIn: 'its_conversation',
  }))
  const lines = texts(doc, '[data-testid="research-run-outcome"] p')
  assert.ok(lines.includes('Finished with 42 sources.'))
  assert.ok(lines.includes('Research summary (the full report could not be written).'))
  assert.ok(lines.some((line) => /research summary was too long to keep in full/.test(line)))
  assert.ok(texts(doc, 'a').includes('Open the research summary in Documents'))
})

test('a blocked delivery names its remedy, and only the requester gets Retry import', () => {
  const blocked = (canRetryDelivery: boolean) => completedRun({
    delivery: { blockedReason: 'knowledge_destination_unavailable', state: 'blocked' },
    report: null,
    status: 'running',
    viewer: { canCancel: false, canEdit: false, canRetryDelivery, canStart: false },
  })
  const own = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER, onStartAgain: null, run: blocked(true), shownIn: 'its_conversation',
  }))
  assert.match(own.body.textContent ?? '', /Retry import puts it back/)
  assert.ok(texts(own, 'button').includes('Retry import'))
  const receipt = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER, onStartAgain: null, projectedReceipt: true, run: blocked(true), shownIn: 'its_conversation',
  }))
  assert.equal(texts(receipt, 'button').includes('Retry import'), false)
  // Someone else in the room reads what happened, never a remedy that is not theirs.
  const theirs = render(createElement(ResearchRunOutcome, {
    meUserId: COLLEAGUE, onStartAgain: null, run: blocked(false), shownIn: 'its_conversation',
  }))
  assert.equal(texts(theirs, 'button').includes('Retry import'), false)
  assert.ok(texts(theirs, 'p').includes(
    'The result couldn’t be saved to Documents yet. The person who asked for it can retry.',
  ))
  assert.doesNotMatch(theirs.body.textContent ?? '', /Retry import puts it back/)
})

test('withdrawn research authority offers a blank brief instead of retrying with a newer sign-in', () => {
  const identity = (canRetryDelivery: boolean) => researchRun({
    delivery: { blockedReason: 'requester_identity_changed', state: 'blocked' },
    status: 'running',
    viewer: { canCancel: false, canEdit: false, canRetryDelivery, canStart: false },
  })
  const own = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER, onStartAgain: () => {}, run: identity(true), shownIn: 'its_conversation',
  }))
  assert.ok(texts(own, 'p').includes(
    'Start a new research brief to continue. The permission for this one is no longer valid.',
  ))
  assert.ok(texts(own, 'button').includes('New research'))
  assert.equal(texts(own, 'button').includes('Retry'), false)
  const failed = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER, onStartAgain: () => {}, run: { ...identity(true), status: 'failed' }, shownIn: 'its_conversation',
  }))
  assert.deepEqual(texts(failed, 'button'), ['New research'])
  const theirs = render(createElement(ResearchRunOutcome, {
    meUserId: COLLEAGUE, onStartAgain: null, run: identity(false), shownIn: 'its_conversation',
  }))
  assert.deepEqual(texts(theirs, '[data-testid="research-run-outcome"] p'),
    ['The permission for this research is no longer valid. The requester needs to start a new brief.'])
  assert.equal(theirs.querySelectorAll('button').length, 0)
})

test('an original source that ended offers new research for a person or agent brief', () => {
  const blocked = { delivery: { blockedReason: 'requester_identity_changed' as const, state: 'blocked' as const } }
  const viewer = { canCancel: true, canEdit: false, canRetryDelivery: true, canStart: false }
  const agentOrigin = { ...researchRun().origin, agentId: AGENT, kind: 'agent' as const }
  const notice = (brief: ReturnType<typeof researchBrief>, meUserId = REQUESTER) =>
    render(createElement(BriefIdentityNotice, { brief, meUserId, onStartAgain: () => {} }))
      .querySelector('[data-testid="research-brief-sign-in"]')

  const own = notice(researchBrief({ ...blocked, viewer }))
  assert.match(own?.textContent ?? '', /Start a new research brief/)
  const agents = notice(researchBrief({ ...blocked, origin: agentOrigin, viewer }))
  assert.match(agents?.textContent ?? '', /Start a new research brief/)
  assert.deepEqual(texts(agents!.ownerDocument, 'button'), ['New research'])
  // Not the requester: not theirs to fix.
  assert.equal(notice(researchBrief({ ...blocked, origin: agentOrigin, viewer }), COLLEAGUE), null)
  // An agent's own action refused for its sign-in is the agent's to redo, not the person's.
  const agentActionRefused = researchBrief({
    origin: agentOrigin,
    pendingAction: {
      actionId: '80000000-0000-4000-8000-000000000001',
      error: { code: 'identity_required', message: 'Sign in again to continue this brief.' },
      kind: 'reply',
      since: '2026-09-23T09:05:00.000Z',
    },
  })
  assert.equal(notice(agentActionRefused), null)
})

test('a failed research of your own offers Start again with its question', () => {
  const failed = researchRun({
    failure: { code: 'scope_rejected', message: 'DeepWater could not start this research.' },
    status: 'failed',
  })
  const doc = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER,
    onStartAgain: () => undefined,
    run: failed,
    shownIn: 'elsewhere',
  }))
  assert.ok(texts(doc, 'p').includes(i18n.t('outcome.failed', { ns: 'deepWater' })))
  assert.ok(texts(doc, 'button').includes('Start again'))
})

test('a running research says where its result comes back, by where it is shown', () => {
  const running = researchRun({ status: 'running' })
  const line = (shownIn: 'its_conversation' | 'elsewhere') =>
    texts(render(createElement(ResearchRunOutcome, { meUserId: REQUESTER, onStartAgain: null, run: running, shownIn })),
      '[data-testid="research-run-outcome"] p')
  assert.deepEqual(line('its_conversation'),
    ['DeepWater is researching. The result will come back to this conversation.'])
  // Knowledge › Research, the Threads inbox, a brief over another screen: no "this conversation" there.
  assert.deepEqual(line('elsewhere'),
    ['DeepWater is researching. The result will come back to the conversation it was asked in.'])
})

test('a running research streams where it stands: its phase, the bar, the sources and the time so far', () => {
  const progress = {
    at: '2026-09-23T09:30:00.000Z',
    note: 'Finished chapter 3 of 8',
    percent: 38,
    phase: 'writing_report' as const,
    sourcesFound: 31,
  }
  const outcome = (run: ReturnType<typeof researchRun>, actionsOnly = false) =>
    render(createElement(ResearchRunOutcome, { actionsOnly, meUserId: REQUESTER, onStartAgain: null, run,
      shownIn: 'its_conversation' }))
  const running = researchRun({ progress, startedAt: new Date(Date.now() - 65_000).toISOString(), status: 'running' })
  const doc = outcome(running)
  const shown = doc.querySelector('[data-testid="research-progress"]')
  assert.equal(shown?.getAttribute('data-phase'), 'writing_report')
  const lines = texts(doc, '[data-testid="research-progress"] p')
  assert.deepEqual(lines.slice(0, 2), ['Step 5 of 5: Writing the report', 'Finished chapter 3 of 8'])
  assert.match(lines[2] ?? '', /^31 sources found · Running for 1:0[56]$/)
  const bar = doc.querySelector('[role="progressbar"]')
  assert.equal(bar?.getAttribute('aria-valuenow'), '38')
  assert.equal(bar?.getAttribute('aria-label'), '38% of this step done')

  // A step DeepWater cannot count has no bar; a launch still landing shows the same block.
  const uncounted = outcome(researchRun({ progress: { ...progress, percent: null, phase: 'verifying' }, status: 'starting' }))
  assert.equal(uncounted.querySelector('[role="progressbar"]'), null)
  assert.equal(texts(uncounted, '[data-testid="research-progress"] p')[0], 'Step 4 of 5: Checking')

  // Before DeepWater has said anything: only the time so far, and nothing at all without a start time.
  assert.match(texts(outcome(researchRun({ startedAt: running.startedAt, status: 'running' })),
    '[data-testid="research-progress"] p').join(), /^Running for 1:0[56]$/)
  assert.equal(outcome(researchRun({ status: 'running' })).querySelector('[data-testid="research-progress"]'), null)

  // A blocked delivery says what it waits for instead, and a notice's actions never repeat it.
  const blocked = researchRun({ delivery: { blockedReason: 'ledger_unavailable', state: 'blocked' }, progress,
    status: 'running' })
  assert.equal(outcome(blocked).querySelector('[data-testid="research-progress"]'), null)
  assert.equal(outcome(running, true).querySelector('[data-testid="research-progress"]'), null)
})

const startBar = (brief = researchBrief(), overrides: Record<string, unknown> = {}) =>
  render(createElement(BriefStartBar, {
    blockedReason: null,
    brief,
    canOfferStart: true,
    cancelling: false,
    error: null,
    onCancel: () => undefined,
    onPublishChange: () => undefined,
    onOutputTierChange: () => undefined,
    onStart: () => undefined,
    outputTier: 'full',
    publish: false,
    starting: false,
    ...overrides,
  }))

test('the requester\'s drafting brief offers the publish switch, off, and Start', () => {
  const doc = startBar()
  assert.deepEqual(texts(doc, 'select option'), ['Full report', 'Summary only'])
  assert.equal(doc.querySelector('option[selected]')?.getAttribute('value'), 'full')
  const toggle = doc.querySelector('[role="switch"]')
  assert.equal(toggle?.getAttribute('aria-label'), 'Publish on research.deepwater.live')
  assert.equal(toggle?.getAttribute('aria-checked'), 'false')
  assert.match(doc.body.textContent ?? '', /Anyone with the link can read the finished report\./)
  assert.ok(texts(doc, 'button').includes('Start full report'))
  assert.ok(texts(doc, 'button').includes('Discard brief'))
  assert.doesNotMatch(doc.body.textContent ?? '', /Will be published on/)
  const summary = startBar(researchBrief(), { outputTier: 'summary', publish: true })
  assert.ok(texts(summary, 'button').includes('Start summary'))
  assert.match(summary.body.textContent ?? '', /Will be published on research\.deepwater\.live\./)
})

test('a brief being discarded says so, and offers neither Discard again nor Start', () => {
  const doc = startBar(researchBrief(), { cancelling: true })
  assert.equal(doc.querySelector('[data-testid="research-brief-cancelling"]')?.textContent, 'Discarding this brief…')
  assert.deepEqual(texts(doc, 'button'), [])
  assert.equal(doc.querySelector('[role="switch"]'), null, 'nothing is left to publish')
  const running = startBar(researchBrief({ status: 'running' }), { canOfferStart: false, cancelling: true })
  assert.equal(running.querySelector('[data-testid="research-brief-cancelling"]')?.textContent,
    'Stopping this research…')
  assert.equal(texts(running, 'button').includes('Cancel research'), false)
})

test('Start that cannot be pressed yet says why', () => {
  const doc = startBar(researchBrief(), { blockedReason: 'Add at least one pillar.' })
  const start = [...doc.querySelectorAll('button')].find((button) => button.textContent === 'Start full report')
  assert.ok(start?.hasAttribute('disabled'))
  assert.ok(texts(doc, 'p').includes('Add at least one pillar.'))
  assert.equal(doc.getElementById(start?.getAttribute('aria-describedby') ?? '')?.textContent,
    'Add at least one pillar.')
})

test('an agent\'s brief has no publish switch and says it stays private', () => {
  const agentBrief = researchBrief({
    origin: { ...researchBrief().origin, agentId: '30000000-0000-4000-8000-000000000001', kind: 'agent' },
  })
  const doc = startBar(agentBrief, { canOfferStart: false })
  assert.equal(doc.querySelector('[role="switch"]'), null)
  assert.equal(texts(doc, 'button').includes('Start full report'), false)
  assert.match(doc.body.textContent ?? '', /An agent started this research, so it stays private/)
})

test('the settings render with their labels, and a person\'s choice is distinguished from a planner suggestion', () => {
  const brief = researchBrief()
  const doc = render(createElement(BriefSettingsEditor, {
    editable: true,
    editedKeys: new Set(['recency' as const]),
    locked: new Set(['outputLanguage' as const, 'recency' as const]),
    onChange: () => undefined, onReportDetailChange: () => undefined,
    settings: { ...brief.settings!, recency: 'year' },
  }))
  const rows = [...doc.querySelectorAll('[data-setting]')].map((row) => row.getAttribute('data-setting'))
  assert.deepEqual(rows, ['depth', 'chapterDepth', 'outputLanguage', 'languages', 'searchQuality', 'recency', 'writingStyle'])
  const label = (key: string) => doc.querySelector(`[data-setting="${key}"]`)?.textContent ?? ''
  assert.match(label('outputLanguage'), /Report language.*Your choice/)
  assert.match(label('recency'), /Your choice.*Not sent yet/)
  assert.match(label('depth'), /Suggested by DeepWater/)
  assert.match(doc.body.textContent ?? '', /The planner may change your choices and will explain why\./)
  assert.ok(texts(doc, 'button').includes('Let DeepWater choose'))
  assert.ok(doc.querySelector('button[aria-label="Let DeepWater choose: Report language"]'))
  const advanced = doc.querySelector('[data-testid="research-brief-advanced"]')
  assert.equal(advanced?.tagName, 'DETAILS')
  assert.equal(advanced?.hasAttribute('open'), false)
  assert.deepEqual([...advanced!.querySelectorAll('[data-setting]')].map((row) => row.getAttribute('data-setting')),
    ['languages', 'searchQuality', 'recency', 'writingStyle'])
  assert.equal(doc.querySelector('[data-setting="depth"]')?.closest('details'), null)
  assert.equal(doc.querySelector('[data-setting="chapterDepth"]')?.closest('details'), null)
  assert.equal(doc.querySelector('[data-setting="outputLanguage"]')?.closest('details'), null)
})

test('read-only settings show values, not controls', () => {
  const doc = render(createElement(BriefSettingsEditor, {
    editable: false,
    editedKeys: new Set(),
    locked: new Set(),
    onChange: () => undefined, onReportDetailChange: () => undefined,
    settings: { ...researchBrief().settings!, languages: ['cs', 'de'] },
  }))
  assert.equal(doc.querySelectorAll('select').length, 0)
  assert.match(doc.querySelector('[data-setting="languages"]')?.textContent ?? '', /Czech, German/)
})

test('suggested answers are one-tap replies, disabled while they cannot be sent', () => {
  const questions = researchBrief().openQuestions
  const live = render(createElement(BriefOpenQuestions, { canAnswer: true, onAnswer: () => undefined, questions }))
  assert.deepEqual(texts(live, 'button'), ['The UK', 'Europe'])
  assert.ok(texts(live, 'p').includes('Grants and building rules differ.'))
  const waiting = render(createElement(BriefOpenQuestions, { canAnswer: false, onAnswer: () => undefined, questions }))
  assert.ok([...waiting.querySelectorAll('button')].every((button) => button.hasAttribute('disabled')))
})

test('the planner\'s assessment offers its suggested depth with one tap, only when it differs', () => {
  const { analysis } = researchBrief()
  const differs = render(createElement(BriefAnalysisSummary, {
    analysis,
    currentDepth: 'standard',
    onUseSuggestedDepth: () => undefined,
  }))
  assert.match(differs.querySelector('[data-testid="research-suggested-depth"]')?.textContent ?? '', /Suggested depth: Deep/)
  assert.ok(texts(differs, 'button').includes('Use Deep'))
  const same = render(createElement(BriefAnalysisSummary, { analysis, currentDepth: 'deep', onUseSuggestedDepth: () => undefined }))
  assert.equal(texts(same, 'button').length, 0)
})

test('not ready: a manager is sent to turn DeepWater on; a member is told who can', () => {
  const owner = render(createElement(ResearchReadinessScreen, { onClose: () => undefined, state: 'team_off', viewerIsOrganizationAdmin: true }))
  const turnOn = owner.querySelector('a')
  assert.equal(turnOn?.textContent, 'Turn on DeepWater')
  assert.equal(turnOn?.getAttribute('href'), '/admin/apps/deep-water')
  const member = render(createElement(ResearchReadinessScreen, { onClose: () => undefined, state: 'team_off', viewerIsOrganizationAdmin: false }))
  assert.equal(member.querySelector('a'), null)
  assert.match(member.body.textContent ?? '', /Ask a team owner or admin to turn it on/)
  const unlinked = render(createElement(ResearchReadinessScreen, {
    onClose: () => undefined,
    state: 'account_not_linked',
    viewerIsOrganizationAdmin: false,
  }))
  assert.ok(texts(unlinked, 'button').includes('Sign in again'))
})

const failedConversation = (sendAgain: string | null) =>
  render(createElement(BriefConversation, {
    brief: researchBrief({
      plannerTurn: { actionId: null, message: 'DeepWater’s research planner couldn’t answer.', retryable: true, status: 'failed' },
    }),
    canCompose: true,
    canSend: true,
    error: null,
    meUserId: REQUESTER,
    message: '',
    onMessageChange: () => undefined,
    onSend: () => undefined,
    sendAgain,
    sending: false,
  }))

test('a reply the planner could not answer offers Send again only when its words are known', () => {
  const known = failedConversation('Only houses built before 1919, please.')
  assert.ok(texts(known, '[role="alert"]').some((line) => line.includes('couldn’t answer')))
  assert.ok(texts(known, 'button').includes('Send again'))
  // Sent from elsewhere and not recorded here: nothing is guessed.
  const unknown = failedConversation(null)
  assert.equal(texts(unknown, 'button').includes('Send again'), false)
  assert.match(unknown.body.textContent ?? '', /Write your reply again below to send it\./)
})

const CANCEL_UNREACHED = 'DeepWater couldn’t be reached, so this research wasn’t cancelled. Try again in a few minutes.'
const cancelRefused = {
  cancelFailure: { code: 'unavailable' as const, message: CANCEL_UNREACHED },
  pendingAction: {
    actionId: '80000000-0000-4000-8000-000000000002',
    error: { code: 'unavailable' as const, message: 'DeepWater couldn’t be reached. Try again in a moment.' },
    kind: 'cancel' as const,
    since: '2026-09-23T09:05:00.000Z',
  },
}

test('a cancel that did not go through is said to whoever can cancel, once, beside Cancel', () => {
  const running = (canCancel: boolean) => researchRun({
    cancelFailure: cancelRefused.cancelFailure,
    status: 'running',
    viewer: { canCancel, canEdit: false, canRetryDelivery: false, canStart: false },
  })
  const own = render(createElement(ResearchRunOutcome, {
    meUserId: REQUESTER, onStartAgain: null, run: running(true), shownIn: 'its_conversation',
  }))
  assert.equal(own.querySelector('[data-testid="research-cancel-failure"]')?.textContent,
    i18n.t('errors.cancelFailure.unavailable', { ns: 'deepWater' }))
  // Someone who cannot cancel it has nothing to try again.
  const theirs = render(createElement(ResearchRunOutcome, {
    meUserId: COLLEAGUE, onStartAgain: null, run: running(false), shownIn: 'its_conversation',
  }))
  assert.equal(theirs.querySelector('[data-testid="research-cancel-failure"]'), null)

  // A brief still being agreed says it at its foot, where Discard is offered again — and not a second time
  // in the conversation, which keeps the words of every other refused action.
  const brief = researchBrief(cancelRefused)
  const bar = startBar(brief)
  assert.equal(bar.querySelector('[data-testid="research-cancel-failure"]')?.textContent,
    i18n.t('errors.cancelFailure.unavailable', { ns: 'deepWater' }))
  assert.ok(texts(bar, 'button').includes('Discard brief'))
  const conversation = render(createElement(BriefConversation, {
    brief, canCompose: true, canSend: true, error: null, meUserId: REQUESTER, message: '',
    onMessageChange: () => undefined, onSend: () => undefined, sendAgain: null, sending: false,
  }))
  assert.equal(conversation.body.textContent?.includes('Try again in a moment'), false)
})

test('a readiness verdict that could not be read says so, with Try again, never "off"', () => {
  const doc = render(createElement(ResearchReadinessUnread, { onRetry: () => undefined }))
  const block = doc.querySelector('[data-testid="research-readiness-unread"]')
  assert.match(block?.textContent ?? '', /couldn’t be loaded/)
  assert.doesNotMatch(block?.textContent ?? '', /\boff\b|Turn on/)
  assert.deepEqual(texts(doc, 'button'), ['Try again'])
})


test('report options cannot change while Start is being accepted', () => {
  const doc = startBar(researchBrief(), { outputTier: 'summary', starting: true })
  assert.equal(doc.querySelector('select')?.hasAttribute('disabled'), true)
  assert.equal(doc.querySelector('option[selected]')?.getAttribute('value'), 'summary')
  assert.equal(doc.querySelector('[role="switch"]')?.hasAttribute('disabled'), true)
  const start = [...doc.querySelectorAll('button')].find((button) => button.textContent === 'Starting…')
  assert.equal(start?.hasAttribute('disabled'), true)
})

test('source languages and the report language remain separate selections', () => {
  const doc = render(createElement(BriefSettingsEditor, {
    editable: true, editedKeys: new Set(), locked: new Set(),
    onChange: () => undefined, onReportDetailChange: () => undefined,
    settings: { ...researchBrief().settings!, languages: ['cs', 'de'], outputLanguage: 'fr' },
  }))
  const sources = doc.querySelector('[data-setting="languages"]')!
  assert.ok(sources.querySelector('button[aria-label="Remove Czech"]'))
  assert.ok(sources.querySelector('button[aria-label="Remove German"]'))
  assert.equal(sources.querySelector('option[value="cs"]'), null)
  assert.equal(sources.querySelector('option[value="de"]'), null)
  assert.equal(doc.querySelector('[data-setting="outputLanguage"] option[selected]')?.getAttribute('value'), 'fr')
})

test('a composing restriction also disables suggested replies despite a stale canSend flag', () => {
  const doc = render(createElement(BriefConversation, {
    brief: researchBrief(), canCompose: false, canSend: true, error: null, meUserId: REQUESTER,
    message: '', onMessageChange: () => undefined, onSend: () => undefined, sendAgain: null, sending: false,
  }))
  assert.equal(doc.querySelector('textarea'), null)
  assert.ok([...doc.querySelectorAll('[data-testid="research-brief-questions"] button')]
    .every((button) => button.hasAttribute('disabled')))
})

test('the planner reply box has a visible label and keeps typing available while waiting', () => {
  const doc = render(createElement(BriefConversation, {
    brief: researchBrief({ plannerTurn: { status: 'replying', actionId: null, since: '2026-09-23T09:00:00.000Z' } }),
    canCompose: true, canSend: false, error: null, meUserId: REQUESTER,
    message: 'Please focus on Czech sources.', onMessageChange: () => undefined,
    onSend: () => undefined, sendAgain: null, sending: false,
  }))
  const textarea = doc.querySelector('textarea')!
  assert.equal(textarea.hasAttribute('disabled'), false)
  assert.equal(doc.querySelector('label')?.getAttribute('for'), textarea.id)
  assert.match(doc.querySelector('label')?.textContent ?? '', /Reply to/)
  assert.equal(doc.querySelector('[data-testid="research-brief-replying"]')?.getAttribute('role'), 'status')
  assert.equal([...doc.querySelectorAll('button')].find((button) => button.textContent === 'Send')
    ?.hasAttribute('disabled'), true)
})

test('unsafe public artifact links never become navigation actions', () => {
  for (const publicUrl of ['javascript:alert(1)', 'https://user:password@example.org', '//example.org/report']) {
    const run = { ...completedRun(), publicUrl }
    const doc = render(createElement(ResearchArtifactActions, { run }))
    assert.equal(doc.querySelector('a'), null)
    assert.ok(texts(doc, 'button').includes('Download report (.md)'))
  }
})
