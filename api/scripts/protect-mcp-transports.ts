import { PrismaClient } from '@prisma/client'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { createPgSecretStore, protectLegacyInstanceTransports } from '@nessie/mcp-manage'

// Run with the deployment's existing environment. Never print configuration or rows.
const config = loadConfig()
const ring = resolveEncryptionKeyRing(config)
const prisma = new PrismaClient()
try {
  const store = createPgSecretStore(prisma, ring, { refPrefix: 'secret_mcp_' })
  let afterId: string | undefined
  let inspected = 0, protectedCount = 0
  for (;;) {
    const page = await protectLegacyInstanceTransports(prisma, store, afterId)
    inspected += page.inspected
    protectedCount += page.protected
    if (!page.lastId) break
    afterId = page.lastId
  }
  console.log(JSON.stringify({ inspected, protected: protectedCount }))
} finally {
  await prisma.$disconnect()
}
