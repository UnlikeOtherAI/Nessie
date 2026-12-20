import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const redeployPath = fileURLToPath(new URL(
  '../../infrastructure/compose/redeploy.sh',
  import.meta.url,
))
const webNginxPath = fileURLToPath(new URL(
  '../../infrastructure/docker/web-nginx.conf',
  import.meta.url,
))
const adminNginxPath = fileURLToPath(new URL(
  '../../infrastructure/docker/admin-nginx.conf',
  import.meta.url,
))

const bashPath = (path: string): string => path
  .replace(/^([A-Za-z]):/u, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`)
  .replaceAll('\\', '/')

test('redeploy.sh passes bash syntax check', () => {
  const result = spawnSync('bash', ['-n', bashPath(redeployPath)], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
})

test('redeploy.sh drains old replicas via docker stop without disconnecting edge first', () => {
  const script = readFileSync(redeployPath, 'utf8')
  const rolloutMatch = script.match(/rollout\(\)\s*\{[\s\S]*?\n\}/u)
  assert.ok(rolloutMatch, 'expected rollout() function in redeploy.sh')
  const rolloutBody = rolloutMatch[0]

  // Never sever established TCP connections by disconnecting from edge before stopping.
  assert.doesNotMatch(
    script,
    /^\s*docker network disconnect edge\b/mu,
    'redeploy.sh must not run `docker network disconnect edge` before stopping old replicas',
  )

  const stopIndex = rolloutBody.indexOf('docker stop "$id"')
  const rmIndex = rolloutBody.indexOf('docker rm "$id"')
  assert.ok(stopIndex >= 0, 'rollout() must gracefully stop old replicas with `docker stop "$id"`')
  assert.ok(rmIndex > stopIndex, 'rollout() must remove old replicas only after `docker stop "$id"` completes')
})

test('web-nginx.conf uses short Docker DNS TTL and idempotent-only upstream failover', () => {
  const conf = readFileSync(webNginxPath, 'utf8')
  const resolvers = [...conf.matchAll(/^\s*resolver\s+127\.0\.0\.11\s+valid=(\d+)s\s+ipv6=off;/gmu)]
  assert.equal(resolvers.length, 2, 'expected two Docker DNS resolver directives in web-nginx.conf')
  for (const match of resolvers) {
    assert.ok(
      Number(match[1]) <= 2,
      `web-nginx.conf resolver TTL should be <= 2s during rolling deploys, got ${match[1]}s`,
    )
  }

  const nextUpstreams = [...conf.matchAll(/^\s*proxy_next_upstream\s+([^;]+);/gmu)]
  assert.equal(nextUpstreams.length, 2, 'expected explicit proxy_next_upstream in both server blocks')
  for (const match of nextUpstreams) {
    assert.match(match[1]!, /\berror\b/u)
    assert.match(match[1]!, /\btimeout\b/u)
    assert.doesNotMatch(
      match[1]!,
      /\bnon_idempotent\b/u,
      'must not retry non-idempotent POST requests across upstreams',
    )
  }

  const connectTimeouts = [...conf.matchAll(/^\s*proxy_connect_timeout\s+(\d+)s;/gmu)]
  assert.equal(connectTimeouts.length, 2, 'expected explicit proxy_connect_timeout in both server blocks')
  for (const match of connectTimeouts) {
    assert.ok(Number(match[1]) <= 2, `proxy_connect_timeout should be <= 2s, got ${match[1]}s`)
  }
})

test('admin-nginx.conf uses short Docker DNS TTL for API blue-green swaps', () => {
  const conf = readFileSync(adminNginxPath, 'utf8')
  const match = conf.match(/^\s*resolver\s+127\.0\.0\.11\s+valid=(\d+)s\s+ipv6=off;/mu)
  assert.ok(match, 'expected Docker DNS resolver directive in admin-nginx.conf')
  assert.ok(Number(match[1]) <= 2, `admin-nginx.conf resolver TTL should be <= 2s, got ${match[1]}s`)
})
