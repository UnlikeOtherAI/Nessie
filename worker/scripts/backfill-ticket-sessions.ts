import { PrismaClient } from '@prisma/client'
import { backfillSessionHistory } from '../src/control/ticket-session-history.js'

// Operator-only maintenance. The inventory contains private T3 identifiers.
// Read stdin, never a command-line argument, and print totals only.
const db = new PrismaClient()
try {
  const mode = process.argv.slice(2)
  if (process.stdin.isTTY || mode.length > 1 || (mode.length && mode[0] !== '--apply')) {
    throw new TypeError('Pipe the inventory to stdin. Only --apply is supported.')
  }
  process.stdin.setEncoding('utf8')
  let raw = ''
  let bytes = 0
  for await (const chunk of process.stdin) {
    bytes += Buffer.byteLength(chunk)
    if (bytes > 8 * 1024 * 1024) throw new RangeError()
    raw += chunk
  }
  const summary = await backfillSessionHistory(db, JSON.parse(raw), mode[0] === '--apply')
  process.stdout.write(JSON.stringify(summary) + '\n')
} catch (error) {
  // Do not echo the input, error text, database URL, identifiers or remote addresses.
  const code = error instanceof Error && 'code' in error ? error.code : null
  const reason = code === 'P2034' ? 'Concurrent update. Verify the inventory again.'
    : code === 'P2021' || code === 'P2022' ? 'Check the deployed migrations.'
      : error instanceof Error && error.name.startsWith('Prisma') ? 'Check the database connection and deployment.'
        : error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError
          || (error instanceof Error && error.name === 'ZodError') ? 'Pipe a valid inventory to stdin with only optional --apply.'
          : 'Check the selected project, earlier associations and T3 parent receipts.'
  process.stderr.write('Inventory not accepted. ' + reason + '\n')
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
