import { PrismaClient } from '@prisma/client'
import { runOutreachMultiSmoke } from '../../test-harness/outreach-multi.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('two sender processes deliver one outreach batch without duplicates', async () => {
  const prisma = new PrismaClient()
  try {
    await runOutreachMultiSmoke(prisma)
  } finally {
    await prisma.$disconnect()
  }
})
