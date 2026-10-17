import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'

import { cleanup, contextFor, runDatabaseTest, seed, tool } from './mcp-spreadsheet-fixtures.js'
runDatabaseTest('spreadsheet version history resolves human authors from the owning team', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const context = contextFor(s)
    const created = await tool('nessie_sheet_create').run(context, {
      spaceId: s.spaceId,
      title: 'Author projection',
    }) as { pageId: string }
    await tool('nessie_sheet_versions').run(context, {
      pageId: created.pageId,
      action: 'save',
      comment: 'A named checkpoint',
      requestId: 'author-checkpoint',
    })

    const versions = await tool('nessie_sheet_versions').run(context, {
      pageId: created.pageId,
      action: 'list',
    }) as { versions: Array<{ author: { id: string; name: string | null } }> }
    assert.ok(versions.versions.some((version) =>
      version.author.id === s.userId && version.author.name === 'Mira'))
  } finally {
    await cleanup(s)
    await prisma.$disconnect()
  }
})
