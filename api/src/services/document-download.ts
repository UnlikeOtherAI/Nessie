import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { buildOutboundMime, createAgentMailTransport, type AgentMailConfig } from '@nessie/agent-mail'

const digest = (code: string) => createHash('sha256').update(code).digest('hex')

export const sendDownloadEmail = async (config: AgentMailConfig, email: string, subject: string, text: string) => {
  const from = `downloads@${config.domain}`
  await createAgentMailTransport(config).sendRaw({ fromAddress: from, destinations: [email],
    rawMessage: buildOutboundMime({ fromAddress: from, to: [email], subject,
      messageId: `<${randomUUID()}@${config.domain}>`, text }) })
}

export const sendDownloadCode = async (db: PrismaClient, config: AgentMailConfig, id: string, email: string) => {
  const code = randomBytes(9).toString('base64url')
  const hash = digest(code)
  const now = Date.now()
  const issued = await db.documentPublicLink.updateMany({
    where: { id, revokedAt: null, recipientEmail: email, OR: [
      { codeExpiresAt: null }, { codeExpiresAt: { lte: new Date(now) } },
    ] },
    data: { codeHash: hash, codeExpiresAt: new Date(now + 10 * 60000) },
  })
  if (!issued.count) return 'recent'
  try {
    await sendDownloadEmail(config, email, 'Nessie download code',
      `Enter this code on the Nessie download page within ten minutes:\n\n${code}`)
    return 'sent'
  } catch {
    await db.documentPublicLink.updateMany({
      where: { id, codeHash: hash }, data: { codeHash: null, codeExpiresAt: null },
    })
    return 'failed'
  }
}

// Concurrent requests for the last download contend on the same row. PostgreSQL
// rechecks the predicate after the lock, before any bytes are sent.
export const claimDocumentDownload = async (db: PrismaClient, id: string, code: string) => {
  const claimed = await db.$executeRaw`
    UPDATE document_public_links
       SET remaining_downloads = remaining_downloads - 1,
           first_download_at = CASE WHEN download_mode = 'email'
             THEN COALESCE(first_download_at, CURRENT_TIMESTAMP AT TIME ZONE 'UTC') ELSE NULL END
     WHERE id = ${id}::uuid AND revoked_at IS NULL AND download_mode IS NOT NULL
       AND (remaining_downloads IS NULL OR remaining_downloads > 0)
       AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
       AND (download_mode <> 'email' OR (
         code_hash = ${digest(code)} AND code_expires_at > CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
         AND (first_download_at IS NULL OR first_download_at + interval '1 hour' > CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
       ))`
  return claimed === 1
}
