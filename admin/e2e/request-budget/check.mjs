import assert from 'node:assert/strict'
import { classify, requestKey, summarize } from './measure.mjs'

const row = { kind: 'api', key: 'GET /api/agents', status: 200, serverTiming: 'total;dur=1' }
assert.equal(requestKey('GET', 'http://localhost/api/agents?b=2&a=1'), 'GET /api/agents?a=1&b=2')
assert.equal(classify({ url: () => 'http://localhost/api/events/stream', resourceType: () => 'fetch' }), 'stream')
assert.equal(classify({ url: () => 'http://localhost/api/users/1/avatar', resourceType: () => 'image' }), 'image')
assert.equal(summarize('page', [row], { maxRequests: 1 }).passed, true)
assert.equal(summarize('page', [row, { ...row, key: 'GET /api/extra' }], { maxRequests: 1 }).passed, false)
assert.equal(summarize('repeat', [row, row], { maxRequests: 8 }).passed, false)
assert.equal(summarize('idle', [row, row], { maxRequests: 4, allowRepeats: true }).passed, true)
assert.equal(summarize('error', [{ ...row, status: 500 }], { maxRequests: 8 }).passed, false)
assert.equal(summarize('no timing', [{ ...row, serverTiming: null }], { maxRequests: 8 }).passed, false)
console.log('Request-budget counting and injected extra-request checks passed')
