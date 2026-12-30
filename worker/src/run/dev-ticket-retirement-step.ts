import { t3OrganizeFailureText } from '@nessie/executor-manage'
import { applyDevT3Organize, type DevT3Client } from '@nessie/mcp-manage'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import type { Page } from './dev-ticket-import-proof.js'

export const retirementSteps = ['unarchive', 'settle', 'archive'] as const
export type RetirementStep = typeof retirementSteps[number]
export const retirementStep = ({ archived, settled }: Page['thread'], restoreArchive = true): RetirementStep | undefined =>
  archived ? settled ? undefined : 'unarchive' : !settled ? 'settle' : restoreArchive ? 'archive' : undefined

// The caller has already committed a one-shot reservation. Release it only
// when the locked check failed before dispatch. Never repeat a possibly
// successful step, even on timeout or when a person changes the state back.
export async function dispatchRetirement(db: PrismaClient, action: RetirementStep,
  verify: (tx: Prisma.TransactionClient) => Promise<{ client: DevT3Client; page: Page; link: DevThreadLink }>,
  undo: () => Promise<void>, timeoutMs = 30_000): Promise<'unknown' | null> {
  let dispatched = false
  let refused = false
  try {
    return await db.$transaction(async tx => {
      const { client, page, link } = await verify(tx)
      dispatched = true
      const error = await applyDevT3Organize(client, { action }, page, link)
      if (error && error !== 'unknown') {
        refused = true
        throw new Error(t3OrganizeFailureText({ ok: false, code: error }))
      }
      return error
    }, { timeout: timeoutMs })
  } catch (error) {
    if (!dispatched) {
      await undo()
      throw error
    }
    if (refused) throw error
    return 'unknown'
  }
}
