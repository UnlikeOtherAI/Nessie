import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'
import { serveAdminCache } from './server.mjs'
import { prepareNativeFixture } from './native-fixture.mjs'

// Loopback-only native fixture with stdin control. No production credentials.
const root = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const directory = resolve(root, 'server')
await mkdir(root, { recursive: true })
const prepared = await prepareNativeFixture(process.env.NATIVE_ADMIN_CACHE_DIST, directory)
const fixture = await serveAdminCache({ directory, port: Number(process.env.NESSIE_ADMIN_PORT ?? 5896),
  requireSignIn: true, evidence: async (sample) => {
    await writeFile(resolve(root, `native-${sample.kind}-${sample.atMs}.json`), JSON.stringify({ sample,
      requests: fixture.requests.map((request) => ({ ...request })) }, null, 2))
    process.stdout.write(`${JSON.stringify({ event: sample.kind, ...sample })}\n`)
  } })
process.stdout.write(`${JSON.stringify({ event: 'ready', origin: fixture.origin, ...prepared })}\n`)
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const command = JSON.parse(line)
    if (command.action === 'hold') { fixture.holdSession(); fixture.fixture().hold(true) }
    else if (command.action === 'release') { fixture.releaseSession(); fixture.fixture().release() }
    else if (command.action === 'offline') fixture.setOffline(command.value)
    else if (command.action === 'reset') fixture.resetRequests()
    else if (command.action === 'requests') process.stdout.write(`${JSON.stringify(fixture.requests)}\n`)
    else if (command.action === 'summary') process.stdout.write(`${JSON.stringify({ requests: fixture.requests.length,
      staticBytes: fixture.requests.filter((request) => !request.api).reduce((sum, request) => sum + request.bytes, 0),
      pending: fixture.requests.filter((request) => !request.finishedAt).map((request) => request.path) })}\n`)
    else if (command.action === 'deploy') {
      await writeFile(resolve(directory, 'native-cache-release.txt'), String(command.version))
      process.stdout.write(`${JSON.stringify(await writeNativeAdminBundle(directory))}\n`)
    } else throw new Error('Unknown native fixture command')
    process.stdout.write(`${JSON.stringify({ action: command.action, ok: true })}\n`)
  } catch (error) { process.stdout.write(`${JSON.stringify({ error: String(error) })}\n`) }
}
await fixture.close()
