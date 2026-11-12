import type { PrismaClient } from '@prisma/client'

/** Hold the real email sender after its conversation exists, before its durable message reservation. */
export const holdMailboxPreparation = (prisma: PrismaClient) => {
  let arrive!: () => void, release!: () => void
  const arrived = new Promise<void>(resolve => { arrive = resolve })
  const resumed = new Promise<void>(resolve => { release = resolve })
  let held = false
  const client = prisma.$extends({ query: { commsStream: {
    findFirst: async ({ args, query }) => {
      const result = await query(args)
      if (!held) { held = true; arrive(); await resumed }
      return result
    },
  } } }) as unknown as PrismaClient
  const wait = (send: Promise<unknown>) => Promise.race([arrived, send.then(() => {
    throw new Error('Sender returned before reaching mailbox preparation')
  })])
  return { client, wait, release }
}
