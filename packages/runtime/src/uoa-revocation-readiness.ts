import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { requestUoaOrganization, type UoaOrgRequestSettings } from './uoa-org-request.js'

const inputSchema = z.object({ keyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  challenge: z.string().min(32).max(100) }).strict()

/** Machine-only acknowledgement using the exact key installed in the receiver.
 * Enablement and commercial arrangements remain operator-owned UOA settings.
 */
export const acknowledgeUoaRevocationReadiness = async (
  settings: UoaOrgRequestSettings,
  input: { keyId: string; challenge: string },
  keys: ReadonlyMap<string, string>,
  deps: { request?: typeof requestUoaOrganization } = {},
): Promise<void> => {
  const parsed = inputSchema.parse(input)
  const secret = keys.get(parsed.keyId)
  if (!secret || secret.length < 43 || secret.length > 1024 || !settings.sourceDomain) {
    throw new Error('UOA_REVOCATION_READINESS_NOT_CONFIGURED')
  }
  const proof = createHmac('sha256', secret).update(
    `uoa.revocation-ready.v1\n${settings.sourceDomain}\n${parsed.keyId}\n${parsed.challenge}`,
  ).digest('hex')
  const response = await (deps.request ?? requestUoaOrganization)(settings, '/domain/revocation-consumers/ready', {
    method: 'POST', includeConfigUrl: false, body: { key_id: parsed.keyId, challenge: parsed.challenge, proof,
      capabilities: { version: 1, feed: true, reconciliation: true,
        use_time_assurance: true, immutable_custody: true } },
  })
  z.object({ ok: z.literal(true), delivery_enabled: z.literal(true), key_id: z.literal(parsed.keyId) })
    .strict().parse(response)
}
