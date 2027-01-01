import type { PrismaClient } from '@prisma/client'

/** Hold a ticket until the comment request has tried to acquire it. A move must
 * still be able to take the project. No sleeps stand in for observed contention. */
export async function duringMove<T>(db: PrismaClient, taskId: string, projectId: string,
  request: () => Promise<T>, whileBlocked?: () => Promise<void>) {
  let pending!: Promise<T>
  await db.$transaction(async tx => {
    const [self] = await tx.$queryRaw<{ pid: number }[]>`
      SELECT pg_backend_pid() AS pid FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`
    pending = request()
    pending.catch(() => undefined)
    const deadline = Date.now() + 10_000
    while (true) {
      await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`
      const waiting = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity WHERE ${self!.pid}::int = ANY(pg_blocking_pids(pid))`
      if (waiting.length) break
      if (Date.now() >= deadline) throw new Error('The comment never waited for the ticket')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await whileBlocked?.()
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE NOWAIT`
  }, { timeout: 20_000 })
  return pending
}
