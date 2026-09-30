import assert from 'node:assert/strict'
import { createProfileFixture } from './profile-fixture.mjs'

/** Native setup contracts have their own provider/PG tests; this owns the browser's commands. */
export const createSetupFixture = (provider, mode = 'resume') => {
  const base = createProfileFixture(provider)
  const commands = []
  let status = null
  let reviewed = null
  let calls = 0
  let installed = false
  let configure = true
  const setupId = '77777777-7777-4777-8777-777777777777'
  const result = (state, completed, extra = {}) => ({ setupId, state, completed, total: 3,
    step: state === 'complete' ? null : 'native:definitions', needsReview: false, ...extra })
  const send = (route, data) => route.fulfill({ contentType: 'application/json', status: 200,
    body: JSON.stringify({ data }) })
  return { ...base, commands, setConfigure: (value) => { configure = value },
    async respond(route, request) {
      const path = new URL(request.url()).pathname
      if (!path.startsWith('/api/comms/crm-profiles/')) return base.respond(route, request)
      if (path.endsWith('/catalog')) return base.respond({ fulfill: (response) => {
        const body = JSON.parse(response.body)
        body.data.mapping = installed ? base.mapping : null
        body.data.canConfigure = configure
        if (mode === 'unsupported' || mode === 'unauthorized')
          body.data.capabilities.objectDefinition = { state: mode }
        return route.fulfill({ ...response, body: JSON.stringify(body) })
      } }, request)
      if (path.endsWith('/setup')) return send(route, status)
      const body = request.postDataJSON()
      commands.push({ path, body })
      if (path.endsWith('/review')) {
        reviewed = body.mapping
        const blocked = mode === 'unsupported' || mode === 'unauthorized'
        return send(route, { authorityId: 'profile-authority', authorityVersion: '1', schemaVersion: '1',
          proposalHash: 'reviewed-native-plan', supported: !blocked,
          steps: [
            { key: 'object:location', label: 'Locations record type', state: blocked ? 'conflict' : 'create',
              compatibilityHash: 'object-proof' },
            { key: 'field:opening_hours', label: 'Location opening hours', state: 'create',
              compatibilityHash: 'field-proof' },
            { key: 'relation:owned_by', label: 'Location ownership', state: 'existing',
              compatibilityHash: 'relation-proof' },
          ] })
      }
      if (path.endsWith('/install')) {
        assert.equal(body.proposalHash, 'reviewed-native-plan')
        assert.deepEqual(body.mapping, reviewed, 'Install differed from the reviewed mapping')
        assert.equal(body.confirmed, true)
        status = result('running', 1)
        return send(route, status)
      }
      if (path.endsWith('/advance')) {
        assert.equal(body.setupId, setupId)
        assert.equal(body.confirmed, true)
        calls++
        if (calls === 1 && mode === 'approval') {
          status = result('approval_required', 1, { needsReview: true, message: 'Approve the additions in your CRM.' })
        } else if (calls === 1 && provider === 'deepcrm') {
          assert.equal(body.acceptContinuation, undefined)
          status = result('confirmation', 1, { message: 'Create the reviewed location definition?' })
        } else if (calls === 1) {
          status = result('running', 2)
          return route.fulfill({ contentType: 'application/json', status: 503,
            body: JSON.stringify({ error: { code: 'CRM_UNCONFIRMED_WRITE' } }) })
        } else {
          if (provider === 'deepcrm') assert.equal(body.acceptContinuation, true)
          installed = true
          status = result('complete', 3)
        }
        return send(route, status)
      }
      throw new Error(`Unexpected setup command: ${request.method()} ${path}`)
    } }
}
