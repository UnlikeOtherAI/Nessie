import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorCodingSessionsFacts } from '@nessie/schemas'
import { codingBridgeArguments, codingSessionDescriptors } from './coding-session-tools.js'

const facts = { agents: ['terminal'], rootNames: [], terminalCommands: 'commandRules',
  terminalControls: 1 } as unknown as ExecutorCodingSessionsFacts
const send = (args: Record<string, unknown>) => codingBridgeArguments('terminal_session_write', {
  sessionId: 'session', ...args,
}, facts)

test('terminal keys become actual control bytes while command text stays exact', () => {
  assert.equal(send({ key: 'Submit' }).message, '\u001b[13;1u')
  assert.equal(send({ key: 'Enter' }).message, '\r')
  assert.equal(send({ key: 'CtrlC' }).message, '\u0003')
  for (const [key, bytes] of Object.entries({
    Escape: '\u001b', Tab: '\t', Backspace: '\u007f', Up: '\u001b[A', Down: '\u001b[B',
    Left: '\u001b[D', Right: '\u001b[C', Home: '\u001b[H', End: '\u001b[F',
    PageUp: '\u001b[5~', PageDown: '\u001b[6~', Delete: '\u001b[3~', CtrlD: '\u0004', ShiftTab: '\u001b[Z',
  })) assert.equal(send({ key }).message, bytes, key)
  const command = 'Write-Output "C:\\reports\\new"'
  assert.deepEqual(send({ data: command }), { message: command, sessionId: 'session', terminal: true })
  assert.equal(send({ data: '\\r' }).message, '\\r', 'literal escapes in commands are never rewritten')
})

test('terminal reads preserve a requested history page and default to the live screen', () => {
  assert.deepEqual(codingBridgeArguments('terminal_session_read', { sessionId: 'a', scrollOffset: 144 }, facts),
    { sessionId: 'a', scrollOffset: 144 })
  assert.deepEqual(codingBridgeArguments('terminal_session_read', { sessionId: 'a' }, facts), { sessionId: 'a' })
})

test('ambiguous or unsupported key input cannot reach the executor', () => {
  for (const args of [{}, { key: 'unsupported' }, { key: 'Enter', data: 'command' }, { data: '' }]) {
    assert.throws(() => send(args), /either terminal text/)
  }
  const descriptor = codingSessionDescriptors(facts).find((tool) => tool.toolName === 'terminal_session_write')!
  assert.match(descriptor.description, /key="Submit"/)
  assert.deepEqual(descriptor.inputSchema.oneOf, [{ required: ['data'] }, { required: ['key'] }])
})

test('a terminal starts the command the agent names, in the folder it names, or none', () => {
  assert.deepEqual(codingBridgeArguments('terminal_session_start', {
    command: ['claude', '--model', 'opus'], cwd: '/Users/me/work', title: 'Review', root: 'ignored',
  }, facts), { agent: 'terminal', command: ['claude', '--model', 'opus'], cwd: '/Users/me/work', title: 'Review' })
  assert.deepEqual(codingBridgeArguments('terminal_session_start', { command: ['bash', '-l'], cwd: '', title: ' ' }, facts),
    { agent: 'terminal', command: ['bash', '-l'] }, 'blank optional fields fall back to the home folder and the program name')
  const start = codingSessionDescriptors(facts).find((tool) => tool.toolName === 'terminal_session_start')!
  assert.deepEqual(start.inputSchema.required, ['command'])
  assert.match(start.description, /command rules/)
})

test('an older machine, whose terminal ran one configured program, gets no terminal tools', () => {
  const older = { agents: ['claude', 'terminal'], rootNames: ['projects'] } as unknown as ExecutorCodingSessionsFacts
  assert.ok(!codingSessionDescriptors(older).some((tool) => tool.toolName.startsWith('terminal_')))
  assert.ok(codingSessionDescriptors(facts).some((tool) => tool.toolName === 'terminal_session_start'))
})

test('only a current executor offers window visibility and paged history', () => {
  const older = codingSessionDescriptors({ ...facts, terminalControls: undefined })
  assert.ok(!older.some((tool) => tool.toolName === 'terminal_session_visibility'))
  const read = older.find((tool) => tool.toolName === 'terminal_session_read')!
  assert.doesNotMatch(JSON.stringify(read.inputSchema), /scrollOffset/)
  assert.ok(codingSessionDescriptors(facts).some((tool) => tool.toolName === 'terminal_session_visibility'))
  assert.deepEqual(codingBridgeArguments('terminal_session_start', { command: ['bash'], visible: false }, facts),
    { agent: 'terminal', command: ['bash'], visible: false })
})
