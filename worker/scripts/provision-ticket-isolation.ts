import { stdin } from 'node:process'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { createPgSecretStore } from '@nessie/mcp-manage'
import { currentIsolationTarget, ticketIsolationBinding } from '@nessie/executor-manage'
import { RepositorySetupSchema } from '@nessie/schemas'
import { sealAnswer } from '../../executor/src/coding-session/answer-seal.js'

const id = z.string().uuid()
const policy = z.object({
  organizationId: id, teamId: id, projectId: id, machineId: id, environmentId: id, revision: id,
  configDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  root: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/),
  host: RepositorySetupSchema.shape.host.refine(v => !v.includes(':')),
  repository: RepositorySetupSchema.shape.repository, repositoryId: z.string().regex(/^[1-9]\d{0,18}$/),
  login: z.string().regex(/^[\w.-]{1,128}$/), kind: z.enum(['github', 'forgejo', 'ssh']),
  publicKey: z.string().max(256), git: z.string().min(12).max(12000), model: z.string().regex(/^[\w-]{12,512}$/),
  verifiedPermissions: z.literal('one-repository-ticket-branch-only-no-merge-or-admin'),
}).strict()

// Operator-only. Input comes from a secret manager pipe. Never print validation errors or echoes.
async function provision() {
  if (stdin.isTTY) throw new Error()
  let json = ''
  for await (const chunk of stdin.setEncoding('utf8')) {
    json += chunk
    if (json.length > 32768) throw new Error()
  }
  const { git, model, publicKey, verifiedPermissions: _, ...row } = policy.parse(JSON.parse(json))
  const box = sealAnswer(publicKey, 'ticket-git-v1:' + JSON.stringify(ticketIsolationBinding(row)),
    { secret: JSON.stringify({ git, model }) })
  const config = loadConfig()
  const ring = resolveEncryptionKeyRing(config, config.auth.secret)
  const db = new PrismaClient()
  try {
    await db.$transaction(async tx => {
      const { projectId } = row
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`
      if (!await currentIsolationTarget(tx, row)
        || await tx.devTicketWriter.count({ where: { projectId, releasedAt: null } })
        || await tx.devThreadLink.count({ where: { projectId, fencedAt: null } })) throw new Error()
      const prior = await tx.devTicketIsolation.findUnique({ where: { projectId } })
      if (prior?.revision === row.revision) throw new Error()
      const secretRef = await createPgSecretStore(tx, ring, { refPrefix: 'secret_mcp_' })
        .put({ accessToken: JSON.stringify(box) })
      const data = { ...row, secretRef }
      await tx.devTicketIsolation.upsert({ where: { projectId }, create: data, update: data })
      if (prior?.secretRef) await tx.mcpOAuthSecret.deleteMany({ where: { ref: prior.secretRef } })
    })
    console.log('Ticket isolation provisioned.')
  } finally { await db.$disconnect() }
}
void provision().catch(() => {
  console.error('Ticket isolation provisioning refused.')
  process.exitCode = 1
})
