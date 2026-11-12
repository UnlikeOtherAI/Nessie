import { PrismaClient } from '@prisma/client'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { rotateTriggerSigningSecrets } from '@nessie/team-admin/trigger-signing-secret'

// Run only after stopping old API/worker writers and applying the additive migration.
const prisma = new PrismaClient()
try {
  const config = loadConfig()
  const counts = await rotateTriggerSigningSecrets(prisma, resolveEncryptionKeyRing(config, config.auth.secret))
  const plaintextRemaining = await prisma.agentTrigger.count({ where: { signingSecret: { not: null } } })
  console.log(JSON.stringify({ ...counts, plaintextRemaining }))
  if (counts.conflicts || plaintextRemaining) process.exitCode = 1
} catch {
  console.error('TRIGGER_SIGNING_SECRET_MIGRATION_FAILED')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
