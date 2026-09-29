import assert from 'node:assert/strict'
import { test } from 'node:test'

import { META_ENV, readMetaAppConfig } from '../src/config.js'

const full = {
  NESSIE_META_APP_ID: '4242',
  NESSIE_META_APP_SECRET: 'secret-value-4242',
  NESSIE_META_WEBHOOK_VERIFY_TOKEN: 'verify-value-4242',
}

test('nothing set is not configured', () => {
  assert.deepEqual(readMetaAppConfig({}), { status: 'not_configured' })
  assert.deepEqual(readMetaAppConfig({ NESSIE_META_APP_ID: '  ' }), { status: 'not_configured' })
})

test('the three required variables configure the app with the documented defaults', () => {
  assert.deepEqual(readMetaAppConfig(full), {
    status: 'configured',
    config: {
      appId: '4242',
      appSecret: 'secret-value-4242',
      webhookVerifyToken: 'verify-value-4242',
      loginConfigId: null,
      graphVersion: 'v26.0',
      humanAgentTag: false,
    },
  })
})

test('the optional variables are read as given, and Human Agent only from "true"', () => {
  const state = readMetaAppConfig({
    ...full,
    NESSIE_META_LOGIN_CONFIG_ID: ' 900100 ',
    NESSIE_META_GRAPH_VERSION: 'v27.0',
    NESSIE_META_HUMAN_AGENT_TAG: 'true',
  })
  assert.equal(state.status, 'configured')
  if (state.status !== 'configured') return
  assert.equal(state.config.loginConfigId, '900100')
  assert.equal(state.config.graphVersion, 'v27.0')
  assert.equal(state.config.humanAgentTag, true)
  const yes = readMetaAppConfig({ ...full, NESSIE_META_HUMAN_AGENT_TAG: 'yes' })
  assert.equal(yes.status === 'configured' && yes.config.humanAgentTag, false)
})

test('partial configuration names exactly the missing variables and never a value', () => {
  const state = readMetaAppConfig({ NESSIE_META_APP_SECRET: 'secret-value-4242' })
  assert.deepEqual(state, {
    status: 'partial',
    missing: [META_ENV.appId, META_ENV.webhookVerifyToken],
  })
  assert.equal(JSON.stringify(state).includes('secret-value-4242'), false)
  assert.deepEqual(readMetaAppConfig({ ...full, NESSIE_META_WEBHOOK_VERIFY_TOKEN: '' }), {
    status: 'partial', missing: ['NESSIE_META_WEBHOOK_VERIFY_TOKEN'],
  })
})

test('a Graph version that is not Meta’s shape keeps the feature off and is named', () => {
  assert.deepEqual(readMetaAppConfig({ ...full, NESSIE_META_GRAPH_VERSION: 'v26.0/../me' }), {
    status: 'partial', missing: ['NESSIE_META_GRAPH_VERSION'],
  })
})
