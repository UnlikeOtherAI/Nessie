import { connect } from 'node:net'

// A TCP probe rather than a Postgres client: `pg` is a dependency of the API,
// not of the admin, and the only question here is whether a database is there
// at all. Anything past "something is listening" is the API's to report.
export const reachableNavigationDatabase = (url) => new Promise((resolve) => {
  let target
  try {
    target = new URL(url)
  } catch {
    resolve({ ok: false, reason: 'DATABASE_URL is not a valid URL' })
    return
  }
  const socket = connect({
    host: target.hostname || '127.0.0.1',
    port: Number(target.port || 5432),
  })
  const finish = (result) => { socket.destroy(); resolve(result) }
  socket.setTimeout(3_000)
  socket.once('connect', () => finish({ ok: true }))
  socket.once('timeout', () => finish({ ok: false, reason: 'connection timed out' }))
  socket.once('error', (error) => finish({ ok: false, reason: error.message }))
})

/** Exit status 2 is a blocked requested journey, distinct from pass (0) and failure (1). */
export const navigationPrerequisite = async (database) => {
  if (!database) return { status: 'blocked', reason: 'DATABASE_URL is not set' }
  const result = await reachableNavigationDatabase(database)
  return result.ok ? { status: 'ready' }
    : { status: 'blocked', reason: `DATABASE_URL is unreachable (${result.reason})` }
}
