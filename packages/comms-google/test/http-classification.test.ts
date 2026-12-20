import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMailServiceUnavailable } from '@nessie/comms-connect'

import { GmailApiError } from '../src/errors.js'
import {
  CALENDAR_API_BASE,
  GMAIL_API_BASE,
  requestJson,
  type FetchLike,
} from '../src/http.js'

const respond = (status: number, body: unknown): FetchLike =>
  async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  })

const googleError = (reason: string, status = 403): unknown => ({
  error: {
    code: status,
    message: 'something went wrong',
    errors: [{ message: 'x', domain: 'global', reason }],
  },
})

const call = async (
  status: number,
  body: unknown,
  url = 'https://example/x',
): Promise<GmailApiError> => {
  try {
    await requestJson(respond(status, body), 'test.op', url)
  } catch (error) {
    assert.ok(error instanceof GmailApiError)
    return error
  }
  throw new Error('expected a GmailApiError')
}

// Google reuses 403 for rate limiting and for "this token lacks the scope".
// Treating the whole status as retryable meant a scope error looped until the
// job died, so a missing scope could never surface as a request to grant it.
test('403 insufficientPermissions is fatal and flagged as a scope failure', async () => {
  const error = await call(403, googleError('insufficientPermissions'))
  assert.equal(error.retryable, false)
  assert.equal(error.scopeMissing, true)
  assert.equal(error.code, 'insufficientPermissions')
})

test('403 rate-limit reasons stay retryable and are not scope failures', async () => {
  for (const reason of [
    'rateLimitExceeded',
    'userRateLimitExceeded',
    'dailyLimitExceeded',
    'quotaExceeded',
  ]) {
    const error = await call(403, googleError(reason))
    assert.equal(error.retryable, true, `${reason} should retry`)
    assert.equal(error.scopeMissing, false, `${reason} is not a scope failure`)
  }
})

test('an unrecognised 403 reason is fatal rather than retried forever', async () => {
  const error = await call(403, googleError('domainPolicyViolation'))
  assert.equal(error.retryable, false)
  assert.equal(error.scopeMissing, false)
})

test('a 403 with no parseable body is fatal', async () => {
  const error = await call(403, { nothing: 'useful' })
  assert.equal(error.retryable, false)
  assert.equal(error.scopeMissing, false)
})

test('the newer error shape is read from error.status', async () => {
  const error = await call(403, {
    error: { code: 403, message: 'nope', status: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' },
  })
  assert.equal(error.scopeMissing, true)
  assert.equal(error.retryable, false)
})

test('the newer shape is read from its ErrorInfo reason before its gRPC status', async () => {
  // As the Docs, Sheets and Slides APIs answer a token without the scope.
  const scope = await call(403, {
    error: {
      code: 403,
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', domain: 'googleapis.com',
        reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
      message: 'Request had insufficient authentication scopes.',
      status: 'PERMISSION_DENIED',
    },
  })
  assert.equal(scope.code, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
  assert.equal(scope.scopeMissing, true)
  // An API not switched on for the project is the same gRPC class, and no scope failure.
  const disabled = await call(403, {
    error: {
      code: 403,
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }],
      status: 'PERMISSION_DENIED',
    },
  })
  assert.equal(disabled.code, 'SERVICE_DISABLED')
  assert.equal(disabled.scopeMissing, false)
  assert.equal(disabled.retryable, false)
})

test('429 and 5xx remain retryable regardless of reason', async () => {
  assert.equal((await call(429, googleError('rateLimitExceeded', 429))).retryable, true)
  assert.equal((await call(500, {})).retryable, true)
  assert.equal((await call(503, {})).retryable, true)
})

test('401 is fatal', async () => {
  const error = await call(401, { error: { code: 401, message: 'bad token' } })
  assert.equal(error.retryable, false)
  assert.equal(error.scopeMissing, false)
})

test('no token material or prose reason drives classification', async () => {
  // The human message must never decide retry: only the machine reason does.
  const error = await call(403, {
    error: { code: 403, message: 'Rate Limit Exceeded', errors: [{ reason: 'insufficientPermissions' }] },
  })
  assert.equal(error.retryable, false)
})

test('bounded provider reads stop the response stream before it can grow unbounded', async () => {
  let cancelled = false
  let reads = 0
  const fetch: FetchLike = async () => ({
    body: {
      getReader: () => ({
        cancel: async () => { cancelled = true },
        read: async () => {
          reads += 1
          return { done: false, value: new Uint8Array(65) }
        },
      }),
    },
    json: async () => { throw new Error('streaming lane expected') },
    ok: true,
    status: 200,
    text: async () => { throw new Error('streaming lane expected') },
  })
  await assert.rejects(
    requestJson(fetch, 'threads.get', 'https://example/x', { maxResponseBytes: 64 }),
    /response exceeds 64 bytes/,
  )
  assert.equal(reads, 1)
  assert.equal(cancelled, true)
})

test('400 failedPrecondition on Gmail flags mailServiceUnavailable from machine codes', async () => {
  const classic = await call(
    400,
    {
      error: {
        code: 400,
        message: 'Mail service not enabled',
        status: 'FAILED_PRECONDITION',
        errors: [
          {
            domain: 'global',
            message: 'Mail service not enabled',
            reason: 'failedPrecondition',
          },
        ],
      },
    },
    `${GMAIL_API_BASE}/profile`,
  )
  assert.equal(classic.status, 400)
  assert.equal(classic.retryable, false)
  assert.equal(classic.code, 'failedPrecondition')
  assert.equal(classic.mailServiceUnavailable, true)
  assert.equal(isMailServiceUnavailable(classic), true)

  const grpcShape = await call(
    400,
    {
      error: {
        code: 400,
        message: 'Unrelated text',
        status: 'FAILED_PRECONDITION',
      },
    },
    `${GMAIL_API_BASE}/profile`,
  )
  assert.equal(grpcShape.retryable, false)
  assert.equal(grpcShape.code, 'FAILED_PRECONDITION')
  assert.equal(grpcShape.mailServiceUnavailable, true)
  assert.equal(isMailServiceUnavailable(grpcShape), true)
})

test('mailServiceUnavailable ignores prose, non-Gmail endpoints, and other status codes', async () => {
  // Prose alone never sets mailServiceUnavailable.
  const proseOnly = await call(
    400,
    {
      error: {
        code: 400,
        message: 'Mail service not enabled',
        errors: [{ domain: 'global', message: 'Mail service not enabled', reason: 'invalidArgument' }],
      },
    },
    `${GMAIL_API_BASE}/profile`,
  )
  assert.equal(proseOnly.code, 'invalidArgument')
  assert.equal(proseOnly.mailServiceUnavailable, false)
  assert.equal(isMailServiceUnavailable(proseOnly), false)

  // Non-Gmail Google APIs (e.g. Calendar) do not trigger Gmail disablement.
  const calendarPrecondition = await call(
    400,
    {
      error: {
        code: 400,
        status: 'FAILED_PRECONDITION',
        errors: [{ reason: 'failedPrecondition' }],
      },
    },
    `${CALENDAR_API_BASE}/calendars/primary/events`,
  )
  assert.equal(calendarPrecondition.mailServiceUnavailable, false)

  // Auth, scope, rate-limit, and server errors stay distinct.
  for (const status of [401, 403, 429, 500, 503]) {
    const err = await call(
      status,
      { error: { code: status, status: 'FAILED_PRECONDITION', errors: [{ reason: 'failedPrecondition' }] } },
      `${GMAIL_API_BASE}/profile`,
    )
    assert.equal(err.mailServiceUnavailable, false, `status ${status} must not flag mailServiceUnavailable`)
  }
})
