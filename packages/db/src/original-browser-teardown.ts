import { Prisma, type PrismaClient } from '@prisma/client'

export type OriginalBrowserTeardownIntent = Readonly<{ intentId: string; intentFence: string }>
export type OriginalBrowserTeardownTarget = Readonly<{
  browserSessionId: string
  connectionId: string
  credentialRef: string
  credentialMintId: string
  credentialEpoch: string
  providerSessionId: string
  providerProjectId: string | null
}>

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const strings = (value: unknown, names: readonly string[]): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Original browser metadata refused.')
  const row = value as Record<string, unknown>
  if (Object.keys(row).length !== names.length || names.some((name) =>
    typeof row[name] !== 'string' || row[name].length === 0 || row[name].length > 1024)) {
    throw new Error('Closed original browser metadata required.')
  }
  return row as Record<string, string>
}

/** Parsed data never constitutes authority; the runtime retains its original opaque proof separately. */
export const parseOriginalBrowserTeardownIntent = (value: unknown): OriginalBrowserTeardownIntent => {
  const row = strings(value, ['intentId', 'intentFence'])
  if (!uuid.test(row.intentId!) || !/^[0-9a-f]{64}$/.test(row.intentFence!)) {
    throw new Error('Original browser intent refused.')
  }
  return Object.freeze({ intentId: row.intentId!, intentFence: row.intentFence! })
}

/** Ordinary original-human RLS only, before reduction. No credential bytes leave this projection. */
export const readOriginalBrowserTeardownTarget = async (
  db: Pick<PrismaClient, '$queryRaw'> | Pick<Prisma.TransactionClient, '$queryRaw'>,
  intent: OriginalBrowserTeardownIntent,
): Promise<OriginalBrowserTeardownTarget> => {
  const parsed = parseOriginalBrowserTeardownIntent(intent)
  const rows = await db.$queryRaw<Array<{ value: unknown }>>(Prisma.sql`
    SELECT security.read_original_browser_teardown_target(${parsed.intentId}::uuid,${parsed.intentFence}) AS value`)
  const value = rows[0]?.value
  if (rows.length !== 1 || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Original browser target refused.')
  }
  const { providerProjectId, ...metadata } = value as Record<string, unknown>
  if (providerProjectId !== null && (typeof providerProjectId !== 'string'
    || providerProjectId.length === 0 || providerProjectId.length > 1024)) {
    throw new Error('Original browser provider project refused.')
  }
  const row = strings(metadata, ['browserSessionId', 'connectionId', 'credentialRef',
    'credentialMintId', 'credentialEpoch', 'providerSessionId'])
  for (const field of ['browserSessionId', 'connectionId', 'credentialMintId', 'credentialEpoch']) {
    if (!uuid.test(row[field]!)) throw new Error('Original browser target refused.')
  }
  return Object.freeze({ ...row, providerProjectId }) as OriginalBrowserTeardownTarget
}
