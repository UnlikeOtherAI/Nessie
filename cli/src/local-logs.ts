import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { CliExpectedError } from './expected-error.js'

const LOG_TAIL_BYTES = 16_384

export const waitForLogMatch = async (
  logFile: string,
  pattern: RegExp,
  timeoutMs = 20_000,
): Promise<string | null> => {
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  )

  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(logFile)) {
      const text = readFileSync(logFile, 'utf8')
      const matches = Array.from(text.matchAll(globalPattern))
      const lastMatch = matches.at(-1)
      if (lastMatch?.[0]) {
        return lastMatch[0]
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }

  return null
}

export const tailLogFile = async (filePath: string, follow: boolean): Promise<void> => {
  if (!existsSync(filePath)) {
    throw new CliExpectedError(`Log file not found: ${filePath}`)
  }

  const initialSize = statSync(filePath).size
  const startOffset = Math.max(0, initialSize - LOG_TAIL_BYTES)
  const initialContents = readFileSync(filePath, 'utf8').slice(startOffset)
  process.stdout.write(initialContents)

  if (!follow) {
    return
  }

  let offset = initialSize
  await new Promise<void>((resolvePromise, reject) => {
    const watcher = watch(filePath, () => {
      try {
        const nextSize = statSync(filePath).size
        if (nextSize <= offset) return

        const contents = readFileSync(filePath, 'utf8')
        process.stdout.write(contents.slice(offset))
        offset = nextSize
      } catch (error) {
        fail(error)
      }
    })

    const close = () => {
      watcher.close()
      process.off('SIGINT', shutdown)
      process.off('SIGTERM', shutdown)
    }
    const fail = (error: unknown) => {
      close()
      reject(error)
    }
    const shutdown = () => {
      close()
      resolvePromise()
    }

    watcher.on('error', fail)
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  })
}
