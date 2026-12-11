/**
 * Put a handover task's ticket back as the seed left it (README "Run order").
 *
 *   node --env-file-if-exists=../.env --import tsx scripts/mcp-p6-eval/reset-fixture.ts --item <bank item id>
 *
 * A link task is the one task that changes the fixture: "link this page to that ticket" adds a
 * document link, and the next arm would find it there already. The runner calls this before and
 * after every handover run, so each arm meets the ticket as seeded. It removes only the links the
 * seed did not write on that one ticket (`TaskDocumentLink`, api/prisma/schema.prisma), and nothing
 * else: no comment, page or file is touched. `--item all` does it for every handover ticket.
 *
 * It refuses unless DATABASE_URL is on loopback and names exactly MCP_P6_DATABASE_NAME.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { PrismaClient } from '@prisma/client'

const SCRIPT = 'reset-fixture'
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const fail = (message: string): never => {
  console.error(`${SCRIPT}: ${message}`)
  process.exit(2)
}

const databaseGuard = () => {
  const raw = process.env.DATABASE_URL?.trim()
  if (!raw) return fail('DATABASE_URL is not set')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail('DATABASE_URL is not a URL')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail('DATABASE_URL is not a postgres URL')
  if (!LOOPBACK.has(url.hostname)) fail(`database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail('DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = process.env.MCP_P6_DATABASE_NAME?.trim()
  if (!expected) fail('MCP_P6_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(`DATABASE_URL names "${name}", MCP_P6_DATABASE_NAME is "${expected}"`)
}

const main = async () => {
  const args = process.argv.slice(2)
  const itemIndex = args.indexOf('--item')
  const itemId = itemIndex === -1 ? undefined : args[itemIndex + 1]
  if (!itemId) fail('pass --item <bank item id>, or --item all')
  const out = process.env.MCP_P6_OUT_DIR?.trim()
  if (!out) fail('MCP_P6_OUT_DIR is not set')
  const fixturePath = process.env.MCP_P6_FIXTURE_FILE?.trim() || join(out, 'fixture.json')
  const bankPath = process.env.MCP_P6_BANK_DIR?.trim() || join(out, 'bank')
  const bankFile = join(bankPath, 'bank.json')
  if (!existsSync(fixturePath) || !existsSync(bankFile)) fail(`fixture or bank file not found under ${out}`)
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
    protocol: string
    tickets: { id: string; handoverOnly: boolean; linkedDocumentIds: string[] }[]
  }
  if (fixture.protocol !== 'mcp-p6-pilot/v1') fail('the fixture file is not one the seed wrote')
  const bank = JSON.parse(readFileSync(bankFile, 'utf8')) as { items: { id: string; group: string;
    pair?: { taskId: string; pageId: string } }[] }
  const handover = bank.items.filter(item => item.group === 'handover')
  const chosen = itemId === 'all' ? handover : handover.filter(item => item.id === itemId)
  if (!chosen.length) fail(`"${itemId}" is not a handover task of the bank`)
  databaseGuard()

  const prisma = new PrismaClient()
  try {
    const taskIds = [...new Set(chosen.map(item => item.pair!.taskId))]
    let removed = 0
    for (const taskId of taskIds) {
      const ticket = fixture.tickets.find(candidate => candidate.id === taskId)
      if (!ticket?.handoverOnly) fail(`ticket ${taskId} is not a handover ticket of this fixture`)
      const deleted = await prisma.taskDocumentLink.deleteMany({
        where: { taskId, ...(ticket.linkedDocumentIds.length ? { pageId: { notIn: ticket.linkedDocumentIds } } : {}) },
      })
      removed += deleted.count
    }
    console.log(JSON.stringify({ reset: chosen.map(item => item.id), taskIds, removed }))
  } finally {
    await prisma.$disconnect()
  }
}

await main()
