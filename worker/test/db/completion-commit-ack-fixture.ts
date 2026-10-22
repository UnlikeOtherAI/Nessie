import type { PrismaClient } from '@prisma/client'

/** Hold the real commit while simulating only a lost acknowledgement. */
export const createCommitAckLostFixture = (prisma: PrismaClient, skipTransactions = 0) => {
  let terminalTransactionCalls = 0
  let releaseCommit: () => void = () => undefined
  let markWritesFinished: () => void = () => undefined
  let ambiguousReadbackStarted = false
  let topLevelDecisionReads = 0
  const commitGate = new Promise<void>((resolve) => { releaseCommit = resolve })
  const writesFinished = new Promise<void>((resolve) => { markWritesFinished = resolve })
  const commitAckLostPrisma = new Proxy(prisma, {
    get(target, property) {
      if (property === '$transaction') {
        return async (...args: unknown[]) => {
          terminalTransactionCalls += 1
          if (terminalTransactionCalls !== skipTransactions + 1) {
            return (target.$transaction as unknown as (
              ...callArgs: unknown[]
            ) => Promise<unknown>)(...args)
          }
          const callback = args[0] as (tx: unknown) => Promise<unknown>
          const unsettledCommit = (target.$transaction as unknown as (
            ...callArgs: unknown[]
          ) => Promise<unknown>)(async (tx: unknown) => {
            const result = await callback(tx)
            markWritesFinished()
            await commitGate
            return result
          }, ...args.slice(1))
          await writesFinished
          // Verification starts while this transaction still holds the run-row
          // lock. Releasing on the next timer turn makes its FOR UPDATE the
          // deterministic settlement barrier before it can inspect follow-up.
          setTimeout(releaseCommit, 25)
          void unsettledCommit.catch(() => undefined)
          ambiguousReadbackStarted = true
          throw new Error('injected lost COMMIT acknowledgement')
        }
      }
      if (ambiguousReadbackStarted && (property === 'run' || property === 'queueJob' || property === 'productIntegrationRun')) {
        topLevelDecisionReads += 1
      }
      return Reflect.get(target, property, target)
    },
  })

  return { prisma: commitAckLostPrisma,
    get terminalTransactionCalls() { return terminalTransactionCalls },
    get topLevelDecisionReads() { return topLevelDecisionReads },
  }
}
