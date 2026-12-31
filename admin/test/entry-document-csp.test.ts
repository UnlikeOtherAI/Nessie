// The entry document may not carry an inline script, and the theme it paints
// with must be the one the person picked.
//
// `infrastructure/docker/admin-nginx.conf` serves this origin with an enforcing
// `script-src 'self' 'wasm-unsafe-eval'` — no 'unsafe-inline', no nonce. An
// inline <script> in index.html therefore runs in dev and is *refused* in
// production, with nothing louder than a console line to say so. That is what
// happened to the pre-paint theme block: for two weeks every production reload
// painted the bare `:root` palette (the purple one) and repainted in the
// person's own theme once ThemeProvider mounted. The nginx comment asserted the
// invariant; nothing checked it. This does.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import {
  nginxDirectives, parseNginx, readNginxDocumentPolicy,
} from '../../packages/spreadsheet/test/support/nginx-document-policy.mjs'

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(adminRoot, '..')

const entryDocument = fs.readFileSync(path.join(adminRoot, 'index.html'), 'utf8')
const bootScript = fs.readFileSync(path.join(adminRoot, 'public/boot-theme.js'), 'utf8')
const adminConf = fs.readFileSync(
  path.join(repoRoot, 'infrastructure/docker/admin-nginx.conf'),
  'utf8',
)

const scriptTags = [...entryDocument.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag)
const documentLocations = [['/'], ['=', '/index.html'], ['~', '^/site-agent/embed/([0-9a-fA-F-]{36})$']]
const documentPolicies = documentLocations.map((location) => readNginxDocumentPolicy(adminConf, location, {
  upstream_http_x_nessie_frame_ancestor: '',
}))
const publicForm = readNginxDocumentPolicy(adminConf,
  ['~', '^/(newsletter/subscribe|contact)/[0-9a-fA-F-]{36}$'])

test('shared document pages admit API media and keep capability paths out of access logs', () => {
  const shared = readNginxDocumentPolicy(adminConf, ['~', '^/shared/(?:d_)?[A-Za-z0-9_-]{43}/?$'])
  assert.deepEqual(shared.directives.get('media-src'), ["'self'", 'blob:', 'https://api.nessie.works'])
  assert.deepEqual(documentPolicies[0].directives.get('media-src'), ["'self'", 'blob:'])
  for (const [name, sources] of documentPolicies[0].directives) {
    if (name !== 'media-src') assert.deepEqual(shared.directives.get(name), sources, `${name} drifted from the admin policy`)
  }
  assert.deepEqual(shared.headers.get('x-robots-tag'), { value: 'noindex', always: true })
  assert.deepEqual(shared.headers.get('cache-control'), { value: 'no-store', always: true })
  assert.deepEqual(nginxDirectives(shared.location, 'access_log'), [['off']])
  assert.deepEqual(nginxDirectives(shared.location, 'try_files'), [['/index.html', '=404']])
})

test('a web page being designed may use the stylesheets and fonts it is handed, and a copy of it the hosted ones', () => {
  // The preview frame takes on this policy, and its own files reach it as blob: addresses.
  for (const name of ['style-src', 'font-src']) assert.ok(documentPolicies[0].directives.get(name)?.includes('blob:'), name)
  const configuration: { children: { name: string; args: string[]; children?: { name: string; args: string[] }[] }[] }
    = parseNginx(adminConf)
  const server = configuration.children.find((node) => node.name === 'server')
  const fonts = server?.children?.find((node) => node.name === 'location' && node.args[0] === '/newsletter-fonts/')
  assert.ok(fonts, 'admin-nginx.conf must give the hosted fonts a location')
  assert.ok(nginxDirectives(fonts, 'add_header').some(([name, value]) => name === 'Access-Control-Allow-Origin' && value === '*'))
})

test('hosted public forms can load and submit to the API without relaxing signed-in pages', () => {
  assert.deepEqual(publicForm.directives.get('script-src'),
    ["'self'", "'wasm-unsafe-eval'", 'https://api.nessie.works'])
  assert.deepEqual(publicForm.directives.get('form-action'), ["'self'", 'https://api.nessie.works'])
  assert.deepEqual(publicForm.directives.get('worker-src'), ["'self'", 'blob:'])
  assert.deepEqual(publicForm.directives.get('frame-ancestors'), ["'none'"])
  assert.deepEqual(publicForm.headers.get('x-frame-options'), { value: 'DENY', always: true })
  assert.equal(publicForm.headers.get('content-security-policy')?.always, true)
  assert.deepEqual(nginxDirectives(publicForm.location, 'try_files'), [['/index.html', '=404']])
  for (const [name, sources] of documentPolicies[0].directives) {
    if (['script-src', 'form-action', 'frame-ancestors', 'frame-src'].includes(name)) continue
    const expected = name === 'connect-src'
      ? sources.filter(source => source !== 'wss://api.fish.audio/v1/duplex/converse')
      // Only a signed-in person sees previews of web pages.
      : ['font-src', 'style-src'].includes(name) ? sources.filter(source => source !== 'blob:') : sources
    assert.deepEqual(publicForm.directives.get(name), expected, `${name} drifted from the admin policy`)
  }
  assert.ok(documentPolicies[0].directives.get('connect-src').includes('wss://api.fish.audio/v1/duplex/converse'))
  assert.deepEqual(publicForm.directives.get('frame-src'), documentPolicies[0].directives.get('frame-src')
    .filter(source => source !== 'https://api.nessie.works/api/v1/comms/whatsapp/signup'))
  assert.deepEqual(documentPolicies[0].directives.get('script-src'), ["'self'", "'wasm-unsafe-eval'"])
  assert.equal(documentPolicies[0].directives.has('worker-src'), false)
})

test('signed-in forms can submit only to self and the exact Trello launch endpoint', () => {
  for (const policy of documentPolicies.slice(0, 2)) {
    assert.deepEqual(policy.directives.get('form-action'), [
      "'self'", 'https://api.nessie.works/api/v1/tasks/board-sources/connections/trello/launch',
    ])
  }
})

test('frames admit the WhatsApp signup document, helper and announcement provider beside local previews', () => {
  for (const policy of documentPolicies) {
    assert.deepEqual(policy.directives.get('frame-src'), [
      "'self'", 'blob:', 'https://nessie.works', 'https://www.youtube-nocookie.com',
      'https://api.nessie.works/api/v1/comms/whatsapp/signup',
    ])
  }
})

test('optional product counts permit only the two exact collector paths', () => {
  for (const policy of documentPolicies) {
    assert.deepEqual(policy.directives.get('connect-src').filter((value) => value.includes('unlikeotherai.com')), [
      'https://unlikeotherai.com/_metrics/v1/collect/nessie',
      'https://unlikeotherai.com/_metrics-qa/v1/collect/nessie',
    ])
    assert.deepEqual(policy.directives.get('connect-src').filter((value) => value.includes('mixpanel.com')), [
      'https://api-eu.mixpanel.com/track',
      'https://api.mixpanel.com/track',
    ])
  }
})

test('both ordinary admin document owners deny framing with enforcing always headers', () => {
  for (const policy of documentPolicies.slice(0, 2)) {
    assert.deepEqual(policy.headers.get('x-frame-options'), { value: 'DENY', always: true })
    assert.equal(policy.headers.get('content-security-policy')?.always, true)
    assert.deepEqual(policy.directives.get('frame-ancestors'), ["'none'"])
  }
})

test('the embed document allows only the admitted parent and defaults to no ancestors', () => {
  const embed = documentPolicies[2]
  assert.equal(embed.headers.has('x-frame-options'), false)
  assert.equal(embed.headers.get('content-security-policy')?.always, true)
  assert.deepEqual(embed.directives.get('frame-ancestors'), ["'none'"])
  assert.deepEqual(nginxDirectives(embed.location, 'auth_request'), [['/_site_agent_frame_policy']])
  assert.deepEqual(nginxDirectives(embed.location, 'auth_request_set'), [
    ['$site_agent_ancestor', '$upstream_http_x_nessie_frame_ancestor'],
  ])
  assert.deepEqual(nginxDirectives(embed.location, 'set'), [
    ['$site_agent_public_id', '$1'], ['$site_agent_host_origin', '$arg_hostOrigin'],
  ])
  // Serve this file in the approved location; an internal redirect to
  // = /index.html would reinstall the ordinary DENY headers.
  assert.deepEqual(nginxDirectives(embed.location, 'try_files'), [['/index.html', '=404']])
  for (const origin of ['https://nessie.works', 'https://acme.nessie.works',
    'https://shop.example.test', 'https://replacement.example.test:8443']) {
    const approved = readNginxDocumentPolicy(adminConf, documentLocations[2], {
      upstream_http_x_nessie_frame_ancestor: origin,
    })
    assert.deepEqual(approved.directives.get('frame-ancestors'), [origin])
  }
  const subrequest = embed.server.children.find((node) => node.name === 'location'
    && node.args.join(' ') === '= /_site_agent_frame_policy')
  assert.ok(subrequest)
  assert.deepEqual(nginxDirectives(subrequest, 'internal'), [[]])
  assert.deepEqual(nginxDirectives(subrequest, 'set'), [['$site_agent_api', 'http://nessie-api:5554']])
  assert.deepEqual(nginxDirectives(subrequest, 'proxy_pass'), [
    ['$site_agent_api/api/site-agent/frame-policy/$site_agent_public_id?origin=$site_agent_host_origin'],
  ])
  assert.deepEqual(nginxDirectives(subrequest, 'proxy_pass_request_body'), [['off']])
  assert.deepEqual(nginxDirectives(subrequest, 'proxy_set_header'), [
    ['Content-Length', ''], ['Authorization', ''], ['Cookie', ''],
  ])
})

test('the entry document carries no inline script for the CSP to refuse', () => {
  const inline = scriptTags.filter((tag) => !/\ssrc\s*=/.test(tag))
  assert.deepEqual(
    inline,
    [],
    'admin/index.html gained an inline <script>. Production refuses it under ' +
      "`script-src 'self'` — move it to a file under admin/public/ and load it " +
      "with a blocking <script src>, rather than adding 'unsafe-inline' to the CSP.",
  )
})

test('the pre-paint script is loaded same-origin, classic and blocking', () => {
  const boot = scriptTags.find((tag) => tag.includes('/boot-theme.js'))
  assert.ok(boot, 'admin/index.html no longer loads /boot-theme.js before the first paint')
  // A module script is deferred, and an async/defer classic one is too: any of
  // the three loses the race with the first paint, which is the only race this
  // file exists to win.
  assert.doesNotMatch(boot, /type\s*=\s*["']module["']/, '/boot-theme.js must not be a module')
  assert.doesNotMatch(boot, /\s(?:defer|async)\b/, '/boot-theme.js must not defer')
  // Same origin, so `script-src 'self'` covers it.
  assert.match(boot, /src\s*=\s*["']\/boot-theme\.js["']/)
})

test("the CSP still refuses inline script, which is why the file exists", () => {
  for (const policy of documentPolicies) {
    assert.deepEqual(policy.directives.get('script-src'), ["'self'", "'wasm-unsafe-eval'"],
      'The document must allow same-origin scripts and WebAssembly compilation only; '
        + 'inline JavaScript, nonces, hashes and general eval remain refused.')
    assert.equal(policy.directives.has('script-src-elem'), false)
    assert.equal(policy.directives.has('script-src-attr'), false)
  }
})

test('the pre-paint script is revalidated, never heuristically cached', () => {
  // Unfingerprinted, like index.html: without an explicit no-cache a browser
  // may hold it for days, pairing a fresh index.html with a stale idea of the
  // person's theme — the flash this whole arrangement removes.
  const location = /location\s*=\s*\/boot-theme\.js\s*\{([^}]+)\}/.exec(adminConf)
  assert.ok(location, 'admin-nginx.conf no longer gives /boot-theme.js a location of its own')
  assert.match(location[1], /add_header\s+Cache-Control\s+"no-cache"/)
})

test('the PDF module worker is served as JavaScript under nosniff, precompressed or not', () => {
  // The ordinary /admin-assets/ location uses nginx's MIME table, which has no .mjs
  // entry. An octet-stream response passes build checks but Safari refuses to
  // start the worker, so the whole PDF preview fails after deployment. Text
  // assets share one location that serves their build-time Brotli/gzip copies,
  // and its own MIME table must still name .mjs.
  type NginxNode = { name: string; args: string[]; children?: NginxNode[] }
  const configuration: { children: NginxNode[] } = parseNginx(adminConf)
  const server = configuration.children.find((node) => node.name === 'server')
  const assetLocation = (server?.children ?? []).find((node) => node.name === 'location' && node.args[0] === '~'
    && new RegExp(node.args[1] ?? '$^').test('/admin-assets/pdf.worker.min-iDqQPrd3.mjs'))
  assert.ok(assetLocation, 'admin-nginx.conf must handle fingerprinted .mjs assets')
  const types = assetLocation.children?.find((node) => node.name === 'types')
  assert.ok(types?.children?.some((entry) => entry.name === 'text/javascript' && entry.args.includes('mjs')))
  const headers = nginxDirectives(assetLocation, 'add_header')
  assert.ok(headers.some(([name, value]) => name === 'X-Content-Type-Options' && value === 'nosniff'))
  assert.deepEqual(headers.filter(([name]) => name === 'Cache-Control'),
    [['Cache-Control', 'public, max-age=31536000, immutable', 'always']], 'one Cache-Control header')
  assert.ok(headers.some(([name]) => name === 'Content-Encoding'), 'a precompressed copy names its encoding')
  assert.equal(nginxDirectives(assetLocation, 'expires').length, 0, 'expires would send a second Cache-Control')
})

test('first paint never activates a stale local theme or reading size before account reconciliation', () => {
  const dataset: Record<string, string> = {}
  const styles: { id?: string; textContent?: string }[] = []
  runInNewContext(bootScript, {
    document: { documentElement: { dataset }, createElement: () => ({}),
      head: { appendChild: (style: typeof styles[number]) => styles.push(style) } },
    localStorage: { getItem: () => { throw new Error('Cached preferences cannot decide authenticated first paint') } },
  })
  assert.equal(dataset.appearance, 'pending')
  assert.equal(dataset.theme, undefined)
  assert.equal(styles.length, 0, 'no cached theme CSS is activated')
})
