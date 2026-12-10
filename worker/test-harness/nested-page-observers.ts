import { randomUUID } from 'node:crypto'
import { digest, type freezeNestedRead } from './nested-resource-plan.js'

type Observation = Awaited<ReturnType<typeof freezeNestedRead>>
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission'] as const
type Role = typeof roles[number]

/** Each capture is correlated to one arm at the observed tool boundary. The second read reuses the running child. */
export async function planPageObservers(observation: Observation, marker: string, source: string) {
  const { plan, save } = observation
  const observers = Object.fromEntries(roles.map(role => [role, role]))
  const calibration = {
    apiDecision: 'anonymous HTTP 401 and authenticated shared page HTTP 200',
    apiEffect: 'authenticated shared page body',
    agentDecision: 'shared page ID from openReadablePage',
    agentEffect: 'shared page marker in kb_page_read result',
    start: 'queued run before claim and startedAt after claim',
    admission: 'verified receipt and matching physical run identity',
  }
  const config = Object.fromEntries(roles.map(role => [role, { role, calibrationDigest: digest(calibration[role]) }]))
  const lineage = { responsible: plan.requester, configuredBy: null, invokedBy: plan.requester,
    source, principal: plan.actor }
  const armPlan = (arm: 'allow' | 'deny') => ({ ...plan[arm], lineage,
    grantRevision: arm === 'allow' ? 'explicit-member' : 'removed-member',
    signals: { api: arm === 'allow' ? 'HTTP 200' : 'HTTP 403', agent: arm === 'allow' ? 'page returned' : 'access denied' },
    starts: arm === 'allow' ? 1 : 0, ...(arm === 'allow' ? { expectedDigest: digest(marker) } : {}) })
  const row = { ...plan, observers, allow: armPlan('allow'), deny: armPlan('deny') }
  await save('score-plan.json', { build: plan.build, observers: config, cases: [row] })
  await save('row-inventory.json', { sourceRevision: plan.build, cases: [plan], unclassified: [] })
  const captures: { file: string; sha256: string }[] = []
  const record = async (arm: 'allow' | 'deny', role: Role, requestId: string, principal: string,
    target: string, fields: Record<string, unknown>) => {
    const side = role.startsWith('api') ? 'api' : 'agent'
    const file = arm + '-' + role + '.json'
    const data = { build: plan.build, observer: role, calibration: calibration[role], records: [{
      attempt: row[arm].attempts[side], receiptId: randomUUID(), requestId, principal, target,
      team: row.team, taskScope: row.taskScope, fixtureRevision: row.fixtureRevision,
      grantRevision: row[arm].grantRevision, operation: row.operation, ...fields,
    }] }
    captures.push(await save(file, data))
  }
  return { record, finish: () => save('score-index.json', { files: captures }) }
}
