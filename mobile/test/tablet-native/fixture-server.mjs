// Runs the fixture server of the installed-app journeys for `node --test`.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { get } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { SIGN_IN_CODE } from './sign-in.mjs'

/** The status alone, over a connection that adds no headers of its own. */
export const nativeStatus = (url, headers) => new Promise((resolve, reject) => {
  get(url, { headers }, response => {
    response.resume()
    resolve(response.statusCode)
  }).on('error', reject)
})

/** Starts the fixture server on a free port for one test and ends it with that test. */
export async function startFixture(t, flags = {}) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, CLIENTS_NATIVE_FIXTURE: '1', TABLET_NATIVE_PORT: '0', ...flags },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })
  const [line] = await Promise.race([once(lines, 'line'), once(child, 'exit').then(([code]) => {
    throw new Error('Fixture exited with ' + code)
  })])
  const origin = /^Native tablet fixture: (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1]
  assert.ok(origin)
  return origin
}

export const native = { 'x-nessie-session-client': 'native-android', 'content-type': 'application/json' }
export const signInWithCode = origin => fetch(origin + '/api/auth/debug-login/redeem', {
  method: 'POST', headers: native, body: JSON.stringify({ token: SIGN_IN_CODE }),
})
/** The refresh credential an answer brought, as the app sends it back. */
export const cookieOf = response => response.headers.get('set-cookie')?.split(';')[0]
/** Uses the credential the answer before brought. */
export const renewAfter = (origin, previous) => fetch(origin + '/api/auth/refresh', {
  method: 'POST', headers: { ...native, cookie: cookieOf(previous) }, body: '{}',
})
