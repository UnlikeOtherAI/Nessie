import { createHash, createPublicKey, verify } from 'node:crypto'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { importRefused, requireImportComputer, requireImportRoot, type ImportClient } from './import-authority.js'

export function retainedIssuerKeyId(publicKey: string): string {
  try {
    const bytes = Buffer.from(publicKey, 'base64')
    if (bytes.toString('base64') !== publicKey) importRefused()
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') importRefused()
    return createHash('sha256').update(bytes).digest('hex')
  } catch { return importRefused() }
}

/** Public key is loaded from the explicitly approved immutable enrollment. */
export function verifyRetainedIssuerSignature(publicKey: string, domain: string,
  payload: unknown, signature: string): boolean {
  try {
    const bytes = Buffer.from(signature, 'base64')
    if (bytes.length !== 64 || bytes.toString('base64') !== signature) return false
    return verify(null, Buffer.from(canonicalExecutorJson({ domain, payload })),
      createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }), bytes)
  } catch { return false }
}

export async function requireRetainedIssuer(db: ImportClient, actor: AuthorizedActionContext,
  enrollmentId: string, active: boolean) {
  const issuer = await db.executorT3ImportIssuer.findUnique({ where: { id: enrollmentId } })
  if (!issuer) importRefused()
  const { human, executor } = await requireImportComputer(db, actor, issuer.executorId)
  if (issuer.userId !== human.userId || issuer.organizationId !== human.organizationId || issuer.teamId !== human.teamId
    || issuer.subject !== human.identity.subject || issuer.externalOrgId !== human.identity.organizationId
    || issuer.externalTeamId !== human.identity.teamId || issuer.executorRevision !== executor.authorizationRevision
    || issuer.revokedAt || issuer.expiresAt.getTime() <= Date.now()
    || active && (!issuer.approvedAt || !issuer.localProofDigest)) importRefused()
  await requireImportRoot(db, issuer)
  return { issuer, human, executor }
}
