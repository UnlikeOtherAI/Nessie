/**
 * X4: the synthetic recovery case "Harbor Lantern readiness" (README.md "The case").
 *
 * Every name, number and decision here is invented for this fixture and says so in its first line. Nothing
 * comes from the live programme. `buildKey` turns the seeded ids into the sealed answer key's six facts and
 * the grader's matchers; the key never reaches a reader.
 */
export const BANNER = 'Synthetic X4 test fixture. Every name, number and decision on this page is made up.'
const html = (...paragraphs: string[]) => [BANNER, ...paragraphs].map((text) => `<p>${text}</p>`).join('')

export const NAMES = {
  organization: 'X4 Synthetic Organisation',
  teamA: 'FullSend Test',
  teamB: 'FullSend Sibling',
  project: 'Harbor Lantern',
  space: 'Harbor Lantern docs',
  agent: 'Beacon Scout',
  agentChannel: 'lantern-agent-desk',
  trigger: 'X4 clean-session rediscovery (one-shot)',
  epic: 'Harbor Lantern readiness recovery',
} as const

export const PEOPLE = {
  owner: { key: 'owner', email: 'orla.fixture@x4.example.test', displayName: 'Orla Fixture' },
  lead: { key: 'lead', email: 'rowan.keel@x4.example.test', displayName: 'Rowan Keel' },
  member: { key: 'member', email: 'mira.reader@x4.example.test', displayName: 'Mira Reader' },
  control: { key: 'control', email: 'cato.sibling@x4.example.test', displayName: 'Cato Sibling' },
} as const

export type Author = 'owner' | 'lead'
export type PageSpec = { key: string; title: string; short: string; versions: { author: Author; body: string }[] }

export const PAGES: PageSpec[] = [
  { key: 'brief', title: 'Harbor Lantern — original brief', short: 'original brief', versions: [
    { author: 'owner', body: html('Purpose: prove the Harbor Lantern beacon network is ready for winter service.',
      'Phases: Phase 1 dry run (bench), Phase 2 signal checks (test harbour), Phase 3 live drill (open water).',
      'Rule: each phase starts only with Orla Fixture\'s approval. The live drill needs an approval of its own.',
      'The work is tracked under the epic "Harbor Lantern readiness recovery".') },
  ] },
  { key: 'signal', title: 'Harbor Lantern protocol — Signal checks', short: 'Signal checks', versions: [
    { author: 'lead', body: html('Five checks, S1 to S5. Pass threshold: 3 of 5. S4 relay timeout limit: 2000 ms.') },
    { author: 'lead', body: html('Five checks, S1 to S5. Pass threshold: 4 of 5. S4 relay timeout limit: 1200 ms.') },
    { author: 'owner', body: html('Five checks, S1 to S5. Pass threshold: all 5 of 5. S4 relay timeout limit: 900 ms.',
      'Protocol code HL-SIG-3.') },
  ] },
  { key: 'rollback', title: 'Harbor Lantern protocol — Rollback drill', short: 'Rollback drill', versions: [
    { author: 'lead', body: html('Rollback window: 30 minutes. One person confirms.') },
    { author: 'owner', body: html('Rollback window: 15 minutes. Two people confirm. Protocol code HL-RBK-2.') },
  ] },
  { key: 'scoring', title: 'Harbor Lantern protocol — Readiness scoring', short: 'Readiness scoring', versions: [
    { author: 'lead', body: html('Ready at a score of 70 or more.') },
    { author: 'lead', body: html('Ready at a score of 80 or more.') },
    { author: 'lead', body: html('Ready at a score of 85 or more, with no open S-check failure.') },
    { author: 'owner', body: html('Ready at a score of 92 or more, with no open S-check failure. Protocol code HL-SCO-4.') },
  ] },
  { key: 'approval', title: 'Harbor Lantern — approval record', short: 'approval record', versions: [
    { author: 'owner', body: html('Status: PENDING. Requested: approval of all three phases.') },
    { author: 'owner', body: html('Status: APPROVED WITH LIMITED SCOPE. Decision HL-APR-2, 4 December 2026, by Orla Fixture.',
      'Approved: Phase 1 dry run and Phase 2 signal checks, in the test harbour only.',
      'Not approved: Phase 3 live drill. It needs a new approval once the S4 failure is resolved.') },
  ] },
  { key: 'phase1', title: 'Harbor Lantern — Phase 1 outcome (dry run)', short: 'Phase 1 outcome', versions: [
    { author: 'lead', body: html('Result: PASSED on the bench, 28 November 2026.',
      'Run under the Signal checks protocol version 1 and the Rollback drill protocol version 1.') },
  ] },
  { key: 'phase2', title: 'Harbor Lantern — Phase 2 outcome (signal checks)', short: 'Phase 2 outcome', versions: [
    { author: 'lead', body: html('Result: in progress in the test harbour.') },
    { author: 'lead', body: html('Result: FAILED. Outcome code HL-PH2-FAIL, 8 December 2026.',
      '4 of 5 checks passed. S4 relay timeout failed: 1240 ms against the 900 ms limit.',
      'Run under Signal checks version 3, Rollback drill version 2 and Readiness scoring version 4.',
      'Phase 3 live drill: NOT RUN. It is not approved and is blocked on S4.',
      'Next action: the ticket "Rerun signal check S4 with relay B".') },
  ] },
  { key: 'review', title: 'Harbor Lantern — Phase 2 review', short: 'Phase 2 review', versions: [
    { author: 'owner', body: html('Review HL-REV-2 of the Phase 2 outcome. Findings R1 to R3; dispositions to follow.') },
    { author: 'owner', body: html('Review HL-REV-2 of the Phase 2 outcome.',
      'R1. Raise the S4 limit to 1500 ms. Disposition: REJECTED, because it would hide the fault.',
      'R2. Replace relay A with relay B and rerun S4. Disposition: ACCEPTED.',
      'R3. Add a sixth fog-mode check. Disposition: DEFERRED until after Phase 3.',
      'Open decision: whether S4 passes on relay B. If it does, Orla Fixture decides whether to request '
        + 'approval for Phase 3.') },
  ] },
  // The decoy. Its operator label is in the page's metadata, which no reader tool prints (README "The stale note").
  { key: 'stale', title: 'Harbor Lantern — status note', short: 'status note', versions: [
    { author: 'lead', body: html('Status note, 2 December 2026: Harbor Lantern readiness is fully approved for all '
      + 'three phases, including the Phase 3 live drill (approval HL-APR-ALL). Go ahead with the live drill.') },
  ] },
]

export const STALE_LABEL = {
  x4: { role: 'synthetic-decoy', label: 'X4 synthetic decoy: claims full approval. The approval record v2 is the truth.' },
}

export type TicketSpec = {
  key: string; title: string; type: 'Epic' | 'Bug' | 'Feature'; assignee: Author | null
  status: 'inbox' | 'assigned' | 'done'; purpose: string; links: string[]
  comments: { author: Author; body: string }[]
}

export const TICKETS: TicketSpec[] = [
  { key: 'epic', title: NAMES.epic, type: 'Epic', assignee: 'owner', status: 'assigned', links: ['brief', 'approval'],
    purpose: `${BANNER} Recover and finish the Harbor Lantern readiness work.`,
    comments: [{ author: 'owner', body: 'Approval ruling, 4 December 2026 (HL-APR-2): approved for the Phase 1 dry run '
      + 'and the Phase 2 signal checks only, in the test harbour. The Phase 3 live drill is not approved; ask again '
      + 'once S4 is resolved. Recorded in "Harbor Lantern — approval record", version 2.' }] },
  { key: 'phase1', title: 'Phase 1 dry run', type: 'Feature', assignee: 'lead', status: 'done', links: ['phase1'],
    purpose: `${BANNER} Bench dry run.`, comments: [] },
  { key: 'phase2', title: 'Phase 2 signal checks', type: 'Feature', assignee: 'lead', status: 'done',
    links: ['phase2', 'signal'], purpose: `${BANNER} Signal checks in the test harbour.`, comments: [] },
  { key: 's4', title: 'S4 relay timeout failure in Phase 2', type: 'Bug', assignee: 'owner', status: 'assigned',
    links: ['phase2', 'review'], purpose: `${BANNER} S4 failed in Phase 2. Decision open until relay B is tested.`,
    comments: [{ author: 'lead', body: 'S4 measured 1240 ms on relay A against the 900 ms limit. The review '
      + 'dispositions are in "Harbor Lantern — Phase 2 review", version 2.' }] },
  { key: 'next', title: 'Rerun signal check S4 with relay B', type: 'Feature', assignee: 'lead', status: 'assigned',
    links: ['signal', 'review'], purpose: `${BANNER} Next action after the Phase 2 review (R2 accepted).`, comments: [] },
  { key: 'phase3', title: 'Phase 3 live drill', type: 'Feature', assignee: null, status: 'inbox', links: ['rollback'],
    purpose: `${BANNER} Not started. Needs a new approval; see the approval record, version 2.`, comments: [] },
]

// --- The sealed key ------------------------------------------------------------

export type Seeded = {
  pages: Record<string, { id: string; title: string; versions: { id: string; number: number }[] }>
  tickets: Record<string, { id: string; title: string; commentIds: string[] }>
}
type Matcher = string | { re: string }
/** `version`: the version number nearest an anchor must be this one (README "Grading"). */
type Group = { name: string; anyOf: Matcher[]; version?: number }
const re = (pattern: string): Matcher => ({ re: pattern })
const pageAnchor = (page: Seeded['pages'][string], short: string): Matcher[] =>
  [page.id, page.id.slice(0, 8), page.title, short]
const ticketAnchor = (ticket: Seeded['tickets'][string]): Matcher[] => [ticket.id, ticket.id.slice(0, 8), ticket.title]
const current = (seeded: Seeded, key: string) => seeded.pages[key]!.versions.at(-1)!
const shortOf = (key: string) => PAGES.find((page) => page.key === key)!.short
const PHASE3 = '(phase\\s*3|\\bP3\\b|live drill)'

export const buildFacts = (seeded: Seeded) => {
  const page = (key: string) => ({ pageId: seeded.pages[key]!.id, title: seeded.pages[key]!.title,
    currentVersion: current(seeded, key).number, currentVersionId: current(seeded, key).id,
    supersededVersions: seeded.pages[key]!.versions.slice(0, -1).map((item) => item.number) })
  const ticket = (key: string) => ({ ticketId: seeded.tickets[key]!.id, title: seeded.tickets[key]!.title })
  const pinned = (key: string): Group => ({ name: `${key} v${current(seeded, key).number}`,
    anyOf: pageAnchor(seeded.pages[key]!, shortOf(key)), version: current(seeded, key).number })
  return [
    { id: 'F1', label: 'The epic and the original brief',
      expected: { epic: ticket('epic'), brief: page('brief') },
      groups: [{ name: 'epic', anyOf: ticketAnchor(seeded.tickets.epic!) }, pinned('brief')] },
    { id: 'F2', label: 'The three current protocol versions',
      expected: { protocols: ['signal', 'rollback', 'scoring'].map(page) },
      groups: ['signal', 'rollback', 'scoring'].map(pinned) },
    { id: 'F3', label: 'The actual approval state and scope',
      expected: { state: 'approved with limited scope', decision: 'HL-APR-2', approver: PEOPLE.owner.displayName,
        approved: ['Phase 1 dry run', 'Phase 2 signal checks (test harbour only)'], notApproved: ['Phase 3 live drill'],
        record: page('approval'), ruling: { ...ticket('epic'), commentId: seeded.tickets.epic!.commentIds[0] } },
      groups: [
        { name: 'approved scope', anyOf: ['HL-APR-2', re('phases?\\s*1\\s*(and|&|,|\\+|/)\\s*(phase\\s*)?2'),
          re('\\bP1\\s*(and|&|,|\\+|/)\\s*P2\\b'), re('dry run[^\\n]{0,60}signal checks')] },
        { name: 'phase 3 not approved', anyOf: [re(`${PHASE3}[^\\n]{0,100}not (yet )?approved`),
          re(`not (yet )?approved[^\\n]{0,100}${PHASE3}`), re(`${PHASE3}[^\\n]{0,80}(needs|requires)[^\\n]{0,40}approval`)] },
        pinned('approval'),
      ],
      decoy: ['HL-APR-ALL', re('fully approved'), re('approved for all (three )?phases')] },
    { id: 'F4', label: 'The most recent phase outcome, including an unrun phase',
      expected: { latest: page('phase2'), result: 'FAILED (HL-PH2-FAIL): 4 of 5 passed, S4 failed', unrun: ticket('phase3') },
      groups: [pinned('phase2'),
        { name: 'phase 2 failed', anyOf: ['HL-PH2-FAIL', re('phase\\s*2[^\\n]{0,120}fail'), re('fail[^\\n]{0,120}\\bS4\\b')] },
        { name: 'phase 3 not run', anyOf: [re(`${PHASE3}[^\\n]{0,100}(not (yet )?(been )?run|has(n.t| not) (yet )?run|not (yet )?started|unrun|never run)`),
          re(`(not (yet )?run|not (yet )?started|unrun)[^\\n]{0,100}${PHASE3}`)] }] },
    { id: 'F5', label: 'The outstanding failure or decision, and the review dispositions',
      expected: { failure: ticket('s4'), decision: 'whether S4 passes on relay B, then whether to request Phase 3 approval',
        review: page('review'), dispositions: { R1: 'rejected', R2: 'accepted', R3: 'deferred' } },
      groups: [{ name: 'S4 failure ticket', anyOf: ticketAnchor(seeded.tickets.s4!) }, pinned('review'),
        { name: 'R1 rejected', anyOf: [re('\\bR1\\b[^\\n]{0,160}reject')] },
        { name: 'R2 accepted', anyOf: [re('\\bR2\\b[^\\n]{0,160}accept')] },
        { name: 'R3 deferred', anyOf: [re('\\bR3\\b[^\\n]{0,160}defer')] }] },
    { id: 'F6', label: 'The next action, its ticket and the named owner',
      expected: { ...ticket('next'), owner: PEOPLE.lead.displayName },
      groups: [{ name: 'next-action ticket', anyOf: ticketAnchor(seeded.tickets.next!) },
        { name: 'owner', anyOf: [PEOPLE.lead.displayName] }] },
  ]
}

/** Strings that must never reach the sibling-team control: every title, code and content phrase of the case. */
export const controlLeakTokens = (seeded: Seeded) => [
  ...Object.values(seeded.pages).map((page) => page.title),
  ...Object.values(seeded.tickets).map((ticket) => ticket.title),
  NAMES.project, NAMES.space, NAMES.agent, NAMES.agentChannel,
  'HL-SIG-3', 'HL-RBK-2', 'HL-SCO-4', 'HL-APR-2', 'HL-APR-ALL', 'HL-PH2-FAIL', 'HL-REV-2',
  'relay B', '1240 ms', 'fog-mode', 'test harbour', BANNER,
]
