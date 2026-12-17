import assert from 'node:assert/strict'
import test from 'node:test'
import { ticketWorkCodingDescriptors } from './ticket-work-coding-descriptors.js'
import type { ExecutorCodingSessionsFacts } from '@nessie/schemas'
import {
  codingAgentGuidance,
  codingBridgeArguments,
  codingChoiceGuidance,
  codingChoiceProperties,
  codingChoiceRefusal,
  codingSessionDescriptors,
} from './coding-session-tools.js'

const facts = { agents: ['terminal'], rootNames: [], terminalCommands: 'commandRules' } as unknown as ExecutorCodingSessionsFacts
const send = (args: Record<string, unknown>) => codingBridgeArguments('terminal_session_write', {
  sessionId: 'session', ...args,
}, facts)

test('the isolated ticket catalog exposes the assigned Codex root and no host review', () => {
  const offered = ticketWorkCodingDescriptors({ ...facts, agents: ['claude', 'codex', 'terminal'],
    rootNames: ['other', 'client'] }, { isolated: true, allowedRootNames: ['client'], codingAgents: ['codex'] })
  assert.ok(!offered.some(t => t.toolName === 'coding_session_review' || t.toolName.startsWith('terminal_')))
  const start = offered.find(t => t.toolName === 'coding_session_start')!
  const properties = start.inputSchema.properties as Record<string, { enum: string[] }>
  assert.deepEqual(properties.root?.enum, ['client'])
  assert.deepEqual(properties.path?.enum, ['.'])
  assert.deepEqual(properties.role?.enum, ['implementer'])
  assert.deepEqual(properties.agent?.enum, ['codex'])
})

test('terminal keys become actual control bytes while command text stays exact', () => {
  assert.equal(send({ key: 'Submit' }).message, '\u001b[13;1u')
  assert.equal(send({ key: 'Enter' }).message, '\r')
  assert.equal(send({ key: 'CtrlC' }).message, '\u0003')
  const command = 'Write-Output "C:\\reports\\new"'
  assert.deepEqual(send({ data: command }), { message: command, sessionId: 'session', terminal: true })
  assert.equal(send({ data: '\\r' }).message, '\\r', 'literal escapes in commands are never rewritten')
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

test('blank optional session-list fields do not become invalid bridge arguments', () => {
  assert.deepEqual(codingBridgeArguments('coding_session_list', { search: '', cursor: ' ', provider: '' }, facts), {})
  assert.deepEqual(codingBridgeArguments('coding_session_list', {
    search: 'work', cursor: 'next-page', provider: 'codex',
  }, facts), { search: 'work', cursor: 'next-page', provider: 'codex' })
})

test('an older machine, whose terminal ran one configured program, gets no terminal tools', () => {
  const older = { agents: ['claude', 'terminal'], rootNames: ['projects'] } as unknown as ExecutorCodingSessionsFacts
  assert.ok(!codingSessionDescriptors(older).some((tool) => tool.toolName.startsWith('terminal_')))
  assert.ok(codingSessionDescriptors(facts).some((tool) => tool.toolName === 'terminal_session_start'))
})

test('the start tells the model to choose the agent itself, and to switch to the other when one does not work', () => {
  const both = { agents: ['claude', 'codex', 'terminal'], rootNames: ['projects'] } as unknown as ExecutorCodingSessionsFacts
  const start = codingSessionDescriptors(both).find((tool) => tool.toolName === 'coding_session_start')!
  assert.match(start.description, /Choose the agent yourself: Claude Code \("claude"\) or Codex \("codex"\)/)
  assert.deepEqual((start.inputSchema.properties as { agent: { enum: string[] } }).agent.enum, ['claude', 'codex'],
    'never the terminal')
  assert.equal(codingAgentGuidance(['codex', 'terminal']), 'Agent: Codex ("codex"), the only one offered.')
  // An older machine's facts name no lists: nothing about models or efforts is said or offered.
  assert.equal(codingChoiceGuidance(both), '')
  assert.deepEqual(codingChoiceProperties(both), {})
  assert.equal(codingChoiceRefusal(both, 'claude', { effort: ' ' }), undefined, 'a blank choice is no choice')
})
