import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Client } from 'undici'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { BellaArtifact, BellaConnections, BellaCredential, BellaFindings, BellaFleet, BellaIdentity, BellaJob,
  DevBuildId, type BellaConnection } from '@nessie/schemas'

const contents = async (path: string) => {
  if (!isAbsolute(path)) throw new Error('Invalid Builderella configuration')
  return readFile(path, 'utf8')
}

export const readBuilderellaConnections = async () => {
  const path = process.env.NESSIE_BUILDERELLA_CONFIG
  return path ? BellaConnections.parse(JSON.parse(await contents(path))) : []
}

// No ambient credentials, redirects, DNS, proxy, arbitrary paths or user-chosen endpoints.
// The deployment mounts the fleet certificate and a separate CLI login per authority.
export const builderellaController = async (config: BellaConnection, credentials: string) => {
  const { url, token, fingerprint } = BellaCredential.parse(JSON.parse(await contents(credentials)))
  const endpoint = new URL(url)
  const host = endpoint.hostname.replace(/^\[|\]$/g, '')
  if (endpoint.protocol !== 'https:' || !isIP(host) || endpoint.username || endpoint.password
    || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) throw new Error('Invalid controller')
  const ca = await contents(config.certificate)
  // The public dispatcher rejects LAN addresses. This transport admits only the deployment's
  // IP literal with both the configured trust root and the exact controller leaf certificate.
  const call = async (path: string, body?: object): Promise<unknown> => {
    const client = new Client(endpoint.origin, {
      connect: {
        ca, rejectUnauthorized: true,
        checkServerIdentity: (_, cert) => createHash('sha256').update(cert.raw).digest('hex') === fingerprint
          ? undefined : new Error('Controller certificate changed'),
      },
      maxResponseSize: 8 * 1024 * 1024, pipelining: 0,
    })
    try {
      const response = await client.request({
        path: '/api/v1/' + path, method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000),
        headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (response.statusCode !== 200) throw new Error('Controller unavailable')
      return await response.body.json()
    } finally {
      await client.destroy()
    }
  }
  const identity = BellaIdentity.parse(await call('whoami'))
  if (identity.fleet_id !== config.fleetId
    || (credentials === config.reader && config.readerPrincipalId
      && (identity.principal_id !== config.readerPrincipalId || identity.role !== 'viewer'))) {
    throw new Error('Wrong Builderella identity')
  }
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
    async artifacts(id: string) {
      return BellaArtifact.array().parse(await call('jobs/' + DevBuildId.parse(id) + '/artifacts'))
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
