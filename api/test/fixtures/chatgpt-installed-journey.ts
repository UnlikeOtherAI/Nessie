import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { InstalledJourneyOperationSchema, createInstalledJourneyOperations } from './chatgpt-installed-operations.js'
import { openInstalledChatgptServer } from './chatgpt-installed-server.js'
import { InstalledOwnerRequestError } from './chatgpt-installed-owner.js'

/** Bounded private stdin control. No owner token, pairing challenge, prompt or answer reaches stdout. */
export const runInstalledChatgptJourney = async (): Promise<void> => {
  const server = await openInstalledChatgptServer(), operations = createInstalledJourneyOperations(server)
  const emit = (value: unknown) => process.stdout.write(`CHATGPT_INSTALLED_FIXTURE ${JSON.stringify(value)}\n`)
  emit({ operation: 'ready', fixtureId: server.fixtureId, ...server.publicScope })
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let closed = false
  try {
    for await (const line of lines) {
      if (Buffer.byteLength(line, 'utf8') > 64 * 1024) throw new Error('Fixture control capacity exceeded')
      const parsed = InstalledJourneyOperationSchema.safeParse(JSON.parse(line))
      if (!parsed.success) { emit({ operation: 'invalid', status: 'refused' }); continue }
      try {
        const result = await operations.run(parsed.data)
        emit({ operation: parsed.data.operation, status: 'passed', result })
        if (parsed.data.operation === 'close') { closed = true; break }
      } catch (error) {
        emit({ operation: parsed.data.operation, status: 'failed',
          errorName: error instanceof Error ? error.name : 'FixtureError',
          ...(error instanceof InstalledOwnerRequestError
            ? { statusCode: error.statusCode, domainCode: error.domainCode } : {}) })
        // Stack locations are useful evidence; omit messages/values that could contain private inputs.
        if (error instanceof Error) process.stderr.write(`${error.stack?.split('\n')
          .filter(frame => frame.trim().startsWith('at ')).join('\n') ?? ''}\n`)
      }
    }
  } finally {
    lines.close()
    process.stdin.pause()
    if (!closed) await operations.run({ operation: 'close' })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runInstalledChatgptJourney().catch((error: unknown) => {
    process.stderr.write('Installed ChatGPT companion refused initialization.\n')
    if (error instanceof Error) process.stderr.write(`${error.stack?.split('\n')
      .filter(frame => frame.trim().startsWith('at ')).join('\n') ?? ''}\n`)
    process.exitCode = 1
  })
}
