#!/usr/bin/env node
// Minimal zero-dependency Turborepo v8 HTTP Remote Cache server backed directly
// by a local filesystem Turbo cache directory (e.g. build-1's host NVMe
// `/cache/nessie-ci/turbo`). Used by Docker BuildKit image builds (`network=host`)
// so `Dockerfile.{app,admin,web}` immediately hit the warm Turbo cache populated
// by PR CI jobs instead of recompiling 47+ workspace packages from scratch.
import { createServer } from 'node:http'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HASH_RE = /^[0-9a-f]{8,128}$/i

export function createLocalTurboCacheServer({ cacheDir, token, host = '127.0.0.1', port = 0 }) {
  if (!cacheDir) throw new Error('cacheDir is required')
  if (!token) throw new Error('token is required')
  const resolvedDir = resolve(cacheDir)
  mkdirSync(resolvedDir, { recursive: true })

  const server = createServer((req, res) => {
    const auth = req.headers.authorization ?? ''
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
      return
    }

    const url = new URL(req.url ?? '/', `http://${host}`)
    if (url.pathname === '/v8/artifacts/status' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'enabled' }))
      return
    }

    if (url.pathname === '/v8/artifacts/events' && req.method === 'POST') {
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      })
      return
    }

    const match = /^\/v8\/artifacts\/([^/]+)$/.exec(url.pathname)
    if (!match || !HASH_RE.test(match[1])) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not_found' }))
      return
    }

    const hash = match[1].toLowerCase()
    const artifactPath = join(resolvedDir, `${hash}.tar.zst`)
    const metaPath = join(resolvedDir, `${hash}-meta.json`)

    if (req.method === 'HEAD' || req.method === 'GET') {
      if (!existsSync(artifactPath)) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not_found' }))
        return
      }
      const stat = statSync(artifactPath)
      const headers = {
        'content-type': 'application/octet-stream',
        'content-length': String(stat.size),
      }
      if (existsSync(metaPath)) {
        try {
          const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
          if (Number.isFinite(meta.duration)) {
            headers['x-artifact-duration'] = String(Math.round(meta.duration))
          }
        } catch {
          // Ignore unreadable metadata; the artifact itself is still valid.
        }
      }
      res.writeHead(200, headers)
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      const stream = createReadStream(artifactPath)
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
      stream.pipe(res)
      return
    }

    if (req.method === 'PUT') {
      const tmpPath = join(resolvedDir, `.tmp-${hash}-${process.pid}-${Date.now()}.tar.zst`)
      const out = createWriteStream(tmpPath)
      let failed = false
      const cleanup = () => {
        try { unlinkSync(tmpPath) } catch { /* ignore */ }
      }
      out.on('error', () => {
        failed = true
        cleanup()
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
      req.on('aborted', () => {
        failed = true
        out.destroy()
        cleanup()
      })
      req.pipe(out)
      out.on('finish', () => {
        if (failed) return
        try {
          renameSync(tmpPath, artifactPath)
          const rawDur = Number(req.headers['x-artifact-duration'])
          const duration = Number.isFinite(rawDur) && rawDur >= 0 ? Math.round(rawDur) : 0
          if (!existsSync(metaPath)) {
            writeFileSync(metaPath, JSON.stringify({ hash, duration }))
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ urls: [`/v8/artifacts/${hash}`] }))
        } catch {
          cleanup()
          if (!res.headersSent) res.writeHead(500)
          res.end()
        }
      })
      return
    }

    res.writeHead(405, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'method_not_allowed' }))
  })

  return {
    server,
    start: () => new Promise((resolveStart, rejectStart) => {
      server.once('error', rejectStart)
      server.listen(port, host, () => {
        const addr = server.address()
        const boundPort = typeof addr === 'object' && addr ? addr.port : port
        resolveStart({ host, port: boundPort, url: `http://${host}:${boundPort}` })
      })
    }),
    stop: () => new Promise((resolveStop) => server.close(() => resolveStop())),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cacheDir = process.argv[2] || process.env.TURBO_CACHE_DIR
  const token = process.env.TURBO_TOKEN
  const readyFile = process.env.TURBO_CACHE_READY_FILE
  const port = Number(process.env.TURBO_CACHE_PORT || '0')
  if (!cacheDir || !token) {
    console.error('Usage: TURBO_TOKEN=<secret> node scripts/local-turbo-cache-server.mjs <cache-dir>')
    process.exit(1)
  }
  const instance = createLocalTurboCacheServer({ cacheDir, token, port })
  const bound = await instance.start()
  if (readyFile) {
    writeFileSync(readyFile, JSON.stringify(bound))
  }
  process.stdout.write(`${bound.url}\n`)
  const shutdown = () => { instance.stop().then(() => process.exit(0)) }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
