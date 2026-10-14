import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveAuthedApiPath } from '../src/lib/authed-api-path'

test('every authenticated file surface retains its API path and query under web and separate API origins', () => {
  const paths = [
    '/api/uploads', '/api/attachments/123/thumbnail', '/api/team/avatar?v=2', '/api/auth/me/avatar/uoa',
    '/api/news/123/image?v=now', '/api/apps/catalog/example/icon', '/api/agent-store/listings/123/avatar',
    '/api/comms/conversations/123/attachments/456', '/api/knowledge-base/pages/123/versions/456/download',
    '/api/research/runs/123/artifacts/456', '/api/audit/export?format=csv',
  ]
  for (const base of ['', 'https://api.example']) {
    for (const path of paths) assert.equal(resolveAuthedApiPath(path, base, 'https://app.example'), `${base}${path}`)
  }
})

test('untrusted initial paths cannot carry a bearer to another origin or escape the API', () => {
  for (const base of ['', 'https://api.example']) {
    for (const path of [
      'https://evil.example/image', '//evil.example/image', '\\evil.example\\image', '/\\evil.example/image',
      'data:image/png,x', 'blob:https://app.example/id', '/api/../../outside', '/outside',
      '/api/attachments/x#fragment', '/api/attachments/x\n', '/api\\evil.example/x',
      '/api/attachments/../../outside', '/api/attachments/x\u0000',
    ]) assert.equal(resolveAuthedApiPath(path, base, 'https://app.example'), null, path)
  }
})
