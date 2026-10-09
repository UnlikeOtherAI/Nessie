import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import headless from '@xterm/headless'
import serialize from '@xterm/addon-serialize'
import { ExecutorSessionScreenSchema } from '@nessie/schemas'

import { codingSessionPaths, readJson, writeJsonAtomic } from './session-files.js'
import { readSessionMeta, writeRequest } from './session-requests.js'
import { deriveCodingStatus } from './status.js'
import { terminalWindowPath, type TerminalWindow } from './terminal-window.js'
import type { CodingSessionState } from './types.js'

/** OS-local attachment. The private session directory is its authority, never an HTTP input channel. */
export const runTerminalWindowClient = async (directory: string, token: string): Promise<void> => {
  const paths = codingSessionPaths(dirname(dirname(directory)), basename(directory))
  const meta = await readSessionMeta(paths)
  const wanted = await readJson<TerminalWindow>(terminalWindowPath(paths))
  if (meta?.agent !== 'terminal' || wanted?.token !== token || !wanted.visible) throw new Error('terminal_window_unavailable')
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('terminal_window_requires_tty')
  const terminal = new headless.Terminal({ cols: 120, rows: 36, allowProposedApi: true, scrollback: 500 })
  const serializer = new serialize.SerializeAddon()
  terminal.loadAddon(serializer)
  let finished = false
  let writes = Promise.resolve()
  const decoder = new StringDecoder('utf8')
  const input = (bytes: Buffer) => {
    // Ctrl+] detaches this window. All other keys, including Ctrl+C, reach the CLI unchanged.
    if (bytes.length === 1 && bytes[0] === 29) { finished = true; return }
    const text = decoder.write(bytes)
    if (!text) return
    writes = writes.then(async () => {
      await writeRequest(paths, { id: randomUUID(), at: new Date().toISOString(), kind: 'send', text })
    }).catch(() => { finished = true })
  }
  process.stdin.setRawMode(true)
  process.stdin.on('data', input)
  process.stdin.resume()
  const title = meta.title.replace(/[\u0000-\u001f\u007f]/gu, ' ')
  process.stdout.write(`\u001b]0;Nessie: ${title}\u0007`)
  let previous = ''
  try {
    while (!finished) {
      const window = await readJson<TerminalWindow>(terminalWindowPath(paths))
      if (window?.token !== token || !window.visible) break
      await writeJsonAtomic(join(paths.dir, 'terminal-window-client.json'), { token, pid: process.pid, seenAt: Date.now() })
      const screen = ExecutorSessionScreenSchema.safeParse(await readJson(join(paths.dir, 'terminal.json')))
      if (screen.success && previous !== screen.data.ansi) {
        previous = screen.data.ansi
        terminal.reset()
        await new Promise<void>((resolve) => terminal.write(previous, resolve))
        process.stdout.write('\u001b[H\u001b[2J' + serializer.serialize({ scrollback: 0 }))
      }
      const state = await readJson<CodingSessionState>(paths.state)
      const status = await deriveCodingStatus(paths, state)
      if (['closed', 'failed', 'interrupted'].includes(status.status)) break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  } finally {
    process.stdin.off('data', input)
    process.stdin.setRawMode(false)
    process.stdin.pause()
    process.stdout.write('\u001b[0m\u001b[?25h')
    terminal.dispose()
    await writes
    const clientPath = join(paths.dir, 'terminal-window-client.json')
    const client = await readJson<{ token: string }>(clientPath)
    if (client?.token === token) await writeJsonAtomic(clientPath, { token, seenAt: 0 })
  }
}
