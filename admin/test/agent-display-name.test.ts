import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentStatus } from '@nessie/schemas'

import { agentDisplayName, agentStatusLabel } from '../src/components/features/agents/agent-display-name.js'

test('only the Personal Assistant blueprint name receives localized presentation', () => {
  const translate = (key: string) => key === 'personalAssistant.title' ? 'Asistente personal' : key
  assert.equal(agentDisplayName({ agentKind: 'personal_assistant', name: 'Personal Assistant', systemManaged: true }, translate), 'Asistente personal')
  assert.equal(agentDisplayName({ agentKind: 'personal_assistant', name: 'Personal Assistant', systemManaged: false }, translate), 'Personal Assistant')
  assert.equal(agentDisplayName({ agentKind: 'shared', name: 'Research helper', systemManaged: false }, translate), 'Research helper')
})

test('agent status codes use a Spanish presentation label', () => {
  const statusLabels: Array<[AgentStatus, string]> = [
    ['idle', 'Inactivo'],
    ['thinking', 'Pensando'],
    ['executing', 'En curso'],
    ['waiting_approval', 'Esperando aprobación'],
    ['waiting_input', 'Esperando tu respuesta'],
    ['error', 'Error'],
    ['offline', 'Desconectado'],
  ]
  const spanish = Object.fromEntries(statusLabels.map(([status, label]) => [`identity.status.${status}`, label]))
  const translate = (key: string) => spanish[key] ?? key
  for (const [status, label] of statusLabels) {
    assert.equal(agentStatusLabel(status, translate), label)
  }
})
