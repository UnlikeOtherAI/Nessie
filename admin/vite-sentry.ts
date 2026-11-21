import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import type { Plugin } from 'vite'

const exec = promisify(execFile)
const inject = fileURLToPath(new URL('./scripts/inject-sentry-debug-ids.mjs', import.meta.url))

export function sentryWithWrittenSourceMaps(options: Parameters<typeof sentryVitePlugin>[0]): Plugin[] {
  const plugins: Plugin[] = sentryVitePlugin(options)
  return plugins.map(plugin => {
    const upload = plugin.writeBundle
    if (!upload) return plugin
    if (typeof upload !== 'function') throw new Error('Unexpected Sentry upload hook')
    return {
      ...plugin,
      // Sentry's render hook produces another mapping for each chunk while
      // Rollup holds the full graph. Inject into the written maps in a separate
      // process and then let the existing plugin publish and remove them.
      renderChunk: undefined,
      writeBundle: {
        order: 'post' as const,
        sequential: true,
        async handler(this: ThisParameterType<typeof upload>, ...args: Parameters<typeof upload>) {
          const [output] = args
          if (!output.dir) throw new Error('Sentry source maps require a bundle directory')
          await exec(process.execPath, [inject, output.dir])
          await upload.apply(this, args)
        },
      },
    }
  })
}
