
import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerSiteAgentScriptRoute } from '../src/routes/site-agent-script.js'

test('the official loader revalidates its content version instead of retaining an old SDK',async()=>{
  const app=Fastify()
  registerSiteAgentScriptRoute(app,Buffer.from('/* synthetic SDK */'))
  try {
    const first=await app.inject({url:'/api/site-agent/script.js'})
    assert.equal(first.statusCode,200)
    assert.equal(first.headers['cache-control'],'public, no-cache')
    assert.match(String(first.headers.etag),/^"[a-f0-9]{64}"$/)
    const same=await app.inject({url:'/api/site-agent/script.js',headers:{'if-none-match':String(first.headers.etag)}})
    assert.equal(same.statusCode,304)
    assert.equal(same.body,'')
    const changed=await app.inject({url:'/api/site-agent/script.js',headers:{'if-none-match':'"older"'}})
    assert.equal(changed.statusCode,200)
    assert.equal(changed.body,first.body)
  } finally {await app.close()}
})
