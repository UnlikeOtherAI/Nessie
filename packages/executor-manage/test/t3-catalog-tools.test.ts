import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { callT3CatalogTool, type T3CatalogToolServices } from '../src/t3-catalog-tools.js'

const name = 't3_catalog_http_orchestration_shellSnapshot'
const input = { executorId: '11111111-1111-4111-8111-111111111111', environmentId: 'prostředí/原文' }
const actor = {} as AuthorizedActionContext
const deps = new Proxy({}, {
  get: () => { throw new Error('pre-admission refusal must not reach a producer') },
}) as T3CatalogToolServices

test('real catalog adapter refuses absent read scope, injected authority and cancelled reads before production access',
  async () => {
    const denied = await callT3CatalogTool(deps, actor, name, input,
      { grantedScopes: new Set(['coding_sessions_execute']) })
    assert.equal(denied.isError, true)
    assert.match(denied.content[0]!.text, /TOOL_NOT_GRANTED/)
    const invalid = await callT3CatalogTool(deps, actor, name, { ...input, actor: 'injected' },
      { grantedScopes: new Set(['coding_sessions_read']) })
    assert.match(invalid.content[0]!.text, /INPUT_INVALID/)
    const cancelled = await callT3CatalogTool(deps, actor, name, input,
      { grantedScopes: new Set(['coding_sessions_read']), signal: AbortSignal.abort() })
    assert.match(cancelled.content[0]!.text, /CALL_CANCELLED/)
    const unsupported = await callT3CatalogTool(deps, actor, 'approval', input,
      { grantedScopes: new Set(['coding_sessions_read']) })
    assert.match(unsupported.content[0]!.text, /TOOL_UNBOUND/)
  })
