import assert from 'node:assert/strict'
import test from 'node:test'
import { readNginxDocumentPolicy } from './support/nginx-document-policy.mjs'

const configuration = `
map $ancestor $frame_ancestors { default $ancestor; "" "'none'"; }
server {
  # An unused declaration must never substitute for the location's actual header.
  set $base "script-src 'self' 'wasm-unsafe-eval'; frame-src 'self' blob:";
  set $ordinary "$base; frame-ancestors 'none'";
  add_header X-Frame-Options DENY always;
  add_header Content-Security-Policy $ordinary always;
  location / { }
  location = /index.html { add_header Content-Security-Policy $ordinary always; }
  location ~ "^/embed/([a-f0-9-]{36})$" {
    auth_request_set $ancestor $upstream_http_ancestor;
    add_header Content-Security-Policy "$base; frame-ancestors $frame_ancestors" always;
  }
}`
const embed = ['~', '^/embed/([a-f0-9-]{36})$']

test('reads active inherited headers and preserves CSP quotes through variable composition', () => {
  const policy = readNginxDocumentPolicy(configuration, ['/'])
  assert.deepEqual(policy.headers.get('x-frame-options'), { value: 'DENY', always: true })
  assert.deepEqual(policy.directives.get('script-src'), ["'self'", "'wasm-unsafe-eval'"])
  assert.deepEqual(policy.directives.get('frame-ancestors'), ["'none'"])
})

test('location headers replace the entire inherited header collection', () => {
  const policy = readNginxDocumentPolicy(configuration, ['=', '/index.html'])
  assert.equal(policy.headers.has('x-frame-options'), false)
})

test('resolves quoted regex braces and the auth-subrequest map for distinct exact origins', () => {
  for (const origin of ['https://shop.example.test', 'https://other.example.test:8443']) {
    const policy = readNginxDocumentPolicy(configuration, embed, { upstream_http_ancestor: origin })
    assert.deepEqual(policy.directives.get('frame-ancestors'), [origin])
    assert.equal(policy.headers.has('x-frame-options'), false)
  }
  const missing = readNginxDocumentPolicy(configuration, embed, { upstream_http_ancestor: '' })
  assert.deepEqual(missing.directives.get('frame-ancestors'), ["'none'"])
})

test('local variable overrides cannot be hidden by a stricter server declaration', () => {
  const changed = configuration.replace('location / { }',
    `location / { set $ordinary "script-src 'unsafe-inline'"; }`)
  assert.deepEqual(readNginxDocumentPolicy(changed, ['/']).directives.get('script-src'), ["'unsafe-inline'"])
})

test('runtime values are not expanded as Nginx configuration', () => {
  const policy = readNginxDocumentPolicy(configuration, embed, { upstream_http_ancestor: '$ordinary' })
  assert.deepEqual(policy.directives.get('frame-ancestors'), ['$ordinary'])
})

test('refuses unknown variables instead of accepting a dormant policy declaration', () => {
  assert.throws(() => readNginxDocumentPolicy(configuration.replace(
    'add_header Content-Security-Policy $ordinary always;',
    'add_header Content-Security-Policy $unknown always;',
  ), ['/']), /Unknown Nginx variable \$unknown/)
  assert.throws(() => readNginxDocumentPolicy(configuration, embed), /Unknown Nginx variable/)
})

test('refuses cycles, duplicate policy directives and duplicate headers', () => {
  assert.throws(() => readNginxDocumentPolicy(configuration.replace(
    'set $ordinary "$base;', 'set $ordinary "$ordinary;',
  ), ['/']), /Cyclic Nginx variable/)
  assert.throws(() => readNginxDocumentPolicy(configuration.replace(
    "frame-src 'self' blob:", "script-src 'unsafe-inline'",
  ), ['/']), /Duplicate CSP directive script-src/)
  assert.throws(() => readNginxDocumentPolicy(configuration.replace(
    'location / { }', 'location / { add_header Content-Security-Policy $ordinary; '
      + 'add_header Content-Security-Policy $base; }',
  ), ['/']), /Duplicate Nginx header/)
})

test('refuses missing enforcement even when a report-only policy remains', () => {
  assert.throws(() => readNginxDocumentPolicy(configuration.replaceAll(
    'add_header Content-Security-Policy ', 'add_header Content-Security-Policy-Report-Only ',
  ), ['/']), /no enforcing Content-Security-Policy/)
})

test('refuses unsupported includes, conditional owners and malformed configuration', () => {
  for (const directive of ['include policy.conf;', 'if ($host) { set $ordinary strict; }']) {
    assert.throws(() => readNginxDocumentPolicy(configuration.replace('location / { }',
      `location / { ${directive} }`), ['/']), /explicit test reader extension|Unsupported nested/)
  }
  assert.throws(() => readNginxDocumentPolicy(configuration.slice(0, -2), ['/']), /Unterminated/)
})
