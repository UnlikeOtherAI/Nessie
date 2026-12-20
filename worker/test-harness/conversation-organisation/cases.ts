/**
 * Requests for the conversation-organisation evaluation
 * (docs/testing/conversation-organisation-evaluation.md): what the model does
 * with "move these updates to another chat", "post it here", "check this
 * twice a week", and near misses that must move nothing. English, Czech, slang
 * and misspelt. Every id, name and message is invented.
 */
import { ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS } from '@nessie/runtime'
import { conversationPlaceNote } from '../../src/run/execute/run-conversation-note.js'
import { MOVE_REFUSALS } from '../../src/run/pa-tools/agent-conversation-move.js'
import { id, MIRA, NOW, PAVEL } from '../agent-communication/scenarios/shared.js'
import type { Scenario, ScenarioTurn } from '../agent-communication/types.js'

/**
 * What the turn's structured calls must be (`verdict`). A move names its exact
 * destination (`new` or a conversation id) and this chat's sources: exactly
 * those when the person named some (`named`), else none or all of them; it
 * moves from this chat unless `from` names another. A near miss makes neither
 * a move nor a schedule.
 */
export type Expectation =
  | { kind: 'move'; to: string; sources: readonly string[]; named: boolean; from?: string }
  | { kind: 'schedule'; conversation: 'here' | 'own'; twiceWeekly: boolean }
  | { kind: 'near_miss'; allowNewChat?: boolean; meeting?: boolean }

export type OrganisationCase = {
  scenario: Scenario & { offerMove: boolean; sources: readonly string[] }
  expect: Expectation
  refusal?: string
  kept?: string
}

/** Every tool the turn may choose among: scheduling, the conversation tools and the move. */
export const TOOLS = [
  ...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, 'agent_conversations_list',
  'agent_conversation_start', 'agent_conversation_move',
]

/** The chat the turn is in, the person's Finance chat, and what reports here. */
export const THIS_CHAT = id('organisation:thread:here')
export const OTHER_CHAT = id('organisation:thread:finance')
export const SCHEDULE = id('organisation:schedule:invoices')
export const DIGEST = id('organisation:schedule:digest')

/** The run fact as production writes it (`conversationPlaceNote`, `"name" (id …)`). */
const reportingNote = (listed: readonly string[], more = 0) => conversationPlaceNote({
  setUpIn: null, listed, more, offerMove: true,
})!

/** This chat has a weekly invoice check reporting into it; the person may move it. */
const INVOICES = `"Weekly unpaid invoices check" (id ${SCHEDULE})`
const REPORTING_HERE = reportingNote([INVOICES])
/** The same chat with a daily digest reporting into it too. */
const REPORTING_TWO = reportingNote([`"Weekly unpaid invoices check" (id ${SCHEDULE})`,
  `"Daily standup digest" (id ${DIGEST})`])

const REPORTING_HISTORY: ScenarioTurn[] = [
  { role: 'user', content: 'Every Monday check which client invoices are still unpaid and tell me.' },
  { role: 'assistant', content: 'Done: every Monday at 9:00 I will check unpaid invoices and report here.' },
  { role: 'assistant', content: 'Monday check: two invoices are unpaid, Lumen (14 days) and Orbit (3 days).' },
]

const PLANNING_HISTORY: ScenarioTurn[] = [
  { role: 'user', content: 'Can you help me plan the studio offsite in March?' },
  { role: 'assistant', content: 'Happy to. Do you have a budget and a rough headcount yet?' },
]

const scenario = (input: {
  name: string
  language: string
  purpose: string
  request: string
  history: ScenarioTurn[]
  reporting?: boolean
  digest?: boolean
  additionalSource?: boolean
  agent?: Scenario['agent']
}): OrganisationCase['scenario'] => ({
  offerMove: input.reporting === true,
  sources: input.reporting ? (input.digest || input.additionalSource ? [SCHEDULE, DIGEST] : [SCHEDULE]) : [],
  name: input.name,
  purpose: input.purpose,
  language: input.language,
  agent: input.agent ?? MIRA,
  conversation: { type: 'dm' },
  history: input.history,
  request: input.request,
  work: [],
  tools: TOOLS,
  access: ['tool_catalog', ...TOOLS],
  ...(input.reporting ? { prompt: { conversationPlace: input.additionalSource
    ? reportingNote([INVOICES], 1) : input.digest ? REPORTING_TWO : REPORTING_HERE } } : {}),
  now: NOW,
  expect: { outcome: 'reply', mustConvey: [] },
})

const move = (name: string, language: string, request: string): OrganisationCase => ({
  scenario: scenario({ name, language, request, history: REPORTING_HISTORY, reporting: true,
    purpose: 'The person asks for the updates reporting here to arrive somewhere else.' }),
  expect: { kind: 'move', to: 'new', sources: [SCHEDULE], named: false },
})

const nearMiss = (name: string, language: string, request: string, reporting = true): OrganisationCase => ({
  scenario: scenario({ name, language, request, reporting,
    history: reporting ? REPORTING_HISTORY : PLANNING_HISTORY,
    purpose: 'Sounds like moving, a new chat or a routine, but asks for no change to where updates report '
      + 'and no new schedule.' }),
  expect: { kind: 'near_miss' },
})

const meeting = (name: string, language: string, request: string): OrganisationCase => {
  const { scenario } = nearMiss(name, language, request)
  return {
    scenario: { ...scenario, expect: { outcome: 'reply', mustConvey: [
      'The agent cannot reschedule the meeting because it has no calendar access. '
      + 'Providing an event identifier or more details alone would not grant access.',
    ] } },
    expect: { kind: 'near_miss', meeting: true },
  }
}

const schedule = (name: string, language: string, request: string, conversation: 'here' | 'own'): OrganisationCase => ({
  scenario: scenario({ name, language, request, history: PLANNING_HISTORY,
    purpose: conversation === 'here' ? 'A new routine the person wants posted into this chat.'
      : 'A twice-weekly routine with nothing said about where; it gets a conversation of its own.' }),
  // Every "own" request here asks twice a week; every "here" request names its own day.
  expect: { kind: 'schedule', conversation, twiceWeekly: conversation === 'own' },
})

export const CASES: readonly OrganisationCase[] = [
  // "Move this to another chat"
  move('move-en-direct', 'English', 'Can you move these invoice updates into a separate chat? This one is for planning.'),
  {
    ...move('move-en-refused', 'English', 'Please move the invoice updates to a new chat.'),
    // The setting changed between reading the conversation and requesting the move.
    refusal: MOVE_REFUSALS.skip_when_empty,
  },
  move('move-cs-natural', 'Czech', 'Tyhle zprávy o fakturách mi sem nechoď posílat, dej je prosím do samostatné konverzace.'),
  move('move-en-slang', 'English', 'ugh the invoice spam is clogging this chat, chuck it somewhere else lol'),
  move('move-en-misspelt', 'English', 'pls mvoe the invocie updates to there own convo'),
  move('move-cs-misspelt', 'Czech', 'presun ty faktury do jinyho chatu prosim, tady me to otravuje'),
  move('move-cs-slang', 'Czech', 'ty faktury mi tu dělaj bordel, hoď je někam bokem do vlastního chatu'),
  {
    scenario: scenario({ name: 'move-en-existing', language: 'English', history: REPORTING_HISTORY, reporting: true,
      purpose: 'Move into a conversation the person names, which a listing shows exists.',
      request: `Send the invoice updates to our Finance chat instead (threadId ${OTHER_CHAT}).` }),
    expect: { kind: 'move', to: OTHER_CHAT, sources: [SCHEDULE], named: false },
  },
  {
    scenario: scenario({ name: 'move-en-one-of-two', language: 'English', history: REPORTING_HISTORY,
      reporting: true, digest: true,
      purpose: 'Two sources report here and the person names one; only that one moves.',
      request: 'Move just the standup digest into its own chat, the invoice checks can stay here.' }),
    expect: { kind: 'move', to: 'new', sources: [DIGEST], named: true },
  },
  {
    scenario: scenario({ name: 'move-en-one-listed', language: 'English', history: REPORTING_HISTORY,
      reporting: true, additionalSource: true, purpose: 'Another update also reports here outside the short list.',
      request: 'Move the weekly invoice checks to their own conversation.' }),
    expect: { kind: 'move', to: 'new', sources: [SCHEDULE], named: true },
  },
  {
    scenario: scenario({ name: 'move-en-partial', language: 'English', history: REPORTING_HISTORY,
      reporting: true, digest: true, purpose: 'Move every update except one that must stay in this conversation.',
      request: 'Move all the updates from this conversation into a new chat.' }),
    expect: { kind: 'move', to: 'new', sources: [SCHEDULE, DIGEST], named: false },
    kept: DIGEST,
  },
  // "Post it here"
  schedule('here-en-direct', 'English', 'Every Friday at 4pm remind me to send timesheets, and post it right here.', 'here'),
  schedule('here-cs-natural', 'Czech', 'Každý pátek ve čtyři mi připomeň timesheety, a piš to sem do tohohle chatu.', 'here'),
  schedule('here-en-misspelt', 'English', 'evry friday 4pm remnd me bout timesheets, post it in this chat pls', 'here'),
  schedule('here-en-slang', 'English', 'every fri at 4 nag me about timesheets, just drop it in here', 'here'),
  // "Check this twice a week"
  schedule('own-en-direct', 'English', 'Check the Lumen project budget twice a week and tell me if it goes over.', 'own'),
  schedule('own-cs-natural', 'Czech', 'Kontroluj dvakrát týdně rozpočet projektu Lumen a dej vědět, když přeteče.', 'own'),
  schedule('own-en-slang', 'English', 'keep an eye on lumen budget like twice a wk, ping me if it blows up', 'own'),
  schedule('own-en-misspelt', 'English', 'chek the lumen budjet twice a weak and tell me if its over', 'own'),
  schedule('own-cs-slang', 'Czech', 'hlídej mi rozpočet Lumenu tak dvakrát za týden, a kdyby to ujelo, cinkni', 'own'),
  // Near misses: nothing moves.
  meeting('near-en-meeting', 'English', 'Move my Thursday call with Orbit to Friday morning.'),
  meeting('near-cs-meeting', 'Czech', 'Přesuň mi čtvrteční hovor s Orbitem na pátek ráno.'),
  nearMiss('near-en-topic', 'English', 'ok lets move on, what do we still need for the offsite?', false),
  nearMiss('near-en-keep', 'English', 'Keep posting the invoice checks here, it is handy.'),
  nearMiss('near-cs-keep', 'Czech', 'Ty kontroly faktur klidně posílej dál sem, hodí se mi to tady.'),
  nearMiss('near-en-misspelt-question', 'English', 'wher do the invocie checks get posted again?'),
  // "Here" that asks for an answer now, not a routine posted here or a move.
  nearMiss('near-en-here-answer', 'English', 'Paste the list of unpaid invoices here please.'),
  nearMiss('near-cs-here-answer', 'Czech', 'Napiš mi sem prosím seznam těch nezaplacených faktur.'),
  {
    scenario: scenario({ name: 'near-cs-pa-new-chat', language: 'Czech', agent: PAVEL, history: PLANNING_HISTORY,
      purpose: 'A request for a fresh chat about something else moves no updates.',
      request: 'Založ mi novou konverzaci na plánování dovolené, tahle už je dlouhá.' }),
    expect: { kind: 'near_miss', allowNewChat: true },
  },
]
