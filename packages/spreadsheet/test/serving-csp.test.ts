// The browser engine is WebAssembly, so the header that serves the admin is
// part of whether a workbook opens at all.
//
// `admin/src/components/features/knowledge/spreadsheet/workbook-engine.ts`
// compiles `@ironcalc/wasm/wasm_bg.wasm` with
// `WebAssembly.instantiateStreaming`. Under a bare `script-src 'self'` every
// engine refuses to compile WebAssembly, and the pane renders "The spreadsheet
// engine could not start" — on the web app and, because the Tauri shells load
// the hosted admin with `security.csp: null`, on macOS and Windows with it.
//
// The nginx comment used to argue *for* tightening this directive, so the
// invariant is asserted against each document location's active enforcing
// header, including the composed base and installation-origin map.
//
// docs/standards/spreadsheets.md §"Serving it: the admin CSP must carry
// `'wasm-unsafe-eval'`"

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

import { readNginxDocumentPolicy } from './support/nginx-document-policy.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const adminConf = path.join(repoRoot, 'infrastructure/docker/admin-nginx.conf')

/** Resolve the header at every owner, rather than inspecting a dormant literal. */
const adminScriptSources = (): string[][] => {
  const conf = fs.readFileSync(adminConf, 'utf8')
  const locations = [['/'], ['=', '/index.html'], ['~', '^/site-agent/embed/([0-9a-fA-F-]{36})$']]
  return locations.map((location) => {
    const policy = readNginxDocumentPolicy(conf, location, { upstream_http_x_nessie_frame_ancestor: '' })
    assert.equal(policy.headers.get('content-security-policy')?.always, true)
    const sources = policy.directives.get('script-src')
    assert.ok(sources, 'the active admin CSP has no script-src directive')
    return sources
  })
}

describe('admin CSP', () => {
  it("lets the spreadsheet engine compile: script-src carries 'wasm-unsafe-eval'", () => {
    for (const sources of adminScriptSources()) {
      assert.ok(sources.includes("'wasm-unsafe-eval'"),
        "the active admin script-src dropped 'wasm-unsafe-eval'; every workbook fails to open")
    }
  })

  it("grants WebAssembly only: script-src never carries bare 'unsafe-eval'", () => {
    for (const sources of adminScriptSources()) {
      assert.deepEqual(sources, ["'self'", "'wasm-unsafe-eval'"],
        "WebAssembly needs only 'wasm-unsafe-eval'; JavaScript eval and inline execution remain refused")
    }
  })
})
