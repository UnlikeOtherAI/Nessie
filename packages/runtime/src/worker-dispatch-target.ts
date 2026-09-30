import { getPrismaClient } from '@nessie/db'
import { z } from 'zod'

/** Resolve only this receipt's fixed physical key inside its admitted team transaction. */
export const resolveAdmittedSweepTargetKey = async (kind: string, receiptId: string): Promise<string> => {
  if (!kind || kind.length > 200 || !z.string().uuid().safeParse(receiptId).success) {
    throw new Error('Invalid sweep target reference.')
  }
  const input = JSON.stringify({ kind, receiptId })
  const rows = await getPrismaClient().$queryRaw<{ key: unknown }[]>`
    SELECT security.dispatch_resolve_admitted_sweep_target_key(${input}::jsonb) AS key
  `
  const value = z.string().min(1).max(200).parse(rows[0]?.key)
  if (!z.string().uuid().safeParse(value).success && !/^[1-9][0-9]*$/.test(value)) {
    throw new Error('The sweep physical key was refused.')
  }
  return value
}
