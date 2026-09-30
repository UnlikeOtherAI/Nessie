import { createHash, randomBytes } from 'node:crypto'

import { createAuthControlAdmitter, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

export const BootSchema = z.object({ id: z.string().uuid(), generation: z.number().int().positive(),
  expiresAt: z.number().int().positive() }).strict()
export type PrivateBoot = z.infer<typeof BootSchema> & { token: string; instanceId: string; retired: boolean }
export const newSecret = (): string => randomBytes(32).toString('hex')

/** The verifier retains the original deployment boot; no caller chooses its identity or generation. */
export const bootAdmitter = (boot: PrivateBoot) => createAuthControlAdmitter({ verify: async () => {
  if (boot.retired || boot.expiresAt <= Date.now()) throw new TeamScopeError('The worker boot has retired.')
  return { kind: 'worker_boot', principalId: boot.instanceId, authorityRef: boot.id,
    authorityFence: String(boot.generation), issuerId: 'dispatch',
    evidenceDigest: createHash('sha256').update(boot.token).digest('hex'),
    expiresAt: Math.min(boot.expiresAt, Date.now() + 30_000) }
} })
