import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { answer, id, meOf, room } from './core-fixtures'
import { stage } from './service-fixtures'
import { Assistant, type AssistantState } from './services/assistant'

const CHAT = '/api/site-agent/chat'
const PILOT = '/api/site-agent/pilot'
const PAGE = '/api/site-agent/page'
const HELP = '/api/v1/identity/nessie-help'
const PEOPLE = '/admin/people'

const locales = fileURLToPath(new URL('../../../admin/src/i18n/locales', import.meta.url).href)
const helpWords = (locale: string) => (namespace: string): unknown =>
  JSON.parse(readFileSync(join(locales, locale, `${namespace}.json`), 'utf8'))

type Page = {
  epoch: string; instanceId: string; routeTemplate: string; title: string; text: string
  tools: { name: string }[]; capabilityFingerprint: string; capabilities: { ref: string }[]
}
type Round = {
  page: Page; messages: { role: string; content: string }[]
  result?: { name: string; status: string; value?: unknown; error?: string }; progress?: unknown[]
  continuation?: unknown
}

const setUp = async ({ enabled = true, canTeach = false } = {}) => {
  const place = await stage({ me: meOf() })
  const { answers, context, messages, navigation, rest, sent, store } = place
  const states: AssistantState[] = []
  let next = 100
  const waits: number[] = []
  const assistant = new Assistant({
    send: json => { states.push(JSON.parse(json) as AssistantState) },
    wait: milliseconds => {
      waits.push(milliseconds)
      return Promise.resolve()
    },
    uuid: () => id(next += 1),
    helpWords,
    report: place.report,
  })
  assistant.attach({ navigation, store, owner: key => `owner of ${key}`, back: () => navigation.back() })
  answers[PILOT] = () => answer({ enabled, canTeach })
  answers[PAGE] = () => new Response(null, { status: 204 })
  const stop = assistant.service.start(context)
  await rest()
  const state = (): AssistantState => {
    const last = states.at(-1)
    assert.ok(last)
    return last
  }
  const act = (request: Record<string, unknown>, owner = state().front ?? ''): void => {
    assistant.receive(owner, JSON.stringify({ session: state().session, ...request }))
  }
  const rounds = (): Round[] => sent.filter(({ path }) => path === CHAT).map(({ body }) => body as Round)
  /** The model's answers, in order. Each is for the page it was asked about. */
  const model = (...replies: Record<string, unknown>[]): void => {
    answers[CHAT] = ({ body }) => {
      const reply = replies.shift()
      assert.ok(reply, 'The test expected no further round.')
      const { page } = body as Round
      const { capabilityFingerprint, epoch, instanceId } = page
      const action = reply.run
        ? { name: 'page_tool_execute', arguments: { ...reply.run as object, capabilityFingerprint } } : reply.action
      return answer({
        reply: '', ...reply, run: undefined, ...(action ? { action } : {}), pageEpoch: epoch,
        pageInstanceId: instanceId, observationId: id(9), canTeach,
      })
    }
  }
  const address = (): string | undefined => {
    const { selected, stacks } = navigation.getView().state
    return stacks[selected]?.at(-1)?.address
  }
  return {
    act, address, answers, foreground: place.foreground, messages, model, navigation, rest, rounds, sent, state, states,
    stop, waits,
  }
}

test('without the assistant there is no trace of it, and nothing is asked', async () => {
  const { act, model, navigation, rest, rounds, state } = await setUp({ enabled: false })
  assert.equal(state().enabled, false)
  assert.deepEqual(state().offered, [])
  model()
  act({ do: 'open', view: 'chat' })
  assert.equal(state().open, null)
  act({ do: 'send', text: 'Hello' })
  await rest()
  assert.equal(rounds().length, 0)
  // Written help has nothing to do with it, and a screen without any does not open.
  act({ do: 'open', view: 'help' })
  assert.equal(state().open, null)
  navigation.open('/calendar')
  act({ do: 'open', view: 'help' })
  assert.equal(state().open, 'help')
})

test('a server that did not say is asked again when the app comes to the front', async () => {
  const { answers, foreground, sent, state, stop } = await setUp({ enabled: false })
  answers[PILOT] = () => answer({ enabled: true, canTeach: true })
  await foreground(true)
  assert.equal(state().enabled, true)
  assert.equal(state().canTeach, true)
  const asked = sent.length
  await foreground(true)
  assert.equal(sent.length, asked)
  stop()
  assert.deepEqual([state().session, state().enabled, state().messages], ['', false, []])
})

test('a page says which screen it is and nothing of what it shows', async () => {
  const { act, model, navigation, rest, rounds, state } = await setUp()
  navigation.open(room(1))
  model({ reply: 'Hello.', turnState: 'complete' })
  act({ do: 'send', text: ' Hi ' })
  assert.equal(state().busy, true)
  await rest()
  const [round] = rounds()
  assert.ok(round)
  const { capabilities, capabilityFingerprint, routeTemplate, text, title, tools } = round.page
  assert.equal(routeTemplate, '/channels/:channelId')
  assert.equal(title, 'Channels')
  assert.equal(text, '')
  assert.match(capabilityFingerprint, /^[a-f0-9]{64}$/)
  assert.deepEqual(tools.map(({ name }) => name), ['help_show', 'page_back', 'page_tool_execute'])
  assert.deepEqual(capabilities.map(({ ref }) => ref), ['nessie_help', 'nessie_open_page'])
  assert.doesNotMatch(JSON.stringify(round), new RegExp(id(1)))
  assert.deepEqual(state().messages.map(({ role, content }) => [role, content]),
    [['user', 'Hi'], ['assistant', 'Hello.']])
  assert.equal(state().busy, false)
})

test('a page the assistant opens is opened by the app, and the sheet comes back to it', async () => {
  const { act, address, model, rest, rounds, state, states } = await setUp()
  model(
    { reply: 'I am opening People.', run: { ref: 'nessie_open_page', arguments: { page: PEOPLE } } },
    { reply: 'This is People.', turnState: 'complete' },
  )
  act({ do: 'open', view: 'chat' })
  act({ do: 'send', text: 'Take me to the people' })
  await rest()
  await rest()
  assert.equal(address(), PEOPLE)
  const [, second] = rounds()
  assert.ok(second)
  assert.equal(second.page.routeTemplate, PEOPLE)
  // What was read for the last screen stays behind; what was done does not.
  assert.equal(second.result, undefined)
  assert.deepEqual(second.messages.map(({ role }) => role), ['user'])
  assert.deepEqual(second.progress, [{
    fromRouteTemplate: '/channels', toRouteTemplate: PEOPLE, action: 'page_tool_execute', status: 'dispatched',
  }])
  assert.ok(states.some(({ busy, open }) => busy && open === null))
  assert.equal(state().open, 'chat')
  assert.equal(state().messages.length, 3)
})

test('an address the app does not own is refused, and nothing opens', async () => {
  const { act, address, model, rest, rounds } = await setUp()
  const wrong = ['https://example.com/', '//example.com', '/no-such-page', '/admin/../channels']
  model(...wrong.map(page => ({ run: { ref: 'nessie_open_page', arguments: { page } } })), { reply: 'I cannot.' })
  act({ do: 'send', text: 'Open that' })
  for (let turn = 0; turn < wrong.length; turn += 1) await rest()
  assert.equal(address(), '/channels')
  for (const { result } of rounds().slice(1)) {
    assert.equal(result?.status, 'failed')
    assert.equal(result?.error, 'unknown_page')
  }
  assert.equal(rounds().length, wrong.length + 1)
})

test('the help is looked up for the person, and a made-up function is not run', async () => {
  const { act, answers, model, rest, rounds, sent } = await setUp()
  answers[HELP] = () => answer({ topics: [] })
  model(
    { run: { ref: 'nessie_help', arguments: { query: 'invite' } } },
    { action: { name: 'page_click', arguments: { ref: 'x' } } },
    { action: { name: 'page_back', arguments: {} } },
    { action: { name: 'help_show', arguments: { mode: 'help' } } },
    { reply: 'Done.' },
  )
  act({ do: 'send', text: 'How do I invite somebody?' })
  for (let turn = 0; turn < 5; turn += 1) await rest()
  assert.ok(sent.some(({ path }) => path === `${HELP}?query=invite&language=en-GB`))
  assert.deepEqual(rounds().slice(1).map(({ result }) => [result?.status, result?.error]), [
    ['observed', undefined], ['unsupported', 'unknown_tool'], ['failed', 'navigation_unavailable'],
    ['unsupported', 'help_unavailable'],
  ])
})

test('every round hands back what the last answer gave it', async () => {
  const { act, model, rest, rounds } = await setUp()
  model(
    { run: { ref: 'nessie_help', arguments: { query: 'invite' } }, continuation: 'one' },
    { run: { ref: 'nessie_help', arguments: { query: 'team' } }, continuation: 'two' },
    { reply: 'Done.' },
  )
  act({ do: 'send', text: 'How do I invite somebody?' })
  for (let turn = 0; turn < 3; turn += 1) await rest()
  assert.deepEqual(rounds().map(({ continuation }) => continuation), [undefined, 'one', 'two'])
})

test('written help opens where the screen has some', async () => {
  const { act, model, navigation, rest, rounds, state } = await setUp()
  navigation.open('/comms/newsletter')
  model({ action: { name: 'help_show', arguments: { mode: 'help' } } }, { reply: 'There it is.' })
  act({ do: 'send', text: 'Show me the help' })
  await rest()
  await rest()
  assert.equal(rounds()[1]?.result?.status, 'dispatched')
  assert.equal(state().open, 'help')
})

test('a screen has the help of its address until it names its own', async () => {
  const { act, navigation, state } = await setUp()
  navigation.open(`/comms/accounts/${id(4)}`)
  // The first screens of the other tabs are kept, and Finance has written help of its own.
  const front = state().front ?? '', { help: others } = state()
  assert.equal(others[front], undefined)
  act({ do: 'helps', topic: 'websiteChat' })
  assert.ok(state().help[front]?.passages[0]?.text?.[0])
  assert.deepEqual({ ...state().help, [front]: undefined }, { ...others, [front]: undefined })
  act({ do: 'helps', topic: 'nothing of the kind' })
  assert.deepEqual(state().help, others)
})

test('the conversation stays while the sheet is closed and pages change', async () => {
  const { act, model, navigation, rest, rounds, sent, state } = await setUp()
  model({ reply: 'Which one?', turnState: 'needs_input' }, { reply: 'Good.', turnState: 'complete' }, { reply: 'New.' })
  act({ do: 'open', view: 'chat' })
  act({ do: 'send', text: 'First' })
  await rest()
  act({ do: 'close' })
  navigation.open(room(1))
  assert.equal(state().open, null)
  assert.equal(state().messages.length, 2)
  // Nothing runs, so the server hears of the new page only with the next question.
  assert.equal(sent.filter(({ path }) => path === PAGE).length, 0)
  act({ do: 'send', text: 'Second' })
  await rest()
  assert.deepEqual(rounds()[1]?.messages.map(({ content }) => content), ['First', 'Second'])
  act({ do: 'send', text: 'Third' })
  await rest()
  assert.deepEqual(rounds()[2]?.messages.map(({ content }) => content), ['Third'])
})

test('an answer for a page the person left is asked for again', async () => {
  const { act, answers, model, navigation, rest, rounds, sent, state } = await setUp()
  model({ reply: 'About the list.' }, { reply: 'About the room.' })
  const inner = answers[CHAT]
  assert.ok(inner)
  answers[CHAT] = one => {
    if (rounds().length === 1) navigation.open(room(1))
    return inner(one)
  }
  act({ do: 'send', text: 'What is this?' })
  await rest()
  await rest()
  assert.deepEqual(state().messages.map(({ content }) => content), ['What is this?', 'About the room.'])
  assert.equal(sent.filter(({ path }) => path === PAGE).length, 1)
})

test('stop ends the turn, and its late answer is dropped', async () => {
  const { act, answers, rest, state } = await setUp()
  let release: (response: Response) => void = () => undefined
  answers[CHAT] = () => new Promise(resolve => { release = resolve })
  act({ do: 'send', text: 'Hello' })
  await rest()
  act({ do: 'stop' })
  assert.equal(state().busy, false)
  release(answer({ reply: 'Late' }))
  await rest()
  assert.equal(state().messages.length, 1)
  assert.equal(state().failure, null)
})

test('each refusal has its own words', async () => {
  const { act, answers, rest, state } = await setUp()
  const cases = [
    [402, 'CREDITS_EXHAUSTED', 'credits'], [503, 'BILLING_PAYMENT_PROVIDER_UNAVAILABLE', 'billing'],
    [403, 'SITE_AGENT_SCOPE_REQUIRED', 'access'], [401, 'UNAUTHORIZED', 'access'],
    [502, 'SITE_AGENT_MODEL_INVALID', 'service'],
  ] as const
  for (const [status, code, failure] of cases) {
    answers[CHAT] = () => answer({ code, message: 'Never shown.' }, status)
    act({ do: 'send', text: 'Hello' })
    await rest()
    assert.equal(state().failure, failure)
    assert.equal(state().busy, false)
  }
  answers[CHAT] = () => Promise.reject(new Error('offline'))
  act({ do: 'send', text: 'Hello' })
  await rest()
  assert.equal(state().failure, 'connection')
})

test('a person who may teach saves the step it was observed for', async () => {
  const { act, answers, model, navigation, rest, sent, state } = await setUp({ canTeach: true })
  model({ reply: 'So.', procedureCandidate: 'Invite people on the People page.' })
  act({ do: 'send', text: 'Remember this' })
  await rest()
  assert.equal(state().candidate, 'Invite people on the People page.')
  answers['/api/site-agent/procedures'] = () => answer({ status: 'saved' })
  act({ do: 'save' })
  await rest()
  assert.equal(state().saved, 'saved')
  const saved = sent.at(-1)?.body as { candidate: string; context: { messages: unknown[]; result: unknown } }
  assert.equal(saved.context.result, null)
  assert.equal(saved.context.messages.length, 1)
  navigation.open(room(1))
  assert.deepEqual([state().candidate, state().saved], [null, null])
})

test('a child’s words are kept away from the assistant', async () => {
  const { navigation, state } = await setUp()
  navigation.open('/admin/advanced/safeguarding')
  const { front, offered } = state()
  assert.ok(front)
  assert.ok(!offered.includes(front))
})

test('a sheet of the last team says nothing to this one', async () => {
  const { act, rest, rounds } = await setUp()
  act({ do: 'send', text: 'Hello', session: 'another' })
  await rest()
  assert.equal(rounds().length, 0)
})
