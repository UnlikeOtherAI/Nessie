import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'

import { readGmailUndoWindowMs } from '../src/config/gmail-undo-window.js'
import { registerConnectedMailRoutes } from '../src/routes/connected-mail.js'
import { registerGmailDraftRoutes } from '../src/routes/gmail-drafts.js'
import { sendMailComposeCard } from '../src/services/mail-compose-card-send.js'

const ENV_NAME = 'NESSIE_GMAIL_UNDO_WINDOW_MS'

test('mail send entry paths share a validated undo-window setting', async () => {
  assert.equal(readGmailUndoWindowMs(undefined), 15_000, 'unset uses the documented default')
  assert.equal(readGmailUndoWindowMs('23000'), 23_000, 'configured milliseconds are preserved')
  assert.equal(readGmailUndoWindowMs('0'), 0, 'zero explicitly disables the hold')

  for (const invalid of ['abc', '', '-1', '1.5', '9007199254740992']) {
    assert.throws(
      () => readGmailUndoWindowMs(invalid),
      new RegExp(`${ENV_NAME} must be`),
      `${JSON.stringify(invalid)} must fail fast`,
    )
  }

  const previous = process.env[ENV_NAME]
  try {
    process.env[ENV_NAME] = '-1'
    const connectedApp = Fastify()
    assert.throws(() => registerConnectedMailRoutes(connectedApp, {} as never), /NESSIE_GMAIL_UNDO_WINDOW_MS/)
    await connectedApp.close()

    const draftsApp = Fastify()
    assert.throws(() => registerGmailDraftRoutes(draftsApp, {} as never), /NESSIE_GMAIL_UNDO_WINDOW_MS/)
    await draftsApp.close()

    await assert.rejects(
      sendMailComposeCard({} as never, {} as never, {} as never, {}),
      /NESSIE_GMAIL_UNDO_WINDOW_MS/,
      'the compose-card send path rejects invalid configuration before doing work',
    )

    process.env[ENV_NAME] = '0'
    const zeroDelayApp = Fastify()
    registerGmailDraftRoutes(zeroDelayApp, {} as never)
    await zeroDelayApp.close()
  } finally {
    if (previous === undefined) delete process.env[ENV_NAME]
    else process.env[ENV_NAME] = previous
  }
})
