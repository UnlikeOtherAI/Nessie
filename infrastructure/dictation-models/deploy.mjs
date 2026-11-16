// Manual deployment: credentials remain in the operator's environment, never in Worker code.
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { fetchCatalogue, publishCatalogue } from './catalogue.mjs'
const config = JSON.parse(await readFile(new URL('./wrangler.jsonc', import.meta.url)))
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!account || !/^[a-f0-9]{32}$/u.test(account)) throw Error('CLOUDFLARE_ACCOUNT_ID required')
const auth = process.env.CLOUDFLARE_API_TOKEN ? { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }
  : process.env.CLOUDFLARE_EMAIL && process.env.CLOUDFLARE_API_KEY
    ? { 'X-Auth-Email': process.env.CLOUDFLARE_EMAIL, 'X-Auth-Key': process.env.CLOUDFLARE_API_KEY } : null
if (!auth) throw Error('Cloudflare credentials required')
async function api(path, method = 'GET', body) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, { method,
    headers: { ...auth, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000) })
  const data = await response.json()
  if (!response.ok || !data.success) throw Error(`Cloudflare ${method} ${path}: ${response.status}; codes ${(data.errors ?? []).map(e => String(e.code) + ': ' + e.message).join(',')}`)
  return data.result
}
const zones = await api('/zones?name=nessie.works')
if (zones.length !== 1 || zones[0].account.id !== account) throw Error('Cloudflare zone/account mismatch')
const zone = zones[0].id
const routes = await api(`/zones/${zone}/workers/routes`)
for (const route of config.routes) {
  const current = routes.find(existing => existing.pattern === route.pattern)
  if (current && current.script !== config.name) throw Error(`Route already owned: ${route.pattern}`)
}
if (process.argv.includes('--inspect')) {
  console.log(JSON.stringify({ account, zone, routes: routes.filter(r => r.pattern.includes('downloads.nessie.works')) }))
} else if (process.argv.includes('--publish')) {
  const prepared = await fetchCatalogue()
  const compiled = await build({ entryPoints: [new URL('./worker.mjs', import.meta.url).pathname],
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false })
  const objects = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/nessie-downloads/objects/`
  const bucket = {
    async get(key) {
      const response = await fetch(objects + key, { headers: auth, signal: AbortSignal.timeout(30000) })
      if (response.status === 404) return null
      if (!response.ok) throw Error(`R2 read ${response.status}`)
      return { etag: response.headers.get('etag')?.replaceAll('"', ''), json: () => response.json() }
    },
    async put(key, body, options) {
      const condition = options.onlyIf
      const response = await fetch(objects + key, { method: 'PUT', body, signal: AbortSignal.timeout(30000),
        headers: { ...auth, 'Content-Type': options.httpMetadata.contentType, 'Cache-Control': options.httpMetadata.cacheControl,
          ...(condition?.etagMatches ? { 'If-Match': `"${condition.etagMatches}"` } : {}),
          ...(condition?.etagDoesNotMatch ? { 'If-None-Match': condition.etagDoesNotMatch } : {}) } })
      if (response.status === 412) return null
      if (!response.ok) throw Error(`R2 write ${response.status}`)
      return {}
    },
  }
  const published = await publishCatalogue(bucket, prepared)
  const form = new FormData()
  form.set('metadata', new Blob([JSON.stringify({ main_module: 'worker.mjs', compatibility_date: config.compatibility_date,
    bindings: [{ type: 'r2_bucket', name: 'MODELS', bucket_name: 'nessie-downloads' }] })], { type: 'application/json' }))
  form.set('worker.mjs', new Blob([compiled.outputFiles[0].text], { type: 'application/javascript+module' }), 'worker.mjs')
  const script = `/accounts/${account}/workers/scripts/${config.name}`
  const uploaded = await api(script, 'PUT', form)
  await api(`${script}/subdomain`, 'POST', { enabled: false, previews_enabled: false })
  await api(`${script}/schedules`, 'PUT', config.triggers.crons.map(cron => ({ cron })))
  for (const route of config.routes) {
    if (!routes.some(existing => existing.pattern === route.pattern)) {
      await api(`/zones/${zone}/workers/routes`, 'POST', { pattern: route.pattern, script: config.name })
    }
  }
  console.log(JSON.stringify({ worker: config.name, version: uploaded.etag, ...published, cron: config.triggers.crons }))
} else throw Error('Choose --inspect or --publish')
