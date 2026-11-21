import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { salesLifecycleRollout, type LifecycleRolloutAction } from './sales-lifecycle-rollout.js'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'team-id': { type: 'string' },
    limit: { type: 'string', default: '50' },
    revision: { type: 'string' },
    evidence: { type: 'string' },
  },
})
const team = values['team-id']
if (!team || positionals.length !== 1) throw new Error('Specify status, batch, enable or rollback and --team-id')
const [op] = positionals
let action: LifecycleRolloutAction
if (op === 'enable' && values.revision && values.evidence) {
  action = { op, revision: values.revision, evidence: values.evidence }
} else if (op === 'status' || op === 'rollback') {
  action = { op }
} else if (op === 'batch' && Number.isInteger(Number(values.limit)) && Number(values.limit) >= 1 && Number(values.limit) <= 500) {
  action = { op, limit: Number(values.limit) }
} else {
  throw new Error('Use status, batch [--limit 1..500], enable --revision UUID --evidence REFERENCE, or rollback')
}
const db = new PrismaClient()
try {
  process.stdout.write(JSON.stringify(await salesLifecycleRollout(db, team, action)) + '\n')
} finally {
  await db.$disconnect()
}
