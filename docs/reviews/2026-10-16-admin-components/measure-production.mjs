// Public, unauthenticated static assets only; never executes the downloaded JavaScript.
// Run: node docs/reviews/2026-10-16-admin-components/measure-production.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import ts from 'typescript'

const origin = 'https://app.nessie.works'
const output = path.dirname(fileURLToPath(import.meta.url))
const get = async (url) => {
  const response = await fetch(url, {
    headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`${response.status}: ${url}`)
  return { response, bytes: Buffer.from(await response.arrayBuffer()) }
}
const html = await get(`${origin}/`)
const markup = html.bytes.toString('utf8')
const scripts = [...markup.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1])
const css = [...markup.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)]
  .map((match) => match[1])
const queue = [...scripts, ...css].map((url) => new URL(url, origin).href)
const assets = new Map()
while (queue.length) {
  const url = queue.shift()
  if (assets.has(url)) continue
  if (new URL(url).origin !== origin) throw new Error(`Unexpected origin: ${url}`)
  const { response, bytes } = await get(url)
  const record = {
    path: new URL(url).pathname,
    bytes: bytes.length,
    gzipReferenceBytes: gzipSync(bytes, { level: 9 }).length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    staticImports: [], dynamicImports: [],
  }
  if (url.endsWith('.js')) {
    const source = ts.createSourceFile(url, bytes.toString('utf8'), ts.ScriptTarget.Latest, true,
      ts.ScriptKind.JS)
    const local = (specifier) => new URL(specifier, url).href
    const visit = (node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        record.staticImports.push(local(node.moduleSpecifier.text))
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        record.dynamicImports.push(local(node.arguments[0].text))
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    queue.push(...record.staticImports)
  }
  assets.set(url, record)
}
const recheck = await get(`${origin}/`)
if (recheck.bytes.toString('utf8') !== markup) {
  throw new Error('HTML changed during measurement; rerun for a consistent deployment snapshot')
}
const list = [...assets.values()].sort((a, b) => b.bytes - a.bytes)
const javascript = list.filter((asset) => asset.path.endsWith('.js'))
const result = {
  measuredAt: new Date().toISOString(), origin,
  htmlSha256: createHash('sha256').update(html.bytes).digest('hex'),
  htmlLastModified: html.response.headers.get('last-modified'),
  htmlScripts: scripts,
  staticJavascriptBytes: javascript.reduce((sum, asset) => sum + asset.bytes, 0),
  staticJavascriptGzipReferenceBytes: javascript.reduce((sum, asset) => sum + asset.gzipReferenceBytes, 0),
  assets: list,
  limits: [
    'Public production snapshot, identified by asset hashes; deployment Git SHA was not exposed by HTML.',
    'Static imports only. Dynamic imports may run immediately at runtime; this is not a browser network trace.',
    'Bytes are decoded asset lengths. gzip level 9 is a local comparison, not measured HTTP transfer.',
    'CSS fonts, images, PDF workers and runtime fetches are outside these totals.',
  ],
}
fs.writeFileSync(path.join(output, 'production-snapshot.json'), `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify({ measuredAt: result.measuredAt,
  javascriptBytes: result.staticJavascriptBytes,
  gzipReferenceBytes: result.staticJavascriptGzipReferenceBytes,
  assets: list.map(({ path: assetPath, bytes, dynamicImports }) => ({ path: assetPath,
    bytes, dynamicImportCount: dynamicImports.length })),
}, null, 2))
