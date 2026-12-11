import { createHash, randomUUID } from 'node:crypto'
import type { Entry } from './explicit-resource-launches.js'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const axes = {
  '04.01': ['human-invoker', 'read-source-page', 'read', 'configured-destination'],
  '04.04': ['session-owner', 'dispatch-scoped-session-command', 'write', 'session'],
  '04.05': ['human-invoker', 'read-source-page', 'read', 'personal-assistant-conversation'],
  '04.07': ['human-invoker', 'read-source-page', 'read', 'project-manager-conversation'],
  '04.08': ['human-invoker', 'read-authorized-handoff-input', 'read', 'design-conversation'],
  '04.09': ['human-invoker', 'read-authorized-handoff-input', 'read', 'agent-mailbox'],
} as const

export function explicitResourcePlan(input: {
  entry: Entry; team: string; actor: string; target: string; version: string; room: string; build: string
  marker: string; shared: string; denial: string
}) {
  const { entry, team, actor, target, version, room, build, marker, shared, denial } = input
  const [principalMode, operation, stage, audience] = axes[entry]
  const computer = entry === '04.04'
  const key = { entry, transport: 'http', principalMode, operation, stage, audience }
  const calibration = { apiDecision: 'HTTP 200', apiEffect: shared, agentDecision: shared, agentEffect: shared,
    start: '1 physical start', admission: '1 verified explicit occurrence' }
  const observers = Object.fromEntries(Object.keys(calibration).map(role => [role, entry + '-' + role]))
  const registered = Object.fromEntries(Object.entries(calibration).map(([role, value]) =>
    [observers[role]!, { role, calibrationDigest: sha(value) }]))
  const arm = (allowed: boolean) => ({
    principal: actor, targets: { api: target, agent: target }, attempts: { api: randomUUID(), agent: randomUUID() },
    grantRevision: computer ? (allowed ? 'mcp-grants-allowed' : 'mcp-grants-revoked')
      : (allowed ? 'space-member' : 'space-member-revoked'),
    starts: 1, lineage: { configuredBy: null, invokedBy: actor, responsible: actor,
      source: 'explicit_human_start', principal: actor, parentTriggerId: null },
    signals: computer ? { api: allowed ? 'starting' : 'assistant_no_access',
      agent: allowed ? 'executor.command' : 'EXECUTOR_BINDING_FENCED' }
      : { api: allowed ? 'HTTP 200' : 'HTTP 403', agent: allowed ? 'page returned' : denial },
    ...(allowed && !computer ? { expectedDigest: sha(marker) } : {}),
  })
  const row = { ...key, team, taskScope: room, fixtureRevision: version, observers, allow: arm(true), deny: arm(false) }
  const rejectedStartControl = { ...key, operation: 'invoke-entry', stage: 'admission',
    principal: actor, target, attempt: randomUUID(), expectedIndependentRuns: 0 }
  return { build, rejectedStartControl, cases: [row], observers: registered, calibration, resource: target, actor, key,
    boundary: computer ? 'HTTP accepted the intent; the worker created the Computer command' : 'versioned page read' }
}
