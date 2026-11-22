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
function parseAction(): LifecycleRolloutAction {
  if (op === 'enable' && values.revision && values.evidence) {
    return { op, revision: values.revision, evidence: values.evidence }
  }
  if (op === 'status' || op === 'rollback') return { op }
  const limit = Number(values.limit)
  if (op === 'batch' && Number.isInteger(limit) && limit >= 1 && limit <= 500) return { op, limit }
  throw new Error('Use status, batch [--limit 1..500], enable --revision UUID --evidence REFERENCE, or rollback')
}
const db = new PrismaClient()
try {
  process.stdout.write(JSON.stringify(await salesLifecycleRollout(db, team, parseAction())) + '\n')
} finally {
  await db.$disconnect()
}
