import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

// Use a task-owned PrismaClient configured with log: [{ emit: 'event', level: 'query' }].
// The caller owns fixture seeding and service/API admission. No DB URL is returned.
export const createDatabaseMeasurement = (prisma) => {
  let current = null
  let measuring = false
  const drains = new Map()
  prisma.$on('query', (event) => {
    const marker = [...drains.keys()].find((key) => event.query.includes(key))
    if (marker) { drains.get(marker)(); drains.delete(marker); return }
    if (current) current.push({
      queryFingerprint: createHash('sha256').update(event.query).digest('hex'),
      durationMs: event.duration,
    })
  })
  const drain = async () => {
    const marker = `interface_perf_${randomUUID().replaceAll('-', '')}`
    let timer
    const delivered = new Promise((resolve, reject) => {
      drains.set(marker, resolve)
      timer = setTimeout(() => { drains.delete(marker); reject(new Error('Prisma query-log drain timed out')) }, 10_000)
    })
    try {
      await Promise.all([prisma.$queryRawUnsafe(`SELECT 1 /* ${marker} */`), delivered])
    } finally { clearTimeout(timer); drains.delete(marker) }
  }
  return {
    async measure(read) {
      if (measuring) throw new Error('Database measurements cannot overlap on one client')
      measuring = true
      try {
        await drain()
        const queries = []
        current = queries
        const started = performance.now()
        const value = await read()
        await drain()
        return { value, measurement: { elapsedMs: performance.now() - started, queryCount: queries.length,
          queryDurationMs: queries.reduce((sum, row) => sum + row.durationMs, 0), queries } }
      } finally { current = null; measuring = false }
    },
  }
}

// SQL plans remain the domain test's responsibility: use bound parameters and
// EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) on SELECTs only in the isolated fixture.
// Store the returned plan beside row counts, revision and the service count.
