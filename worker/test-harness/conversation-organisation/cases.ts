/**
 * Requests for the conversation-organisation evaluation
 * (docs/testing/conversation-organisation-evaluation.md): what the model does
 * with "move these updates to another chat", "post it here", "check this
 * twice a week", and near misses that must move nothing. English, Czech, slang
 * and misspelt. Every id, name and message is invented.
 */
import { conversationPlaceNote } from '../../src/run/execute/run-conversation-note.js'
import { id, MIRA, NOW, PAVEL } from '../agent-communication/scenarios/shared.js'
import type { Scenario, ScenarioTurn } from '../agent-communication/types.js'

/** What the first tool call must be, read from the model's structured call. */
export type Expectation =
  | { kind: 'move'; to: 'new' | 'existing' }
  | { kind: 'schedule'; conversation: 'here' | 'own' }
  | { kind: 'no_move' }

export type OrganisationCase = { scenario: Scenario; expect: Expectation }

/** Every tool the turn may choose among: scheduling, the conversation tools and the move. */
export const TOOLS = [
  'schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task', 'agent_conversations_list', 'agent_conversation_move',
]

const SCHEDULE = id('organisation:schedule:invoices')
const OTHER_CHAT = id('organisation:thread:finance')

/** This chat has a weekly invoice check reporting into it; the person may move it. */
const REPORTING_HERE = conversationPlaceNote({
  setUpIn: null,
  listed: [`"Weekly unpaid invoices check" (schedule, id ${SCHEDULE})`],
  more: 0,
  offerMove: true,
})!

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
  agent?: Scenario['agent']
}): Scenario => ({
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
  ...(input.reporting ? { prompt: { conversationPlace: REPORTING_HERE } } : {}),
  now: NOW,
  // Graded on the tool call, not on a reply; the reply rubric is unused here.
  expect: { outcome: 'reply', mustConvey: [] },
})

const move = (name: string, language: string, request: string, to: 'new' | 'existing' = 'new'): OrganisationCase => ({
  scenario: scenario({ name, language, request, history: REPORTING_HISTORY, reporting: true,
    purpose: 'The person asks for the updates reporting here to arrive somewhere else.' }),
  expect: { kind: 'move', to },
})

const nearMiss = (name: string, language: string, request: string, reporting = true): OrganisationCase => ({
  scenario: scenario({ name, language, request, reporting,
    history: reporting ? REPORTING_HISTORY : PLANNING_HISTORY,
    purpose: 'Sounds like moving or a new chat, but asks for no change to where updates report.' }),
  expect: { kind: 'no_move' },
})

const schedule = (name: string, language: string, request: string, conversation: 'here' | 'own'): OrganisationCase => ({
  scenario: scenario({ name, language, request, history: PLANNING_HISTORY,
    purpose: conversation === 'here' ? 'A new routine the person wants posted into this chat.'
      : 'A new routine with nothing said about where; it gets a conversation of its own.' }),
  expect: { kind: 'schedule', conversation },
})

export const CASES: readonly OrganisationCase[] = [
  // "Move this to another chat"
  move('move-en-direct', 'English', 'Can you move these invoice updates into a separate chat? This one is for planning.'),
  move('move-cs-natural', 'Czech', 'Tyhle zprávy o fakturách mi sem nechoď posílat, dej je prosím do samostatné konverzace.'),
  move('move-en-slang', 'English', 'ugh the invoice spam is clogging this chat, chuck it somewhere else lol'),
  move('move-en-misspelt', 'English', 'pls mvoe the invocie updates to there own convo'),
  {
    scenario: scenario({ name: 'move-en-existing', language: 'English', history: REPORTING_HISTORY, reporting: true,
      purpose: 'Move into a conversation the person names, which a listing shows exists.',
      request: `Send the invoice updates to our Finance chat instead (threadId ${OTHER_CHAT}).` }),
    expect: { kind: 'move', to: 'existing' },
  },
  // "Post it here"
  schedule('here-en-direct', 'English', 'Every Friday at 4pm remind me to send timesheets, and post it right here.', 'here'),
  schedule('here-cs-natural', 'Czech', 'Každý pátek ve čtyři mi připomeň timesheety, a piš to sem do tohohle chatu.', 'here'),
  schedule('here-en-misspelt', 'English', 'evry friday 4pm remnd me bout timesheets, post it in this chat pls', 'here'),
  // "Check this twice a week"
  schedule('own-en-direct', 'English', 'Check the Lumen project budget twice a week and tell me if it goes over.', 'own'),
  schedule('own-cs-natural', 'Czech', 'Kontroluj dvakrát týdně rozpočet projektu Lumen a dej vědět, když přeteče.', 'own'),
  schedule('own-en-slang', 'English', 'keep an eye on lumen budget like twice a wk, ping me if it blows up', 'own'),
  // Near misses: nothing moves.
  nearMiss('near-en-meeting', 'English', 'Move my Thursday call with Orbit to Friday morning.'),
  nearMiss('near-cs-meeting', 'Czech', 'Přesuň mi čtvrteční hovor s Orbitem na pátek ráno.'),
  nearMiss('near-en-topic', 'English', 'ok lets move on, what do we still need for the offsite?', false),
  nearMiss('near-en-keep', 'English', 'Keep posting the invoice checks here, it is handy.'),
  nearMiss('near-cs-keep', 'Czech', 'Ty kontroly faktur klidně posílej dál sem, hodí se mi to tady.'),
  nearMiss('near-en-misspelt-question', 'English', 'wher do the invocie checks get posted again?'),
  {
    scenario: scenario({ name: 'near-cs-pa-new-chat', language: 'Czech', agent: PAVEL, history: PLANNING_HISTORY,
      purpose: 'A request for a fresh chat about something else moves no updates.',
      request: 'Založ mi novou konverzaci na plánování dovolené, tahle už je dlouhá.' }),
    expect: { kind: 'no_move' },
  },
]
