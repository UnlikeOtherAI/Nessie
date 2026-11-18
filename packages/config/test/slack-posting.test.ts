import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { loadConfig } from '../src/index.js'

// loadConfig reads `nessie.config.json` from cwd; an empty directory keeps a developer's own file out.
const EMPTY_DIR = mkdtempSync(`${tmpdir()}/nessie-slack-posting-`)
const load = (env: NodeJS.ProcessEnv) => loadConfig({
  argv: [], cwd: EMPTY_DIR,
  env: { NESSIE_AUTH_SECRET: 'a'.repeat(64), NESSIE_DB_URL: 'postgresql://nessie:nessie@127.0.0.1:5432/nessie', ...env },
})

test('posting to Slack is off until the operator turns it on', () => {
  assert.equal(load({}).integrations.slackPostingEnabled, false)
  assert.equal(load({ NESSIE_SLACK_POSTING_ENABLED: 'false' }).integrations.slackPostingEnabled, false)
  assert.equal(load({ NESSIE_SLACK_POSTING_ENABLED: 'true' }).integrations.slackPostingEnabled, true)
  assert.throws(() => load({ NESSIE_SLACK_POSTING_ENABLED: 'yes' }))
})
