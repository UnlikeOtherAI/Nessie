import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { BellaConnections, BellaCredential, BellaFindings, BellaFleet, BellaIdentity, BellaJob,
  DevBuildId, type BellaConnection } from '@nessie/schemas'

const contents = async (path: string) => {
  if (!isAbsolute(path)) throw new Error('Invalid Builderella configuration')
  return readFile(path, 'utf8')
}

export const buildConnections = async () => {
  const path = process.env.NESSIE_BUILDERELLA_CONFIG
  return path ? BellaConnections.parse(JSON.parse(await contents(path))) : []
}

// No ambient credentials, redirects, DNS, proxy, arbitrary paths or user-chosen endpoints.
// The deployment mounts the fleet certificate and a separate CLI login per authority.
export const controller = async (config: BellaConnection, credentials: string) => {
  const { url, token, fingerprint } = BellaCredential.parse(JSON.parse(await contents(credentials)))
  const endpoint = new URL(url)
  const host = endpoint.hostname.replace(/^\[|\]$/g, '')
  if (endpoint.protocol !== 'https:' || !isIP(host) || endpoint.username || endpoint.password
    || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) throw new Error('Invalid controller')
  const ca = await contents(config.certificate)
  const call = (path: string, body?: object) => new Promise<unknown>((resolve, reject) => {
    const payload = body && JSON.stringify(body)
    const req = request({
      hostname: host, port: Number(endpoint.port || 443), agent: false, ca, rejectUnauthorized: true,
      checkServerIdentity: (_, cert) => createHash('sha256').update(cert.raw).digest('hex') === fingerprint
        ? undefined : new Error('Controller certificate changed'),
      path: '/api/v1/' + path, method: payload ? 'POST' : 'GET', signal: AbortSignal.timeout(5000),
      headers: { authorization: 'Bearer ' + token, ...(payload ? {
        'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
      } : {}) },
    }, res => {
      const fail = () => reject(new Error('Controller unavailable'))
      if (res.statusCode !== 200) { res.destroy(); fail(); return }
      const chunks: Buffer[] = []
      let size = 0
      res.on('error', fail).on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 8 * 1024 * 1024) { res.destroy(); fail(); return }
        chunks.push(chunk)
      }).on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
        catch { fail() }
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
  const identity = BellaIdentity.parse(await call('whoami'))
  if (identity.fleet_id !== config.fleetId) throw new Error('Wrong fleet')
  return {
    identity,
    async fleet() {
      const fleet = BellaFleet.parse(await call('fleet'))
      if (fleet.fleet_id !== config.fleetId || Math.abs(Date.now() - fleet.server_time) > 30_000
        || new Set(fleet.machines.map(m => m.id)).size !== fleet.machines.length) throw new Error('Invalid fleet')
      return fleet
    },
    async jobs() { return BellaJob.array().parse(await call('jobs?active=true&limit=1000')) },
    async findings() { return BellaFindings.parse(await call('reports')) },
    async job(id: string) {
      const job = BellaJob.parse(await call('jobs/' + DevBuildId.parse(id)))
      if (job.id !== id) throw new Error('Invalid job')
      return job
    },
    async cancel(id: string, key?: string) {
      // The ledger refuses bare cancellation of subscribed jobs. Never retry a denial
      // with a different identity or without the consumer's configured build key.
      const path = 'jobs/' + DevBuildId.parse(id)
      const result = key ? await call(path + '/cancel-session', {
        session_id: 'ses_' + randomBytes(16).toString('hex'), build_key: key, confirmed_no_consumers: false,
      }) : await call(path + '/cancel', {})
      const job = BellaJob.parse(result)
      if (job.id !== id) throw new Error('Invalid receipt')
      return job
    },
  }
}
