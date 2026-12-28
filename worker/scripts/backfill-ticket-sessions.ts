import { PrismaClient } from '@prisma/client'
import { backfillSessionHistory } from '../src/control/ticket-session-history.js'

// Operator-only maintenance. The inventory contains private T3 identifiers.
// Read stdin, never a command-line argument, and print totals only.
const db = new PrismaClient()
try {
  const mode = process.argv.slice(2)
  if (mode.length > 1 || (mode.length && mode[0] !== '--apply')) throw new Error()
  process.stdin.setEncoding('utf8')
  let raw = ''
  for await (const chunk of process.stdin) {
    raw += chunk
    if (raw.length > 8 * 1024 * 1024) throw new Error()
  }
  const summary = await backfillSessionHistory(db, JSON.parse(raw), mode[0] === '--apply')
  process.stdout.write(JSON.stringify(summary) + '\n')
} catch {
  process.stderr.write('Inventory not accepted. Recheck the deployment, selected project and T3 parent receipts.\n')
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
