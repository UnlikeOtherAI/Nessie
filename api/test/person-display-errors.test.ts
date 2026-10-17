import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { UoaOrgRequestRejectedError } from '@nessie/runtime'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

test('live person failures use actionable API errors without private upstream detail', async () => {
  const app = Fastify()
  registerApiErrorHandler(app)
  app.get('/outage', async () => { throw new UoaRosterUnavailableError('private upstream response') })
  app.get('/proof', async () => { throw new UoaRosterIdentityError('private subject') })
  app.get('/withdrawn', async () => { throw new UoaOrgRequestRejectedError('private proof', 403) })
  try {
    for (const [url, status, code] of [['/outage',503,'UOA_PEOPLE_UNAVAILABLE'],
      ['/proof',403,'UOA_SESSION_REQUIRED'],['/withdrawn',403,'UOA_SESSION_REQUIRED']] as const) {
      const result = await app.inject({method:'GET',url})
      assert.equal(result.statusCode,status)
      assert.equal(result.json().error.code,code)
      assert.doesNotMatch(result.body,/private/)
    }
  } finally { await app.close() }
})
