import assert from 'node:assert/strict'
import test from 'node:test'
import { NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL, type NessieHelpResult } from '@nessie/schemas'
import { siteAgentCapabilitiesFit } from '@nessie/site-agent-browser'
import { rememberSentFromWindow, stillWhereSent } from '../src/facades/messages/sent-from-window'
import { createHelpPageTools } from '../src/facades/nessie-help/page-tools'
import { matchSurface } from '../src/navigation/surfaces'

test('only the window a message was sent from follows it, and only while it is still there', () => {
  const sent = { messageId: 'sent', threadId: 'thread-1' }
  rememberSentFromWindow('sent', '/channels/room')
  assert.equal(stillWhereSent(sent, '/channels/room'), true)
  assert.equal(stillWhereSent(sent, '/projects'), false, 'the person has moved on')
  assert.equal(stillWhereSent({ ...sent, messageId: 'sent-on-the-phone' }, '/channels/room'), false)
})

test('a first message is followed from the conversation it became', () => {
  rememberSentFromWindow('first', '/channels/new')
  assert.equal(stillWhereSent({ messageId: 'first', threadId: 'thread-2' }, '/channels/room/threads/thread-2'), true)
  assert.equal(stillWhereSent({ messageId: 'first', threadId: 'thread-2' }, '/channels/room/threads/thread-3'), false)
})

test('a window forgets its oldest messages', () => {
  for (let index = 0; index < 60; index++) rememberSentFromWindow(`many-${index}`, '/channels/room')
  assert.equal(stillWhereSent({ messageId: 'many-0', threadId: 't' }, '/channels/room'), false)
  assert.equal(stillWhereSent({ messageId: 'many-59', threadId: 't' }, '/channels/room'), true)
})

const pageTools = () => {
  const read: Record<string, string>[] = []
  const opened: string[] = []
  const answer: NessieHelpResult = { language: 'cs', guide: [], more: [], pages: [], guideAvailable: true }
  const tools = createHelpPageTools({
    read: async (query) => { read.push(query); return answer },
    language: () => 'cs', hasPage: (path) => matchSurface(path) !== null, open: (path) => { opened.push(path) },
  })
  const run = (name: string, input: Record<string, unknown>) =>
    tools.find((tool) => tool.name === name)!.execute(input, { signal: new AbortController().signal })
  return { opened, read, run, tools }
}

test('a browser agent reads the help in the language asked for, or the app’s own', async () => {
  const { read, run } = pageTools()
  await run(NESSIE_HELP_TOOL, { query: ' invite colleague ', language: 'es' })
  await run(NESSIE_HELP_TOOL, {})
  assert.deepEqual(read, [{ query: 'invite colleague', language: 'es' }, { language: 'cs' }])
})

test('a browser agent goes to pages of the app and nowhere else', async () => {
  const { opened, run } = pageTools()
  assert.deepEqual(await run(NESSIE_OPEN_PAGE_TOOL, { page: '/admin/people' }), { status: 'executed', page: '/admin/people' })
  const form = '/admin/people?invite=1'
  assert.deepEqual(await run(NESSIE_OPEN_PAGE_TOOL, { page: form }), { status: 'executed', page: form })
  for (const page of [form + '&email=x', form + '#send', '/projects?invite=1', 'https://evil.example', '//evil.example/x', '/no-such-page', '/admin/people?x=1', 7, undefined]) {
    assert.deepEqual(await run(NESSIE_OPEN_PAGE_TOOL, { page }), { status: 'failed', error: 'unknown_page' }, String(page))
  }
  assert.deepEqual(opened, ['/admin/people', form])
})

test('both fit beside a page’s own tools', () => {
  assert.equal(siteAgentCapabilitiesFit(pageTools().tools), 'ready')
})
