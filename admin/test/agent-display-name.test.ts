import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentStatus } from '@nessie/schemas'

import { agentDisplayName, agentDisplayRole, agentStatusLabel } from '../src/components/features/agents/agent-display-name.js'

test('fixed global blueprint names and roles are localized by structural identity', () => {
  const labels: Record<string, string> = {
    'identity.blueprints.agentDesigner': 'Responsable de RR. HH.',
    'identity.blueprints.dashboardDesigner': 'Diseñador de paneles',
    'identity.roles.agentDesigner': 'Contrata y configura agentes',
    'identity.roles.dashboardDesigner': 'Diseñador de paneles',
    'identity.roles.personalAssistant': 'Asistente personal',
    'personalAssistant.title': 'Asistente personal',
    'identity.blueprints.appReleaseAgent': 'Agente de publicación de aplicaciones',
    'identity.roles.appReleaseAgent': 'Gestión de publicaciones de aplicaciones',
  }
  const translate = (key: string) => labels[key] ?? key
  const identities = [
    {
      agentKind: 'shared' as const,
      name: 'App Release Agent',
      role: 'app release management',
      systemManaged: true,
      systemSlug: 'app-release-agent',
      nameLabel: 'Agente de publicación de aplicaciones',
      roleLabel: 'Gestión de publicaciones de aplicaciones',
    },
    {
      agentKind: 'shared' as const,
      name: 'Head of HR',
      role: 'hiring and agent setup',
      systemManaged: true,
      systemSlug: 'agent-designer',
      nameLabel: 'Responsable de RR. HH.',
      roleLabel: 'Contrata y configura agentes',
    },
    {
      agentKind: 'shared' as const,
      name: 'Dashboard Designer',
      role: 'dashboard designer',
      systemManaged: true,
      systemSlug: 'dashboard-designer',
      nameLabel: 'Diseñador de paneles',
      roleLabel: 'Diseñador de paneles',
    },
  ]
  for (const identity of identities) {
    assert.equal(agentDisplayName(identity, translate), identity.nameLabel)
    assert.equal(agentDisplayRole(identity, translate), identity.roleLabel)
    assert.equal(agentDisplayName({ ...identity, systemManaged: false }, translate), identity.name)
    assert.equal(agentDisplayRole({ ...identity, systemManaged: false }, translate), identity.role)
  }
})

test('Personal Assistant uses its localized fixed identity while authored agents pass through', () => {
  const translate = (key: string) => key === 'personalAssistant.title' || key === 'identity.roles.personalAssistant'
    ? 'Asistente personal'
    : key
  const assistant = {
    agentKind: 'personal_assistant' as const,
    name: 'Personal Assistant',
    role: 'assistant',
    systemManaged: true,
  }
  assert.equal(agentDisplayName(assistant, translate), 'Asistente personal')
  assert.equal(agentDisplayRole(assistant, translate), 'Asistente personal')
  // The seeded Personal Assistant remains a fixed product identity in
  // projections that omit systemManaged; authored names still pass through.
  assert.equal(agentDisplayName({ ...assistant, systemManaged: false }, translate), 'Asistente personal')
  assert.equal(agentDisplayRole({ ...assistant, systemManaged: false }, translate), 'Asistente personal')
  assert.equal(agentDisplayName({ name: 'Head of HR', systemManaged: false, systemSlug: 'agent-designer' }, translate), 'Head of HR')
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
