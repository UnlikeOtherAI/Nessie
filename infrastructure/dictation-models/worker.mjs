import { CATALOG_KEY, INDEX_KEY, fetchCatalogue, publishCatalogue } from './catalogue.mjs'
const cors = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' }
const failure = status => new Response(null, { status, headers: cors })
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(fetchCatalogue().then(prepared => publishCatalogue(env.MODELS, prepared)))
  },
  async fetch(request, env) {
    if (!['GET', 'HEAD'].includes(request.method)) return failure(405)
    const path = new URL(request.url).pathname
    if (path === '/' + CATALOG_KEY) {
      const object = await env.MODELS.get(CATALOG_KEY)
      if (!object) return failure(503)
      return new Response(request.method === 'HEAD' ? null : object.body, { headers: { ...cors,
        'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', ETag: object.httpEtag } })
    }
    const match = /^\/models\/speech\/([a-f0-9]{64})\/model\.gguf$/u.exec(path)
    if (!match) return failure(404)
    const index = await env.MODELS.get(INDEX_KEY)
    const artifact = index ? (await index.json())[match[1]] : null
    if (!artifact || artifact.sha256 !== match[1]
      || !/^https:\/\/huggingface\.co\/handy-computer\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w.-]+\.gguf$/u.test(artifact.url)) return failure(404)
    const headers = new Headers()
    const range = request.headers.get('Range')
    if (range && !/^bytes=\d+-\d*$/u.test(range)) return failure(416)
    if (range) headers.set('Range', range)
    // Public upstream weights need no account/API key. Never forward caller credentials.
    const upstream = await fetch(artifact.url, { method: request.method, headers, redirect: 'follow' })
    if (![200, 206].includes(upstream.status)) return failure(upstream.status === 416 ? 416 : 502)
    const responseHeaders = new Headers({ ...cors, 'Content-Type': 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes',
      'Content-Disposition': 'attachment; filename="model.gguf"', 'X-Content-SHA256': artifact.sha256 })
    for (const name of ['Content-Length', 'Content-Range']) {
      if (upstream.headers.has(name)) responseHeaders.set(name, upstream.headers.get(name))
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: responseHeaders })
  },
}
