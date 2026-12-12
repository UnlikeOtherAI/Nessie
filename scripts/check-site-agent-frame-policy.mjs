// Local HTTP regression of the real Nginx config, with a synthetic registration API.
// This never opens a browser, calls UOA, or uses customer data.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fixtures = join(root, '.nessie', 'evaluations')
mkdirSync(fixtures, { recursive: true })
const work = mkdtempSync(join(fixtures, 'site-agent-frame-'))
const suffix = randomUUID().slice(0, 8)
const network = `nessie-frame-${suffix}`
const api = `${network}-api`
const admin = `${network}-admin`
const image = process.env.SITE_AGENT_NGINX_IMAGE ?? 'nginx:alpine'
const valid = '11111111-1111-4111-8111-111111111111'
const empty = '22222222-2222-4222-8222-222222222222'
const missing = '33333333-3333-4333-8333-333333333333'
const index = '<!doctype html><title>Site agent header fixture</title><p>site-agent-header-fixture</p>'
const apiConfig = (origin) => `map $arg_origin $test_ancestor {
  default ${origin};
  "https%3A%2F%2Facme.example.test" https://acme.example.test;
}
server {
  listen 5554;
  location = /api/site-agent/frame-policy/${valid} {
    add_header X-Nessie-Frame-Ancestor $test_ancestor always;
    if ($arg_origin = "https%3A%2F%2Fevil.example.test") { return 403; }
    return 204;
  }
  location = /api/site-agent/frame-policy/${empty} { return 204; }
  location / { return 403; }
}`
const run = (args, optional = false) => {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 45_000, windowsHide: true })
  if (!optional && (result.error || result.status !== 0)) {
    throw new Error(`docker ${args[0]} failed: ${result.error?.message ?? result.stderr.trim()}`)
  }
  return result.stdout?.trim() ?? ''
}
const mount = (source, target) => `type=bind,source=${source},target=${target},readonly`
const requireAncestors = (response, origin) => {
  const csp = response.headers.get('content-security-policy') ?? ''
  assert.ok(csp.includes(`frame-ancestors ${origin}`), csp)
}

try {
  const configuration = join(root, 'infrastructure', 'docker', 'admin-nginx.conf')
  assert.ok(readFileSync(configuration, 'utf8').includes('try_files /index.html =404;'))
  writeFileSync(join(work, 'api.conf'), apiConfig('https://shop.example.test'))
  writeFileSync(join(work, 'index.html'), index)
  run(['network', 'create', network])
  run(['run', '--detach', '--name', api, '--network', network, '--network-alias', 'nessie-api',
    '--mount', mount(join(work, 'api.conf'), '/etc/nginx/conf.d/default.conf'), image])
  run(['run', '--detach', '--name', admin, '--network', network, '--publish', '127.0.0.1::80',
    '--mount', mount(configuration, '/etc/nginx/conf.d/default.conf'),
    '--mount', mount(join(work, 'index.html'), '/usr/share/nginx/html/index.html'), image])
  run(['exec', admin, 'nginx', '-t'])
  const address = run(['port', admin, '80/tcp']).split('\n')[0]
  const base = `http://${address}`
  let ready = false
  for (let attempt = 0; attempt < 20; attempt++) {
    try { ready = (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1_000) })).ok } catch { /* Starting. */ }
    if (ready) break
    await setTimeout(250)
  }
  assert.ok(ready, 'Nginx did not become healthy')
  const allowed = await fetch(`${base}/site-agent/embed/${valid}`)
  assert.equal(allowed.status, 200)
  assert.ok((await allowed.text()).includes('site-agent-header-fixture'))
  assert.equal(allowed.headers.get('x-frame-options'), null)
  requireAncestors(allowed, 'https://shop.example.test')
  const tenant = await fetch(`${base}/site-agent/embed/${valid}?hostOrigin=https%3A%2F%2Facme.example.test`)
  assert.equal(tenant.status, 200)
  requireAncestors(tenant, 'https://acme.example.test')
  const forgedParent = await fetch(`${base}/site-agent/embed/${valid}?hostOrigin=https%3A%2F%2Fevil.example.test`)
  assert.equal(forgedParent.status, 403)
  for (const path of ['/', '/index.html', '/admin/agents']) {
    const response = await fetch(`${base}${path}`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
    requireAncestors(response, "'none'")
    assert.match(response.headers.get('content-security-policy'), /frame-src 'self' blob: https:\/\/nessie\.works/)
  }
  const denied = await fetch(`${base}/site-agent/embed/${missing}`)
  assert.equal(denied.status, 403)
  assert.ok(!(await denied.text()).includes('site-agent-header-fixture'))
  requireAncestors(denied, "'none'")
  const absentHeader = await fetch(`${base}/site-agent/embed/${empty}`)
  requireAncestors(absentHeader, "'none'")
  writeFileSync(join(work, 'api.conf'), apiConfig('https://replacement.example.test'))
  run(['exec', api, 'nginx', '-s', 'reload'])
  let changed = false
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch(`${base}/site-agent/embed/${valid}`)
    changed = (response.headers.get('content-security-policy') ?? '').includes('frame-ancestors https://replacement')
    if (changed) break
    await setTimeout(100)
  }
  assert.ok(changed, 'A new document did not recheck the changed registration origin')
  process.stdout.write('Site agent Nginx HTTP policy passed: approved, denied, absent, changed and ordinary admin.\n')
} finally {
  run(['rm', '--force', admin, api], true)
  run(['network', 'rm', network], true)
  if (dirname(work) === fixtures) rmSync(work, { recursive: true, force: true })
}
